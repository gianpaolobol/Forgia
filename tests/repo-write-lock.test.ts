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
