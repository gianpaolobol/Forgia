// [Codex] GIA-37 — remote write gate candidate (2026-12-21).
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {repoIdentity, type RepoLease, type openRepoWriteLock} from './repoWriteLock.ts';

const sha = /^[a-f0-9]{40}$/;
const branchName = /^ai\/(codex|claude|gemini)\/[a-z0-9][a-z0-9._/-]*$/;
const markerRef = 'refs/heads/ai/forgia/fence';
type Lock = ReturnType<typeof openRepoWriteLock>;
type Request = Readonly<{operation: string; expectedHead: string; commit: string}>;
type Observation = Readonly<{head: string; marker: string}>;
type Intent = Readonly<Request & {repo: string; ref: string; holder: string; job: string; fence: number; marker: string; state: 'dispatching' | 'confirmed' | 'uncertain' | 'aborted'}>;

// [Codex] RV-01 B1: only trusted pre-dispatch code can issue this proof.
class RemotePushNotStarted extends Error {
  constructor() {super('Scrittura remota non inviata (aborted).');}
}
// Trusted, server-side transport only. Do not construct from agent/tool input.
export type RemoteGitPort = Readonly<{
  repo: string; ref: string;
  observe(): Observation;
  prepare(request: Request, observed: Observation, fence: number): string;
  pushAtomic(request: Request, marker: string, beforePush?: () => void): void;
}>;

type CommonTarget = Readonly<{repo: string; branch: string; stagingGitDir: string}>;
type Destination = Readonly<{kind: 'fixture'; remoteGitDir: string}> |
  Readonly<{kind: 'github'; installationToken: () => string}>;

// Real git protocol against an operator-owned, separate bare repository.
export function createFixtureRemoteGitPort(config: CommonTarget & Readonly<{remoteGitDir: string}>): RemoteGitPort {
  return createGitPort(config, {kind: 'fixture', remoteGitDir: config.remoteGitDir});
}

// GitHub documents the 2026 stateless ghs_APPID_JWT format. This is
// syntactic validation only; the trusted broker authenticates the scope.
export function isGitHubInstallationToken(value: unknown): value is string {
  return typeof value === 'string' && /^ghs_[A-Za-z0-9._-]{16,8192}$/.test(value);
}

// Operator-only, candidate GitHub HTTPS transport. The broker supplies a
// short-lived installation token scoped to this repository. No token in a
// URL, argv, Git config file, logs, database, or agent inputs. Isolation and
// credential provenance must still be enforced on the trusted writer host.
export function createGitHubRemoteGitPort(config: CommonTarget & Readonly<{installationToken: () => string}>): RemoteGitPort {
  if (typeof config.installationToken !== 'function') throw Error('Broker GitHub obbligatorio.');
  return createGitPort(config, {kind: 'github', installationToken: config.installationToken});
}

function createGitPort(config: CommonTarget, destination: Destination): RemoteGitPort {
  if (process.platform !== 'linux') throw Error('Writer remoto non collaudato su questa piattaforma.');
  const repo = repoIdentity(config.repo);
  if (!repo.includes('/') || !branchName.test(config.branch) || !isAbsolute(config.stagingGitDir)) throw Error('Destinazione non autorizzata.');
  const staging = realpathSync(config.stagingGitDir);
  const remote = destination.kind === 'fixture' ?
    (isAbsolute(destination.remoteGitDir) ? realpathSync(destination.remoteGitDir) : null) : null;
  if (destination.kind === 'fixture' && (!remote || staging === remote)) throw Error('Destinazione Git non separata.');
  const ref = 'refs/heads/' + config.branch;
  const url = remote ? pathToFileURL(remote).href : 'https://github.com/' + repo + '.git';
  const env: NodeJS.ProcessEnv = {PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C', NODE_ENV: 'production',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_NO_REPLACE_OBJECTS: '1',
    GIT_GRAFT_FILE: '/dev/null', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Forgia', GIT_AUTHOR_EMAIL: 'forgia@localhost',
    GIT_COMMITTER_NAME: 'Forgia', GIT_COMMITTER_EMAIL: 'forgia@localhost'};
  const networkArgs = new Set(['ls-remote', 'fetch', 'push']);
  const allowedLocalConfig = new Set(['core.repositoryformatversion', 'core.filemode', 'core.bare',
    'core.logallrefupdates', 'core.ignorecase', 'core.precomposeunicode']);
  function execute(args: string[], input: string | undefined, dir: string, operationEnv: NodeJS.ProcessEnv) {
    return execFileSync('git', ['--git-dir=' + dir, '-c', 'core.hooksPath=/dev/null',
      '-c', 'protocol.allow=never', '-c', remote ? 'protocol.file.allow=always' : 'protocol.https.allow=always',
      '-c', 'http.sslVerify=true', '-c', 'http.followRedirects=false', '-c', 'credential.helper=', ...args],
      {env: operationEnv, input, encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe']}).trim();
  }
  function git(args: string[], input?: string, dir = staging, beforeExecute?: () => void) {
    let operationEnv = env;
    try {
      if (destination.kind === 'github') {
        // Fresh, operator-owned bare staging only. Reject local config that
        // could rewrite URLs, load includes, change TLS or select helpers.
        let keys: string;
        try { keys = execute(['config', '--local', '--no-includes', '--name-only', '--list'], undefined, dir, env); }
        catch { throw Error('Configurazione Git locale non verificabile.'); }
        if (keys.split('\n').filter(Boolean).some(key => !allowedLocalConfig.has(key.toLowerCase()))) throw Error('Configurazione Git locale non autorizzata.');
        if (networkArgs.has(args[0])) {
          let token: string;
          try { token = destination.installationToken(); }
          catch { throw Error('Broker GitHub non disponibile.'); }
          if (!isGitHubInstallationToken(token)) throw Error('Token installazione non valido.');
          // Scope the extra header to canonical HTTPS. Never log the exception
          // or the environment, command output, raw credential or headers.
          operationEnv = {...env,
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: 'http.' + url + '.extraHeader',
            GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + Buffer.from('x-access-token:' + token, 'utf8').toString('base64')};
        }
      }
      beforeExecute?.(); // Recheck after the credential broker, immediately before Git.
    } catch (error) {
      // Only failures before execute() are proven unsent. Once execute is
      // entered, even spawn/timeout failures are conservatively ambiguous.
      if (args[0] === 'push') throw new RemotePushNotStarted();
      throw error;
    }
    try { return execute(args, input, dir, operationEnv); }
    catch { throw Error('Operazione Git non confermata.'); }
  }
  for (const dir of remote ? [staging, remote] : [staging]) {
    if (git(['rev-parse', '--is-bare-repository'], undefined, dir) !== 'true') throw Error('Repository bare obbligatorio.');
  }
  git(['check-ref-format', ref]);
  function observe(): Observation {
    const rows = git(['ls-remote', '--refs', url, ref, markerRef]).split('\n');
    const values = new Map<string, string>();
    for (const row of rows) {
      const [oid, name, extra] = row.split('\t');
      if (!sha.test(oid ?? '') || !name || extra !== undefined ||
          (name !== ref && name !== markerRef) || values.has(name)) throw Error('Riferimenti remoti non verificabili.');
      values.set(name, oid);
    }
    const head = values.get(ref), marker = values.get(markerRef);
    if (!head || !marker) throw Error('Ramo o marker remoto assente: bootstrap operatore richiesto.');
    return {head, marker};
  }
  function trailer(commit: string, key: string) {
    return git(['show', '-s', '--format=%(trailers:key=' + key + ',valueonly)', commit]);
  }
  function prepare(request: Request, observed: Observation, fence: number) {
    if (!sha.test(request.commit) || !sha.test(request.expectedHead) || !sha.test(observed.marker) || observed.head !== request.expectedHead) throw Error('Base Git cambiata.');
    if (git(['cat-file', '-t', request.commit]) !== 'commit' ||
        git(['rev-list', '--parents', '-n', '1', request.commit]) !== request.commit + ' ' + request.expectedHead ||
        trailer(request.commit, 'Forgia-Fence') !== String(fence)) throw Error('Commit o fence non autorizzati.');
    // Fetch the exact previously observed marker; never change a local branch.
    git(['fetch', '--no-tags', '--no-write-fetch-head', url, observed.marker]);
    if (git(['cat-file', '-t', observed.marker]) !== 'commit' ||
        trailer(observed.marker, 'Forgia-Repository') !== repo) throw Error('Marker remoto non valido.');
    const previous = trailer(observed.marker, 'Forgia-Fence');
    if (!/^(0|[1-9][0-9]*)$/.test(previous) || !Number.isSafeInteger(Number(previous)) || Number(previous) >= fence) throw Error('Fence remoto obsoleto o già consumato.');
    const tree = git(['rev-parse', observed.marker + '^{tree}']);
    const message = ['Forgia remote write', '', 'Forgia-Repository: ' + repo, 'Forgia-Fence: ' + fence,
      'Forgia-Operation: ' + request.operation, 'Forgia-Ref: ' + ref, 'Forgia-Commit: ' + request.commit, ''].join('\n');
    const marker = git(['commit-tree', tree, '-p', observed.marker], message);
    if (!sha.test(marker)) throw Error('Marker non valido.');
    return marker;
  }
  function pushAtomic(request: Request, marker: string, beforePush?: () => void) {
    // Both refs advance together; remote non-fast-forward rejection protects
    // the append-only marker against a competing writer. No fallback push.
    git(['push', '--atomic', '--porcelain', '--no-verify', url, request.commit + ':' + ref, marker + ':' + markerRef], undefined, staging, beforePush);
  }
  return {repo, ref, observe, prepare, pushAtomic};
}

// Intent ledger must be a durable, operator-protected DB distinct from the
// lease database. An unconfirmed write blocks all further writes to that repo.
export function openRemoteRepoWriter(lock: Lock, ledgerPath: string, port: RemoteGitPort,
  authorizeMutation?: () => void) {
  const repo = repoIdentity(port.repo), ref = port.ref;
  if (!repo.includes('/') || !ref.startsWith('refs/heads/') || !branchName.test(ref.slice('refs/heads/'.length)) || !isAbsolute(ledgerPath)) throw Error('Configurazione writer non valida.');
  lock.bindRepository(repo); // Reject shared/mixed-repository lock files (B2).
  const db = new DatabaseSync(ledgerPath);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS forgia_remote_intent_v1 (
      operation TEXT PRIMARY KEY, repo TEXT NOT NULL, ref TEXT NOT NULL, holder TEXT NOT NULL, job TEXT NOT NULL,
      fence INTEGER NOT NULL, expectedHead TEXT NOT NULL, "commit" TEXT NOT NULL, marker TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('dispatching','confirmed','uncertain')), UNIQUE(repo,fence)
    );
    CREATE TABLE IF NOT EXISTS forgia_remote_abort_v1 (
      operation TEXT PRIMARY KEY, at INTEGER NOT NULL,
      reason TEXT NOT NULL CHECK(reason IN ('before-port','transport-preflight'))
    );
    CREATE TRIGGER IF NOT EXISTS forgia_remote_abort_no_update BEFORE UPDATE ON forgia_remote_abort_v1
      BEGIN SELECT RAISE(ABORT,'Audit append-only.'); END;
    CREATE TRIGGER IF NOT EXISTS forgia_remote_abort_no_delete BEFORE DELETE ON forgia_remote_abort_v1
      BEGIN SELECT RAISE(ABORT,'Audit append-only.'); END;`);
  // Preserve v1 intent rows and schema; an append-only proof overlays the
  // terminal aborted state. Legacy uncertain/dispatching rows are NOT cleared.
  function get(operation: string): Intent | undefined {
    const row = db.prepare(`SELECT i.*, a.operation AS abort_id FROM forgia_remote_intent_v1 i
      LEFT JOIN forgia_remote_abort_v1 a ON a.operation=i.operation WHERE i.operation=?`).get(operation) as unknown as (Intent & {abort_id: string | null}) | undefined;
    if (!row) return undefined;
    const {abort_id,...intent}=row;
    return abort_id === null ? intent : {...intent,state:'aborted'};
  }
  function pending() {
    return db.prepare(`SELECT i.operation FROM forgia_remote_intent_v1 i
      WHERE i.repo=? AND i.state<>'confirmed' AND NOT EXISTS
      (SELECT 1 FROM forgia_remote_abort_v1 a WHERE a.operation=i.operation)`).get(repo);
  }
  function abort(operation: string, reason: 'before-port' | 'transport-preflight'): never {
    // Durable, terminal evidence; never erase the intent or reuse its fence.
    const result=db.prepare(`INSERT INTO forgia_remote_abort_v1(operation,at,reason)
      SELECT operation,?,? FROM forgia_remote_intent_v1 WHERE operation=? AND state<>'confirmed'`)
      .run(Date.now(),reason,operation);
    if (result.changes !== 1) throw Error('Esito non riconciliato: prova di abort non registrata.');
    throw new RemotePushNotStarted();
  }
  function record(intent: Intent) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (pending()) throw Error('Scrittura precedente da riconciliare.');
      db.prepare('INSERT INTO forgia_remote_intent_v1(operation,repo,ref,holder,job,fence,expectedHead,"commit",marker,state) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(intent.operation, repo, ref, intent.holder, intent.job, intent.fence, intent.expectedHead, intent.commit, intent.marker, intent.state);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function mark(operation: string, state: 'confirmed' | 'uncertain') {
    // A concurrent read-only reconciliation can confirm, never demote.
    db.prepare(`UPDATE forgia_remote_intent_v1 SET state=? WHERE operation=? AND state<>'confirmed'
      AND NOT EXISTS (SELECT 1 FROM forgia_remote_abort_v1 a WHERE a.operation=forgia_remote_intent_v1.operation)`).run(state, operation);
    return get(operation)!;
  }
  function check(lease: RepoLease, request: Request) {
    if (repoIdentity(lease.repo) !== repo ||
        !/^[a-zA-Z0-9._-]{1,100}$/.test(request.operation) ||
        !sha.test(request.expectedHead) || !sha.test(request.commit) ||
        request.expectedHead === request.commit) throw Error('Richiesta non valida.');
  }
  function matches(intent: Intent, lease: RepoLease, request: Request) {
    return intent.repo === repo && intent.ref === ref && intent.holder === lease.holder &&
      intent.job === lease.job && intent.fence === lease.fence &&
      intent.expectedHead === request.expectedHead && intent.commit === request.commit;
  }
  function verify(intent: Intent) {
    const observed = port.observe();
    return observed.head === intent.commit && observed.marker === intent.marker;
  }
  return {
    async write(lease: RepoLease, request: Request, clock = Date.now): Promise<Intent> {
      check(lease, request);
      // A retry only reads an identical operation. Never dispatches it again.
      const prior = get(request.operation);
      if (prior) {
        if (!matches(prior, lease, request)) throw Error('Chiave operazione già usata.');
        return prior;
      }
      return lock.guardWrite(lease, clock, (fence, assertActive) => {
        if (pending()) throw Error('Scrittura precedente da riconciliare.');
        const observed = port.observe();
        const marker = port.prepare(request, observed, fence);
        if (!sha.test(marker)) throw Error('Marker non valido.');
        assertActive();
        const intent: Intent = {...request, repo, ref, holder: lease.holder, job: lease.job, fence, marker, state: 'dispatching'};
        record(intent); // committed to disk before any push
        const checkMutation = () => {assertActive(); authorizeMutation?.();};
        try {checkMutation();} catch {abort(intent.operation,'before-port');}
        try {
          port.pushAtomic(request, marker, checkMutation);
        } catch (error) {
          if (error instanceof RemotePushNotStarted) abort(intent.operation,'transport-preflight');
          mark(intent.operation,'uncertain');
          throw Error('Scrittura remota non confermata: riconciliazione obbligatoria.');
        }
        try {
          if (!verify(intent)) throw Error('Esito remoto non verificato.');
          return mark(intent.operation, 'confirmed');
        } catch {
          // Once push was attempted no observation or timeout proves no send.
          mark(intent.operation, 'uncertain');
          throw Error('Scrittura remota non confermata: riconciliazione obbligatoria.');
        }
      });
    },
    // No writes to Git in recovery. If a later remote state obscures evidence,
    // the intent stays blocked pending independent operator reconciliation.
    reconcile(operation: string): Intent {
      const intent = get(operation);
      if (!intent || intent.repo !== repo || intent.ref !== ref) throw Error('Operazione sconosciuta.');
      if (intent.state === 'confirmed' || intent.state === 'aborted') return intent;
      return verify(intent) ? mark(operation, 'confirmed') : mark(operation, 'uncertain');
    },
    close() { db.close(); },
  };
}
