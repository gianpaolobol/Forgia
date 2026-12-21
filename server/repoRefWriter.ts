import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {repoIdentity, type RepoLease, type openRepoWriteLock} from './repoWriteLock.ts';

type Lock = ReturnType<typeof openRepoWriteLock>;
type LocalTarget = Readonly<{repo: string; gitDir: string; branch: string}>;
type RefWrite = Readonly<{expectedHead: string; commit: string}>;
const marker = 'refs/forgia/last-write';
const zero = '0'.repeat(40);
const sha = /^[a-f0-9]{40}$/;

// Operator-owned local bare repository only. No shell, network, hooks,
// checkout or arbitrary target supplied by an AI request. The operator must
// prevent alternative writers and protect the DB and Git directory.
export function createLocalRepoRefWriter(lock: Lock, target: LocalTarget) {
  if (process.platform !== 'linux') throw Error('Writer locale non collaudato su questa piattaforma.');
  const repo = repoIdentity(target.repo);
  if (!repo.includes('/') || !isAbsolute(target.gitDir)) throw Error('Destinazione non valida.');
  if (!/^ai\/(codex|claude|gemini)\/[a-z0-9][a-z0-9._/-]*$/.test(target.branch)) throw Error('Ramo non autorizzato.');
  const gitDir = realpathSync(target.gitDir);
  const ref = 'refs/heads/' + target.branch;
  // Do not inherit GIT_* overrides, credentials or caller-provided config.
  const env: NodeJS.ProcessEnv = {PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C', NODE_ENV: 'production',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null', GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0'};
  function git(args: string[], input?: string): string {
    return execFileSync('git', ['--git-dir=' + gitDir, '-c', 'core.hooksPath=/dev/null',
      '-c', 'protocol.allow=never', ...args], {env, input, encoding: 'utf8',
      timeout: 5000, maxBuffer: 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe']}).trim();
  }
  function status(err: unknown) { return (err as {status?: number})?.status; }
  function directRef(name: string): string | null {
    // Reject symbolic refs rather than following them, even to another ai branch.
    try { git(['symbolic-ref', '--quiet', name]); }
    catch (e) {
      if (status(e) !== 1) throw Error('Riferimento non verificabile.');
      try { git(['show-ref', '--exists', name]); }
      catch (missing) {
        if (status(missing) === 2) return null;
        throw Error('Riferimento non verificabile.');
      }
      const value = git(['show-ref', '--verify', '--hash', name]);
      if (!sha.test(value)) throw Error('Riferimento non valido.');
      return value;
    }
    throw Error('Riferimento simbolico non autorizzato.');
  }
  function fenceOf(commit: string): number {
    if (git(['cat-file', '-t', commit]) !== 'commit') throw Error('Oggetto non commit.');
    const value = git(['show', '-s', '--format=%(trailers:key=Forgia-Fence,valueonly)', commit]);
    if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error('Trailer fence non valido.');
    return Number(value);
  }
  if (git(['rev-parse', '--is-bare-repository']) !== 'true') throw Error('Repository bare obbligatorio.');
  git(['check-ref-format', ref]);
  lock.bindRepository(repo); // One lock file per canonical repository (RV-01 B2).

  return async function write(lease: RepoLease, request: RefWrite, clock: () => number = Date.now) {
    if (repoIdentity(lease.repo) !== repo) throw Error('Lease per altro repository.');
    const {expectedHead, commit} = request;
    if (!sha.test(expectedHead) || !sha.test(commit) || expectedHead === zero || commit === expectedHead) throw Error('SHA non validi.');
    return lock.guardWrite(lease, clock, (fence, assertActive) => {
      if (fenceOf(commit) !== fence) throw Error('Fence del commit non corrispondente.');
      // A single, direct child of the reviewed base: no history rewriting or merge.
      if (git(['rev-list', '--parents', '-n', '1', commit]) !== commit + ' ' + expectedHead) throw Error('Commit non fast-forward diretto.');
      if (directRef(ref) !== expectedHead) throw Error('Base Git cambiata.');
      const previous = directRef(marker);
      // One ref mutation per fence. Even a restored/stale lock DB cannot reuse
      // an older fence on this destination as long as its marker is retained.
      if (previous !== null && fenceOf(previous) >= fence) throw Error('Fence già consumato o obsoleto.');
      // Atomically compare-and-swap both the branch and destination marker.
      // no-deref prevents a symbolic-ref substitution from following elsewhere.
      const commands = ['start', 'option no-deref',
        'update ' + ref + ' ' + commit + ' ' + expectedHead,
        'option no-deref',
        'update ' + marker + ' ' + commit + ' ' + (previous ?? zero),
        'prepare', 'commit', ''].join('\n');
      assertActive();
      try { git(['update-ref', '--stdin'], commands); }
      catch { throw Error('Scrittura Git non confermata: riconciliare prima di ripetere.'); }
      return {repo, ref, commit, fence};
    });
  };
}
