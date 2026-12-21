import {DatabaseSync} from 'node:sqlite';

// [Claude] Lock esclusivo per repository — 2026-11-30.
// Un solo writer per repository: lease con scadenza e rinnovo, fencing token monotono,
// recupero dopo crash (lease scaduto => nuovo writer con fence più alto), idempotenza
// per chiave, protezione da job duplicati, revoca effettiva, audit persistente
// append-only e controllo dell'esclusività al punto reale di scrittura (guardWrite).
// Server-only. Ogni writer Git vincola il DB a un singolo repository.
// Tutti i processi dello stesso repository condividono quel DB, non quello di altri repo.

export type RepoLease = {repo: string; holder: string; job: string; fence: number};
type LockRow = {repo: string; holder: string | null; job: string | null; fence: number; expires: number | null};

const MAX_TTL = 600000;

// Identità del repository normalizzata prima di creare/accedere al lease.
// GitHub tratta owner e nome repository senza distinzione di maiuscole:
// altrimenti "owner/Forgia" e "OWNER/forgia" aggirerebbero il lock.
// I nomi brevi restano ammessi per retrocompatibilità con i test locali.
export function repoIdentity(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 200 ||
      !/^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9][a-z0-9_.-]*)?$/i.test(value)) {
    throw Error('Repository non valido.');
  }
  return value.toLowerCase();
}

export function openRepoWriteLock(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS forgia_repo_binding_v1 (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), repo TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS forgia_repo_binding_no_update BEFORE UPDATE ON forgia_repo_binding_v1
      BEGIN SELECT RAISE(ABORT,'Binding immutabile.'); END;
    CREATE TRIGGER IF NOT EXISTS forgia_repo_binding_no_delete BEFORE DELETE ON forgia_repo_binding_v1
      BEGIN SELECT RAISE(ABORT,'Binding immutabile.'); END;
    CREATE TABLE IF NOT EXISTS forgia_repo_lock_v1 (
      repo TEXT PRIMARY KEY, holder TEXT, job TEXT,
      fence INTEGER NOT NULL DEFAULT 0 CHECK(fence>=0), expires INTEGER
    );
    CREATE TABLE IF NOT EXISTS forgia_repo_job_v1 (
      idem_key TEXT PRIMARY KEY, repo TEXT NOT NULL, job TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS forgia_repo_audit_v1 (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, repo TEXT NOT NULL,
      holder TEXT, job TEXT, fence INTEGER, event TEXT NOT NULL, detail TEXT
    );
    CREATE TRIGGER IF NOT EXISTS forgia_repo_audit_no_update BEFORE UPDATE ON forgia_repo_audit_v1
      BEGIN SELECT RAISE(ABORT,'Audit append-only.'); END;
    CREATE TRIGGER IF NOT EXISTS forgia_repo_audit_no_delete BEFORE DELETE ON forgia_repo_audit_v1
      BEGIN SELECT RAISE(ABORT,'Audit append-only.'); END;`);
  const q = (sql: string) => db.prepare(sql);
  let inTx = false;
  function begin() { db.exec('BEGIN IMMEDIATE'); inTx = true; }
  function end(ok: boolean) { db.exec(ok ? 'COMMIT' : 'ROLLBACK'); inTx = false; }
  function tx<T>(fn: () => T): T {
    begin();
    try { const v = fn(); end(true); return v; } catch (e) { end(false); throw e; }
  }
  // [Codex] RV-01 B2: BEGIN IMMEDIATE spans the Git call. Enforce one
  // repository per writer lock file; do not silently split/reset old fences.
  function boundRepo() {
    return (q('SELECT repo FROM forgia_repo_binding_v1 WHERE singleton=1').get() as {repo: string} | undefined)?.repo;
  }
  function assertRepository(repo: string) {
    const bound = boundRepo();
    if (bound !== undefined && bound !== repo) throw Error('Database lock dedicato a un altro repository.');
  }
  function bindRepository(value: string) {
    const repo = repoIdentity(value);
    assertRepository(repo);
    if (boundRepo() === repo) return;
    if (inTx) throw Error('Binding durante scrittura non ammesso.');
    tx(() => {
      assertRepository(repo);
      if (boundRepo() === repo) return;
      for (const table of ['forgia_repo_lock_v1','forgia_repo_job_v1','forgia_repo_audit_v1']) {
        if (q('SELECT 1 FROM ' + table + ' WHERE repo<>? LIMIT 1').get(repo))
          throw Error('Database lock non dedicato: migrazione offline operatore richiesta.');
      }
      q('INSERT INTO forgia_repo_binding_v1(singleton,repo) VALUES(1,?)').run(repo);
    });
  }
  function checkNow(now: number) { if (!Number.isSafeInteger(now) || now < 0) throw Error('Clock non valido.'); }
  function checkStr(v: unknown, what: string) { if (typeof v !== 'string' || !v || v.length > 200) throw Error(what + ' non valido.'); }
  function checkTtl(ttl: number) { if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > MAX_TTL) throw Error('TTL non valido.'); }
  function checkLease(l: RepoLease) {
    if (!l) throw Error('Lease non valido.');
    checkStr(l.repo, 'Repository'); checkStr(l.holder, 'Holder'); checkStr(l.job, 'Job');
    if (!Number.isSafeInteger(l.fence) || l.fence < 1) throw Error('Lease non valido.');
  }
  function audit(now: number, repo: string, holder: string | null, job: string | null, fence: number | null, event: string, detail: string | null = null) {
    q('INSERT INTO forgia_repo_audit_v1(at,repo,holder,job,fence,event,detail) VALUES(?,?,?,?,?,?,?)').run(now, repo, holder, job, fence, event, detail);
  }
  function row(repo: string) { return q('SELECT * FROM forgia_repo_lock_v1 WHERE repo=?').get(repo) as unknown as LockRow | undefined; }
  function valid(l: RepoLease, now: number) {
    const r = row(l.repo);
    return !!r && r.holder === l.holder && r.job === l.job && r.fence === l.fence && r.expires !== null && r.expires > now;
  }

  return {
    bindRepository,
    // Restituisce il lease o null se il repository è già in scrittura da altri / job duplicato.
    acquire(o: {repo: string; holder: string; job: string; now: number; ttl: number; idempotencyKey?: string}): RepoLease | null {
      o = {...o, repo: repoIdentity(o.repo)};
      checkStr(o.repo, 'Repository'); checkStr(o.holder, 'Holder'); checkStr(o.job, 'Job'); checkNow(o.now); checkTtl(o.ttl);
      if (o.idempotencyKey !== undefined) checkStr(o.idempotencyKey, 'Chiave');
      assertRepository(o.repo);
      return tx(() => {
        assertRepository(o.repo);
        if (o.idempotencyKey !== undefined) {
          const prev = q('SELECT repo,job FROM forgia_repo_job_v1 WHERE idem_key=?').get(o.idempotencyKey) as {repo: string; job: string} | undefined;
          if (prev && (prev.job !== o.job || prev.repo !== o.repo)) { audit(o.now, o.repo, o.holder, o.job, null, 'duplicate-rejected', 'chiave già usata da ' + prev.job); return null; }
          if (!prev) q('INSERT INTO forgia_repo_job_v1(idem_key,repo,job,at) VALUES(?,?,?,?)').run(o.idempotencyKey, o.repo, o.job, o.now);
        }
        const r = row(o.repo);
        if (r && r.holder !== null && r.expires !== null && r.expires > o.now) {
          if (r.holder === o.holder && r.job === o.job) return {repo: o.repo, holder: o.holder, job: o.job, fence: r.fence};
          audit(o.now, o.repo, o.holder, o.job, r.fence, 'denied', 'occupato da ' + r.holder + '/' + r.job);
          return null;
        }
        const fence = (r?.fence ?? 0) + 1;
        const takeover = !!r && r.holder !== null;
        q('INSERT INTO forgia_repo_lock_v1(repo,holder,job,fence,expires) VALUES(?,?,?,?,?) ON CONFLICT(repo) DO UPDATE SET holder=excluded.holder,job=excluded.job,fence=excluded.fence,expires=excluded.expires')
          .run(o.repo, o.holder, o.job, fence, o.now + o.ttl);
        audit(o.now, o.repo, o.holder, o.job, fence, takeover ? 'acquire-after-expiry' : 'acquire', takeover ? 'lease scaduto di ' + r!.holder + '/' + r!.job + ' fence ' + r!.fence : null);
        return {repo: o.repo, holder: o.holder, job: o.job, fence};
      });
    },
    renew(l: RepoLease, now: number, ttl: number): boolean {
      l = {...l, repo: repoIdentity(l.repo)};
      checkLease(l); checkNow(now); checkTtl(ttl);
      assertRepository(l.repo);
      return tx(() => {
        assertRepository(l.repo);
        if (!valid(l, now)) { audit(now, l.repo, l.holder, l.job, l.fence, 'renew-rejected'); return false; }
        q('UPDATE forgia_repo_lock_v1 SET expires=max(expires,?) WHERE repo=?').run(now + ttl, l.repo);
        audit(now, l.repo, l.holder, l.job, l.fence, 'renew');
        return true;
      });
    },
    release(l: RepoLease, now: number): boolean {
      l = {...l, repo: repoIdentity(l.repo)};
      checkLease(l); checkNow(now);
      assertRepository(l.repo);
      return tx(() => {
        assertRepository(l.repo);
        if (!valid(l, now)) { audit(now, l.repo, l.holder, l.job, l.fence, 'release-rejected'); return false; }
        q('UPDATE forgia_repo_lock_v1 SET holder=NULL,job=NULL,expires=NULL WHERE repo=?').run(l.repo);
        audit(now, l.repo, l.holder, l.job, l.fence, 'release');
        return true;
      });
    },
    // Revoca effettiva: il fence avanza, quindi ogni lease emesso prima diventa inutilizzabile.
    revoke(repo: string, now: number, by: string, reason: string): number {
      repo = repoIdentity(repo);
      checkStr(repo, 'Repository'); checkNow(now); checkStr(by, 'Autore');
      assertRepository(repo);
      return tx(() => {
        assertRepository(repo);
        const r = row(repo);
        const fence = (r?.fence ?? 0) + 1;
        q('INSERT INTO forgia_repo_lock_v1(repo,holder,job,fence,expires) VALUES(?,NULL,NULL,?,NULL) ON CONFLICT(repo) DO UPDATE SET holder=NULL,job=NULL,expires=NULL,fence=excluded.fence').run(repo, fence);
        audit(now, repo, r?.holder ?? null, r?.job ?? null, fence, 'revoke', by + ': ' + String(reason).slice(0, 200));
        return fence;
      });
    },
    // Punto reale di scrittura: verifica il lease e tiene il lock del database per tutta la scrittura,
    // così nessun altro processo può acquisire, revocare o scrivere finché `write` non termina.
    // `write` riceve il fence da propagare al sistema di destinazione (es. trailer del commit).
    async guardWrite<T>(l: RepoLease, clock: () => number, write: (fence: number, assertActive: () => void) => Promise<T> | T): Promise<T> {
      l = {...l, repo: repoIdentity(l.repo)};
      checkLease(l);
      if (inTx) throw Error('Scrittura annidata non ammessa.');
      assertRepository(l.repo);
      begin();
      let ok = false, active = true;
      const assertActive = () => {
        const at = clock(); checkNow(at);
        if (!active || !inTx || !valid(l, at)) throw Object.assign(Error('Lease non valido o scaduto: scrittura negata.'), {status: 409});
      };
      try {
        const now = clock(); checkNow(now);
        assertRepository(l.repo);
        if (!valid(l, now)) {
          audit(now, l.repo, l.holder, l.job, l.fence, 'write-rejected');
          end(true);
          throw Object.assign(Error('Lease non valido o revocato: scrittura negata.'), {status: 409});
        }
        audit(now, l.repo, l.holder, l.job, l.fence, 'write-start');
        const v = await write(l.fence, assertActive);
        audit(clock(), l.repo, l.holder, l.job, l.fence, 'write-done');
        end(true); ok = true;
        return v;
      } catch (e) {
        if (inTx && !ok) { try { audit(clock(), l.repo, l.holder, l.job, l.fence, 'write-failed', 'esito da riconciliare; dettagli non registrati'); end(true); } catch { if (inTx) end(false); } }
        throw e;
      } finally { active = false; }
    },
    status(repo: string) { return row(repoIdentity(repo)) ?? null; },
    auditTrail(repo: string) { return q('SELECT seq,at,holder,job,fence,event,detail FROM forgia_repo_audit_v1 WHERE repo=? ORDER BY seq').all(repoIdentity(repo)); },
    close() { db.close(); },
  };
}
