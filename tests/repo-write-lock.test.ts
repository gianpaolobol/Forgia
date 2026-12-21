import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {openRepoWriteLock} from '../server/repoWriteLock.ts';
import {DatabaseSync} from 'node:sqlite';

// [Claude] RL1–RL8: lock esclusivo per repository — 2026-11-30.
const dir = () => mkdtempSync(join(tmpdir(), 'forgia-rl-'));

test('RL1 un solo writer per repository, il secondo è negato', () => {
  const d = dir(); const lock = openRepoWriteLock(join(d, 'l.db'));
  const a = lock.acquire({repo: 'r', holder: 'codex', job: 'j1', now: 1000, ttl: 5000});
  const b = lock.acquire({repo: 'r', holder: 'claude', job: 'j2', now: 1001, ttl: 5000});
  assert.ok(a); assert.equal(b, null);
  assert.ok(lock.acquire({repo: 'altro', holder: 'claude', job: 'j2', now: 1001, ttl: 5000}), 'repository diversi indipendenti');
  lock.close(); rmSync(d, {recursive: true});
});

test('RL2 rinnovo e rilascio solo con lease valido', () => {
  const d = dir(); const lock = openRepoWriteLock(join(d, 'l.db'));
  const a = lock.acquire({repo: 'r', holder: 'h', job: 'j', now: 0, ttl: 100})!;
  assert.equal(lock.renew(a, 50, 100), true);
  assert.equal(lock.acquire({repo: 'r', holder: 'x', job: 'y', now: 120, ttl: 100}), null, 'rinnovo esteso oltre 100');
  assert.equal(lock.release({...a, fence: a.fence + 1}, 130), false, 'fence errato');
  assert.equal(lock.release(a, 130), true);
  assert.ok(lock.acquire({repo: 'r', holder: 'x', job: 'y', now: 131, ttl: 100}));
  lock.close(); rmSync(d, {recursive: true});
});

test('RL3 recupero dopo crash: lease scaduto, fence più alto, vecchio writer escluso', async () => {
  const d = dir(); const lock = openRepoWriteLock(join(d, 'l.db'));
  const dead = lock.acquire({repo: 'r', holder: 'w1', job: 'j1', now: 0, ttl: 100})!;
  const next = lock.acquire({repo: 'r', holder: 'w2', job: 'j2', now: 101, ttl: 100})!;
  assert.ok(next.fence > dead.fence);
  await assert.rejects(lock.guardWrite(dead, () => 102, () => 'no'), /negata/);
  assert.equal(await lock.guardWrite(next, () => 102, f => 'ok' + f), 'ok' + next.fence);
  assert.ok(lock.auditTrail('r').some((e: any) => e.event === 'acquire-after-expiry'));
  lock.close(); rmSync(d, {recursive: true});
});

test('RL4 idempotenza e protezione da job duplicati', () => {
  const d = dir(); const lock = openRepoWriteLock(join(d, 'l.db'));
  const a = lock.acquire({repo: 'r', holder: 'h', job: 'j1', now: 0, ttl: 100, idempotencyKey: 'k'})!;
  const again = lock.acquire({repo: 'r', holder: 'h', job: 'j1', now: 10, ttl: 100, idempotencyKey: 'k'})!;
  assert.deepEqual(again, a, 'stessa richiesta => stesso lease');
  lock.release(a, 20);
  assert.equal(lock.acquire({repo: 'r', holder: 'h', job: 'j2', now: 30, ttl: 100, idempotencyKey: 'k'}), null, 'chiave riusata da job diverso');
  lock.close(); rmSync(d, {recursive: true});
});

test('RL5 revoca effettiva: il lease emesso prima non scrive più', async () => {
  const d = dir(); const lock = openRepoWriteLock(join(d, 'l.db'));
  const a = lock.acquire({repo: 'r', holder: 'h', job: 'j', now: 0, ttl: 10000})!;
  lock.revoke('r', 5, 'gian', 'stop');
  await assert.rejects(lock.guardWrite(a, () => 6, () => 1), /negata/);
  assert.equal(lock.renew(a, 6, 100), false);
  const b = lock.acquire({repo: 'r', holder: 'h', job: 'j', now: 7, ttl: 100})!;
  assert.ok(b.fence > a.fence + 0);
  lock.close(); rmSync(d, {recursive: true});
});

test('RL6 audit persistente e append-only', () => {
  const d = dir(); const p = join(d, 'l.db');
  let lock = openRepoWriteLock(p);
  lock.acquire({repo: 'r', holder: 'h', job: 'j', now: 0, ttl: 100});
  lock.close();
  lock = openRepoWriteLock(p);
  assert.equal(lock.auditTrail('r').length, 1);
  const raw = new DatabaseSync(p);
  assert.throws(() => raw.exec('DELETE FROM forgia_repo_audit_v1'), /append-only/);
  assert.throws(() => raw.exec("UPDATE forgia_repo_audit_v1 SET event='x'"), /append-only/);
  raw.close(); lock.close(); rmSync(d, {recursive: true});
});

const worker = `
import {openRepoWriteLock} from ${JSON.stringify(new URL('../server/repoWriteLock.ts', import.meta.url).href)};
import {appendFileSync} from 'node:fs';
const [db, out, id, wait] = process.argv.slice(2);
const lock = openRepoWriteLock(db);
const deadline = Date.now() + 20000; let done = false;
while (!done && Date.now() < deadline) {
  const l = lock.acquire({repo: 'gianpaolobol/Forgia', holder: 'p' + id, job: 'job' + id, now: Date.now(), ttl: 3000});
  if (!l) { await new Promise(r => setTimeout(r, 5 + Math.random() * 20)); continue; }
  await lock.guardWrite(l, Date.now, async f => {
    appendFileSync(out, 'start ' + id + ' ' + f + '\\n');
    await new Promise(r => setTimeout(r, Number(wait)));
    appendFileSync(out, 'end ' + id + ' ' + f + '\\n');
  });
  lock.release(l, Date.now()); done = true;
}
lock.close(); process.exit(done ? 0 : 3);
`;

test('RL7 processi concorrenti reali: nessuna scrittura sovrapposta sullo stesso repository', async () => {
  const d = dir(); const db = join(d, 'l.db'); const out = join(d, 'out.log'); const w = join(d, 'w.ts');
  writeFileSync(w, worker); writeFileSync(out, '');
  openRepoWriteLock(db).close();
  const n = 8;
  const codes = await Promise.all(Array.from({length: n}, (_, i) => new Promise<number>(res => {
    const c = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', w, db, out, String(i), '40'], {stdio: 'inherit'});
    c.on('exit', code => res(code ?? -1));
  })));
  assert.deepEqual(codes, Array(n).fill(0));
  const lines = readFileSync(out, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2 * n);
  const fences: number[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const [s, sid, sf] = lines[i].split(' '); const [e, eid, ef] = lines[i + 1].split(' ');
    assert.equal(s, 'start'); assert.equal(e, 'end'); assert.equal(sid, eid, 'interleaving rilevato'); assert.equal(sf, ef);
    fences.push(Number(sf));
  }
  assert.deepEqual([...fences].sort((a, b) => a - b), fences, 'fence monotono');
  assert.equal(new Set(fences).size, n);
  rmSync(d, {recursive: true});
});

test('RL8 processo che muore con il lock: il successivo subentra dopo la scadenza', async () => {
  const d = dir(); const db = join(d, 'l.db'); const w = join(d, 'crash.ts');
  writeFileSync(w, `import {openRepoWriteLock} from ${JSON.stringify(new URL('../server/repoWriteLock.ts', import.meta.url).href)};
const l = openRepoWriteLock(process.argv[2]).acquire({repo: 'r', holder: 'crash', job: 'j', now: Date.now(), ttl: 300});
process.stdout.write(JSON.stringify(l)); process.kill(process.pid, 'SIGKILL');`);
  const leaseText = await new Promise<string>(res => {
    let s = ''; const c = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', w, db]);
    c.stdout.on('data', b => s += b); c.on('exit', () => res(s));
  });
  const dead = JSON.parse(leaseText);
  const lock = openRepoWriteLock(db);
  assert.equal(lock.acquire({repo: 'r', holder: 'next', job: 'k', now: Date.now(), ttl: 300}), null, 'ancora valido');
  await new Promise(r => setTimeout(r, 350));
  const next = lock.acquire({repo: 'r', holder: 'next', job: 'k', now: Date.now(), ttl: 300})!;
  assert.ok(next && next.fence > dead.fence);
  await assert.rejects(lock.guardWrite(dead, Date.now, () => 1), /negata/);
  lock.close(); rmSync(d, {recursive: true});
});


test('RL9 identità GitHub case-insensitive e nomi di repository invalidi non aggirano il lock', async () => {
  const d = dir(); const lock = openRepoWriteLock(join(d, 'l.db'));
  try {
    const a = lock.acquire({repo: 'gianpaolobol/Forgia',holder: 'codex',job: 'j1',now: 100,ttl: 1000})!;
    assert.equal(a.repo, 'gianpaolobol/forgia');
    const b = lock.acquire({repo: 'GIANPAOLOBOL/forgia',holder: 'claude',job: 'j2',now: 101,ttl: 1000});
    assert.equal(b, null, 'stesso repo con lettere diverse non è un lock indipendente');
    assert.equal(lock.status('GIANPAOLOBOL/FORGIA')?.holder, 'codex');
    assert.throws(() => lock.acquire({repo: '../forgia',holder: 'x',job: 'j3',now: 100,ttl: 1000}), /Repository non valido/);
    await assert.rejects(lock.guardWrite({...a, repo: '../forgia'}, () => 110, () => 1), /Repository non valido/);
  } finally { lock.close(); rmSync(d, {recursive: true}); }
});

// [Codex] Remote transport tests use two physically distinct bare Git repos and a
// separate persistent intent ledger: no provider credentials or network.
import {execFileSync} from 'node:child_process';
import {createFixtureRemoteGitPort, openRemoteRepoWriter} from '../server/repoRemoteWriter.ts';

function remoteFixture(t: import('node:test').TestContext) {
  const d = dir(), staging = join(d, 'staging.git'), remote = join(d, 'remote.git');
  const repo = 'owner/forgia', branch = 'ai/codex/gate', otherBranch = 'ai/claude/gate';
  const ref = 'refs/heads/' + branch, otherRef = 'refs/heads/' + otherBranch;
  const markerRef = 'refs/heads/ai/forgia/fence', ledger = join(d, 'ledger.db');
  const env = {...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@localhost', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@localhost'};
  const git = (where: string, args: string[], input?: string) =>
    execFileSync('git', ['--git-dir=' + where, ...args], {env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']}).trim();
  for (const p of [staging, remote]) execFileSync('git', ['init', '--bare', p], {stdio: 'ignore'});
  const tree = git(staging, ['mktree'], '');
  const commit = (parent: string | null, message: string) => git(staging, ['commit-tree', tree, ...(parent ? ['-p', parent] : [])], message);
  const base = commit(null, 'Initial\n');
  const marker = commit(null, 'Bootstrap\n\nForgia-Repository: ' + repo + '\nForgia-Fence: 0\n');
  git(staging, ['push', '--atomic', remote, base + ':' + ref, base + ':' + otherRef, base + ':refs/heads/main', marker + ':' + markerRef]);
  const lock = openRepoWriteLock(join(d, 'lock.db'));
  const port = createFixtureRemoteGitPort({repo, branch, stagingGitDir: staging, remoteGitDir: remote});
  const writer = openRemoteRepoWriter(lock, ledger, port);
  const lease = lock.acquire({repo, holder: 'codex', job: 'reviewed', now: 1, ttl: 5000})!;
  const request = (operation: string, fence: number, expectedHead = base) =>
    ({operation, expectedHead, commit: commit(expectedHead, operation + '\n\nForgia-Fence: ' + fence + '\n')});
  const read = (r: string) => git(remote, ['rev-parse', r]);
  t.after(() => { writer.close(); lock.close(); rmSync(d, {recursive: true, force: true}); });
  return {d, staging, remote, repo, branch, otherBranch, ref, otherRef, markerRef, ledger, lock, port, writer, lease, request, base, marker, read, git, commit};
}

test('RR1 real atomic remote write, persistent idempotency, main remains unchanged', async t => {
  const f = remoteFixture(t);
  const r = f.request('rr1', f.lease.fence);
  const out = await f.writer.write(f.lease, r, () => 2);
  assert.equal(out.state, 'confirmed');
  assert.equal(f.read(f.ref), r.commit);
  assert.equal(f.read(f.markerRef), out.marker);
  assert.equal(f.read('refs/heads/main'), f.base);
  const reopened = openRemoteRepoWriter(f.lock, f.ledger, f.port);
  try {
    assert.deepEqual(await reopened.write(f.lease, r, () => 3), out);
    await assert.rejects(reopened.write(f.lease, {...r, commit: f.base}, () => 3), /non valida/);
    await assert.rejects(reopened.write({...f.lease, holder: 'claude'}, r, () => 3), /già usata/);
  } finally { reopened.close(); }
  assert.equal(f.read(f.markerRef), out.marker);
  assert.equal(f.lock.release(f.lease, 3), true);
  const next = f.lock.acquire({repo: f.repo, holder: 'codex', job: 'next', now: 4, ttl: 5000})!;
  const r2 = f.request('rr1-next', next.fence, r.commit);
  assert.equal((await f.writer.write(next, r2, () => 5)).state, 'confirmed');
  assert.equal(f.read(f.ref), r2.commit);
});

test('RR2 revocation, wrong reviewed parent, wrong fence and protected branch are denied', async t => {
  const f = remoteFixture(t);
  const r = f.request('rr2', f.lease.fence);
  await assert.rejects(f.writer.write(f.lease, f.request('wrong-fence', f.lease.fence + 1), () => 2), /non autorizzati/);
  const bad = f.commit(null, 'not a direct child\n\nForgia-Fence: 1\n');
  await assert.rejects(f.writer.write(f.lease, {...r, commit: bad}, () => 2), /non autorizzati/);
  assert.throws(() => createFixtureRemoteGitPort({repo: f.repo, branch: 'main', stagingGitDir: f.staging, remoteGitDir: f.remote}), /non autorizzata/);
  f.lock.revoke(f.repo, 2, 'operator', 'test');
  await assert.rejects(f.writer.write(f.lease, r, () => 3), /negata/);
  assert.equal(f.read(f.ref), f.base);
  assert.equal(f.read(f.markerRef), f.marker);
});

test('RR3 timeout after remote success: no duplicate push, block new intent, recover on reopen', async t => {
  const f = remoteFixture(t);
  let pushes = 0;
  const broken = openRemoteRepoWriter(f.lock, f.ledger, {...f.port, pushAtomic(r, marker) {
    pushes++; f.port.pushAtomic(r, marker); throw Error('simulated lost response');
  }});
  const r = f.request('rr3', f.lease.fence);
  try {
    await assert.rejects(broken.write(f.lease, r, () => 2), /riconciliazione/);
    assert.equal((await broken.write(f.lease, r, () => 3)).state, 'uncertain');
    assert.equal(pushes, 1);
    assert.equal(f.lock.release(f.lease, 4), true);
    const next = f.lock.acquire({repo: f.repo, holder: 'codex', job: 'next', now: 5, ttl: 5000})!;
    await assert.rejects(broken.write(next, f.request('rr3-next', next.fence, r.commit), () => 6), /precedente da riconciliare/);
  } finally { broken.close(); }
  const recovered = openRemoteRepoWriter(f.lock, f.ledger, f.port);
  try {
    assert.equal(recovered.reconcile(r.operation).state, 'confirmed');
    assert.equal(f.read(f.ref), r.commit);
  } finally { recovered.close(); }
  assert.equal(pushes, 1);
});

test('RR4 competing remote marker update aborts the entire atomic push across branches', async t => {
  const f = remoteFixture(t);
  const competitor = createFixtureRemoteGitPort({repo: f.repo, branch: f.otherBranch, stagingGitDir: f.staging, remoteGitDir: f.remote});
  const rival = f.request('rr4-rival', f.lease.fence);
  const competingMarker = competitor.prepare(rival, competitor.observe(), f.lease.fence);
  const race = openRemoteRepoWriter(f.lock, f.ledger, {...f.port, pushAtomic(req, marker) {
    competitor.pushAtomic(rival, competingMarker);
    f.port.pushAtomic(req, marker);
  }});
  const request = f.request('rr4', f.lease.fence);
  try {
    await assert.rejects(race.write(f.lease, request, () => 2), /riconciliazione/);
    assert.equal(f.read(f.ref), f.base, 'rejected marker must prevent partial target update');
    assert.equal(f.read(f.otherRef), rival.commit);
    assert.equal(f.read(f.markerRef), competingMarker);
    assert.equal(race.reconcile(request.operation).state, 'uncertain');
  } finally { race.close(); }
  // An old/restored independent local DB cannot reuse the remotely consumed fence.
  const restored = openRepoWriteLock(join(f.d, 'restored.db'));
  const writer = openRemoteRepoWriter(restored, join(f.d, 'restored-ledger.db'), f.port);
  try {
    const stale = restored.acquire({repo: f.repo, holder: 'codex', job: 'restore', now: 1, ttl: 5000})!;
    await assert.rejects(writer.write(stale, f.request('restored', stale.fence), () => 2), /Fence remoto/);
  } finally { writer.close(); restored.close(); }
});

test('RR5 absent remote marker or atomic capability fails closed, no fallback', async t => {
  const f = remoteFixture(t);
  f.git(f.remote, ['update-ref', '-d', f.markerRef]);
  const r = f.request('rr5', f.lease.fence);
  await assert.rejects(f.writer.write(f.lease, r, () => 2), /marker remoto assente/);
  assert.equal(f.read(f.ref), f.base);
  f.git(f.staging, ['push', f.remote, f.marker + ':' + f.markerRef]);
  f.git(f.remote, ['config', 'receive.advertiseAtomic', 'false']);
  await assert.rejects(f.writer.write(f.lease, r, () => 3), /riconciliazione/);
  assert.equal(f.read(f.ref), f.base);
  assert.equal(f.read(f.markerRef), f.marker);
  assert.equal(f.writer.reconcile(r.operation).state, 'uncertain');
});

test('RR6 abrupt process exit after atomic push leaves a durable dispatching intent', async t => {
  const f = remoteFixture(t);
  const r = f.request('rr6', f.lease.fence);
  const source = `
    import {openRepoWriteLock} from ${JSON.stringify(new URL('../server/repoWriteLock.ts', import.meta.url).href)};
    import {createFixtureRemoteGitPort,openRemoteRepoWriter} from ${JSON.stringify(new URL('../server/repoRemoteWriter.ts', import.meta.url).href)};
    const lock = openRepoWriteLock(${JSON.stringify(join(f.d, 'lock.db'))});
    const port = createFixtureRemoteGitPort(${JSON.stringify({repo: f.repo, branch: f.branch, stagingGitDir: f.staging, remoteGitDir: f.remote})});
    const writer = openRemoteRepoWriter(lock, ${JSON.stringify(f.ledger)}, {...port, pushAtomic(r, marker) {
      port.pushAtomic(r, marker);
      process.exit(41);
    }});
    await writer.write(${JSON.stringify(f.lease)}, ${JSON.stringify(r)}, () => 2);
  `;
  assert.throws(() => execFileSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '--eval', source],
    {stdio: 'pipe', timeout: 10000}), (e: unknown) => (e as {status?: number}).status === 41);
  assert.equal(f.read(f.ref), r.commit);
  assert.equal((await f.writer.write(f.lease, r, () => 3)).state, 'dispatching');
  // A fresh worker reconciles the recorded exact target/marker without pushing.
  const reopened = openRemoteRepoWriter(f.lock, f.ledger, f.port);
  try { assert.equal(reopened.reconcile(r.operation).state, 'confirmed'); }
  finally { reopened.close(); }
});

// [Codex] Hosted transport configuration checks; no network or real token.
test('RR7 hosted transport refuses branch main and URL rewriting before credential access', async t => {
  const {createGitHubRemoteGitPort, isGitHubInstallationToken} = await import('../server/repoRemoteWriter.ts');
  const f = remoteFixture(t);
  let requested = 0;
  const broker = () => { requested++; return 'not-a-token'; };
  assert.throws(() => createGitHubRemoteGitPort({repo: f.repo, branch: 'main', stagingGitDir: f.staging, installationToken: broker}), /non autorizzata/);
  const port = createGitHubRemoteGitPort({repo: f.repo, branch: f.branch, stagingGitDir: f.staging, installationToken: broker});
  assert.equal(requested, 0, 'construction does not request credentials');
  assert.throws(() => port.observe(), /Token installazione non valido/);
  assert.equal(requested, 1, 'invalid synthetic credential is rejected before network');
  assert.equal(isGitHubInstallationToken('ghs_' + 'x'.repeat(36)), true);
  assert.equal(isGitHubInstallationToken('ghs_123_' + 'x'.repeat(300) + '.' + 'y'.repeat(300) + '.signature'), true);
  for (const invalid of ['ghp_' + 'x'.repeat(36), 'ghs_' + 'x'.repeat(36) + '\n', 'ghs_abc:bad', 'ghs_' + 'x'.repeat(8193)]) assert.equal(isGitHubInstallationToken(invalid), false);
  f.git(f.staging, ['config', 'url.file:///tmp/untrusted.insteadOf', 'https://github.com/']);
  assert.throws(() => port.observe(), /Configurazione Git locale non autorizzata/);
  assert.equal(requested, 1, 'untrusted local config refused before broker');
});

// [Codex] Lease validity must be rechecked after preparation, before push.
test('RR8 expired lease during preparation cannot write either real ref', async t => {
  const f = remoteFixture(t); let now = 2, pushes = 0;
  const writer = openRemoteRepoWriter(f.lock,f.ledger,{...f.port,prepare(req,obs,fence){const marker=f.port.prepare(req,obs,fence);now=5001;return marker;},pushAtomic(req,marker){pushes++;f.port.pushAtomic(req,marker);}});
  try {await assert.rejects(writer.write(f.lease,f.request('rr8',f.lease.fence),()=>now),/negata/);assert.equal(pushes,0);assert.equal(f.read(f.ref),f.base);assert.equal(f.read(f.markerRef),f.marker);}
  finally {writer.close();}
});

test('RR9 expiry after intent and before Git leaves uncertain intent and no ref writes', async t => {
  const f = remoteFixture(t); let now = 2, pushes = 0;
  const writer = openRemoteRepoWriter(f.lock,f.ledger,{...f.port,pushAtomic(req,marker,beforePush){now=5001;beforePush?.();pushes++;f.port.pushAtomic(req,marker);}});
  const r=f.request('rr9',f.lease.fence);
  try {await assert.rejects(writer.write(f.lease,r,()=>now),/riconciliazione/);assert.equal(pushes,0);assert.equal(f.read(f.ref),f.base);assert.equal(f.read(f.markerRef),f.marker);assert.equal(writer.reconcile(r.operation).state,'uncertain');}
  finally {writer.close();}
});

// [Codex] Exercise the canonical hosted adapter, not only a stub RemoteGitPort.
// A network-blocking git shim makes the test fail safely if push is attempted.
test('RR10 hosted adapter rechecks after broker and before starting git push', async t => {
  const {createGitHubRemoteGitPort} = await import('../server/repoRemoteWriter.ts');
  const f = remoteFixture(t);
  const oldPath = process.env.PATH;
  const realGit = execFileSync('which',['git'],{encoding:'utf8'}).trim();
  const shim = join(f.d,'git');
  const attempted = join(f.d,'network-attempt');
  writeFileSync(shim, '#!/bin/sh\nfor arg in "$@"; do\n case "$arg" in push|fetch|ls-remote) printf blocked > '+JSON.stringify(attempted)+'; exit 97;; esac\ndone\nexec '+JSON.stringify(realGit)+' "$@"\n', {mode:0o700});
  let brokerCalls=0, now=2;
  const denied=Error('synthetic approval expired after broker');
  try {
    process.env.PATH=f.d+':'+(oldPath??'/usr/bin:/bin');
    const port=createGitHubRemoteGitPort({repo:f.repo,branch:f.branch,stagingGitDir:f.staging,installationToken:()=>{brokerCalls++; now=3; return 'ghs_'+'x'.repeat(36);}});
    assert.throws(()=>port.pushAtomic(f.request('rr10',f.lease.fence),f.marker,()=>{assert.equal(now,3);throw denied;}),/non inviata/);
    assert.equal(brokerCalls,1);
    assert.throws(()=>readFileSync(attempted),{code:'ENOENT'});
  } finally {if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;}
});

// [Codex] RV-01 B1 — a canonical adapter failure before Git starts is terminal,
// not ambiguous. Persist the outcome, never replay the same operation or fence.
test('RR11 proven non-dispatch releases the repository for a newly fenced write', async t => {
  const f = remoteFixture(t); let now = 2, calls = 0;
  const writer = openRemoteRepoWriter(f.lock,f.ledger,{...f.port,pushAtomic(req,marker,beforePush) {
    calls++; f.port.pushAtomic(req,marker,()=>{now=5001;beforePush?.();});
  }});
  const r = f.request('rr11',f.lease.fence);
  try {
    await assert.rejects(writer.write(f.lease,r,()=>now),/non inviata/);
    assert.equal(f.read(f.ref),f.base); assert.equal(f.read(f.markerRef),f.marker);
    assert.equal((await writer.write(f.lease,r,()=>now)).state,'aborted');
    assert.equal(writer.reconcile(r.operation).state,'aborted'); assert.equal(calls,1);
  } finally {writer.close();}
  const reopened = openRemoteRepoWriter(f.lock,f.ledger,f.port);
  try {
    assert.equal(reopened.reconcile(r.operation).state,'aborted');
    const raw=new DatabaseSync(f.ledger);
    try {
      assert.equal(raw.prepare('SELECT reason FROM forgia_remote_abort_v1 WHERE operation=?').get(r.operation)?.reason,'transport-preflight');
      assert.throws(()=>raw.exec('DELETE FROM forgia_remote_abort_v1'),/append-only/);
      assert.throws(()=>raw.exec("UPDATE forgia_remote_abort_v1 SET reason='before-port'"),/append-only/);
    } finally {raw.close();}
    const next = f.lock.acquire({repo:f.repo,holder:'codex',job:'new-review',now:5002,ttl:1000})!;
    assert.ok(next.fence>f.lease.fence);
    const r2 = f.request('rr11-next',next.fence);
    assert.equal((await reopened.write(next,r2,()=>5003)).state,'confirmed');
    assert.equal(f.read(f.ref),r2.commit);
  } finally {reopened.close();}
});

test('RR12 broker refusal before Git is aborted; an attempted Git is still uncertain', async t => {
  const {createGitHubRemoteGitPort} = await import('../server/repoRemoteWriter.ts');
  const f = remoteFixture(t);
  const oldPath=process.env.PATH, realGit=execFileSync('which',['git'],{encoding:'utf8'}).trim();
  const attempted=join(f.d,'attempted');
  writeFileSync(join(f.d,'git'),'#!/bin/sh\nfor arg in "$@"; do\n case "$arg" in push|fetch|ls-remote) printf blocked > '+JSON.stringify(attempted)+'; exit 97;; esac\ndone\nexec '+JSON.stringify(realGit)+' "$@"\n',{mode:0o700});
  let brokerOK=false;
  try {
    process.env.PATH=f.d+':'+(oldPath??'/usr/bin:/bin');
    const hosted=createGitHubRemoteGitPort({repo:f.repo,branch:f.branch,stagingGitDir:f.staging,installationToken:()=>{if(!brokerOK)throw Error('SECRET_FIXTURE');return 'ghs_'+'x'.repeat(36);}});
    if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;
    // Local fixture handles observation and preparation; only the real canonical
    // hosted push path is exercised, with its captured network-blocking PATH.
    const writer=openRemoteRepoWriter(f.lock,f.ledger,{...f.port,pushAtomic:hosted.pushAtomic});
    try {
      const r=f.request('rr12-broker',f.lease.fence);
      await assert.rejects(writer.write(f.lease,r,()=>2),/non inviata/);
      assert.throws(()=>readFileSync(attempted),{code:'ENOENT'});
      assert.equal(writer.reconcile(r.operation).state,'aborted');
      await assert.rejects(writer.write(f.lease,f.request('rr12-same-fence',f.lease.fence),()=>2),/UNIQUE/);
      assert.throws(()=>readFileSync(attempted),{code:'ENOENT'});
      assert.equal(f.lock.release(f.lease,3),true);
      const next=f.lock.acquire({repo:f.repo,holder:'codex',job:'new',now:4,ttl:1000})!;
      brokerOK=true;
      const r2=f.request('rr12-attempted',next.fence);
      await assert.rejects(writer.write(next,r2,()=>5),/riconciliazione/);
      assert.equal(readFileSync(attempted,'utf8'),'blocked');
      assert.equal(writer.reconcile(r2.operation).state,'uncertain');
      assert.equal(f.read(f.ref),f.base); assert.equal(f.read(f.markerRef),f.marker);
    } finally {writer.close();}
  } finally {if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;}
});

// [Codex] RV-01 B2 — never admit a second repo into a writer's lock file.
test('RL10 writer DB binding persists across connections; two repositories need separate files', async t => {
  const f=remoteFixture(t), other='owner/other';
  const reopened=openRepoWriteLock(join(f.d,'lock.db'));
  try {
    assert.throws(()=>reopened.acquire({repo:other,holder:'claude',job:'other',now:2,ttl:5000}),/dedicato/);
    assert.throws(()=>reopened.revoke(other,2,'operator','test'),/dedicato/);
    assert.equal(reopened.status('OWNER/FORGIA')?.fence,f.lease.fence);
  } finally {reopened.close();}
  const otherDb=join(f.d,'other.db');
  const second=openRepoWriteLock(otherDb);
  const lease=second.acquire({repo:other,holder:'claude',job:'other',now:1,ttl:5000})!;
  const secondWriter=openRemoteRepoWriter(second,join(f.d,'other-ledger.db'),{...f.port,repo:other});
  try {
    // Separate process really renews B while A's BEGIN IMMEDIATE is held.
    const script=`import {openRepoWriteLock} from ${JSON.stringify(new URL('../server/repoWriteLock.ts',import.meta.url).href)};
      const l=openRepoWriteLock(${JSON.stringify(otherDb)});
      if(!l.renew(${JSON.stringify(lease)},2,5000))process.exit(3);l.close();`;
    await f.lock.guardWrite(f.lease,()=>2,()=>{
      execFileSync(process.execPath,['--experimental-strip-types','--input-type=module','--eval',script],{timeout:3000});
      assert.equal(second.status(other)?.expires,5002);
    });
  } finally {secondWriter.close();second.close();}
});

test('RL11 mixed historical lock DB is refused without resetting existing fences', async t => {
  const f=remoteFixture(t), path=join(f.d,'mixed.db'), mixed=openRepoWriteLock(path);
  try {
    const a=mixed.acquire({repo:f.repo,holder:'codex',job:'one',now:1,ttl:1000})!;
    const b=mixed.acquire({repo:'owner/other',holder:'claude',job:'two',now:1,ttl:1000})!;
    assert.throws(()=>openRemoteRepoWriter(mixed,join(f.d,'mixed-ledger.db'),f.port),/migrazione offline/);
    assert.equal(mixed.status(a.repo)?.fence,a.fence);
    assert.equal(mixed.status(b.repo)?.fence,b.fence);
  } finally {mixed.close();}
});

test('RR13 legacy ambiguous intent stays blocked even if both refs are unchanged', async t => {
  const f=remoteFixture(t), r=f.request('rr13',f.lease.fence);
  const marker=f.port.prepare(r,f.port.observe(),f.lease.fence);
  const raw=new DatabaseSync(f.ledger);
  try {
    raw.prepare('INSERT INTO forgia_remote_intent_v1(operation,repo,ref,holder,job,fence,expectedHead,"commit",marker,state) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(r.operation,f.repo,f.ref,f.lease.holder,f.lease.job,f.lease.fence,r.expectedHead,r.commit,marker,'uncertain');
  } finally {raw.close();}
  assert.equal(f.writer.reconcile(r.operation).state,'uncertain');
  assert.equal(f.lock.release(f.lease,3),true);
  const next=f.lock.acquire({repo:f.repo,holder:'codex',job:'next',now:4,ttl:1000})!;
  await assert.rejects(f.writer.write(next,f.request('rr13-new',next.fence),()=>5),/precedente da riconciliare/);
  assert.equal(f.read(f.ref),f.base);assert.equal(f.read(f.markerRef),f.marker);
});
