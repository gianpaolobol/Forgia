// [Codex] GIA-37: trusted, server-only review-gated Git write entrypoint.
import {verify, type KeyObject} from 'node:crypto';
import {repoIdentity, type RepoLease, type openRepoWriteLock} from './repoWriteLock.ts';
import {openRemoteRepoWriter, type RemoteGitPort} from './repoRemoteWriter.ts';

const identity = /^[a-z][a-z0-9._-]{0,63}$/;
const id = /^[a-zA-Z0-9._-]{1,100}$/;
const sha = /^[a-f0-9]{40}$/;
const fields = ['version','repo','ref','holder','job','fence','operation','expectedHead','commit','reviewer','reviewId','issuedAt','expiresAt'] as const;
const maxApprovalMs = 60 * 60 * 1000;
type Approval = Readonly<{
  version: 1; repo: string; ref: string; holder: string; job: string; fence: number;
  operation: string; expectedHead: string; commit: string; reviewer: string; reviewId: string;
  issuedAt: number; expiresAt: number;
}>;
const denial = () => Error('Approvazione indipendente del commit mancante, scaduta o non valida.');

// Domain-separated deterministic tuple, not caller-controlled JSON ordering.
// A reviewer signs these exact bytes with a separate Ed25519 key. No private
// reviewer key belongs on the writer host. This format is a candidate, not an
// assertion that existing GitHub/Linear comments are authenticated approvals.
export function repoReviewBytes(value: unknown): Buffer {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || !fields.every(k => Object.hasOwn(value,k))) throw denial();
  const a = value as Approval;
  if (a.version !== 1 || typeof a.repo !== 'string' || a.repo !== repoIdentity(a.repo) || !a.repo.includes('/') ||
      typeof a.ref !== 'string' || !/^refs\/heads\/ai\/(codex|claude|gemini)\/[a-z0-9][a-z0-9._/-]*$/.test(a.ref) ||
      typeof a.holder !== 'string' || !identity.test(a.holder) || typeof a.reviewer !== 'string' || !identity.test(a.reviewer) ||
      a.holder === a.reviewer || !a.ref.startsWith('refs/heads/ai/' + a.holder + '/') ||
      typeof a.job !== 'string' || !id.test(a.job) || typeof a.operation !== 'string' || !id.test(a.operation) ||
      typeof a.reviewId !== 'string' || !id.test(a.reviewId) || !Number.isSafeInteger(a.fence) || a.fence < 1 ||
      typeof a.expectedHead !== 'string' || !sha.test(a.expectedHead) || typeof a.commit !== 'string' || !sha.test(a.commit) || a.expectedHead === a.commit ||
      !Number.isSafeInteger(a.issuedAt) || a.issuedAt < 0 || !Number.isSafeInteger(a.expiresAt) || a.expiresAt <= a.issuedAt ||
      a.expiresAt - a.issuedAt > maxApprovalMs) throw denial();
  return Buffer.from(JSON.stringify(['forgia-repo-review-v1', ...fields.map(k => a[k])]), 'utf8');
}

type TrustedPolicy = Readonly<{reviewer: string; publicKey: KeyObject; writer: string}>;

// The lock, shared ledger, port, policy and clock MUST be configured by the
// isolated writer host, never by an agent payload. No HTTP/agent tool exposes
// this API. Revocation of the lease cancels undispatched writes; a push already
// in flight may have occurred. The reviewer key must be pinned out of band.
export function createReviewedRepoDispatcher(lock: ReturnType<typeof openRepoWriteLock>, ledgerPath: string,
  port: RemoteGitPort, policy: TrustedPolicy, clock: () => number = Date.now) {
  const {reviewer, publicKey, writer} = policy;
  if (!identity.test(reviewer) || !identity.test(writer) || reviewer === writer || publicKey.type !== 'public' ||
      publicKey.asymmetricKeyType !== 'ed25519' || !port.ref.startsWith('refs/heads/ai/' + writer + '/')) throw denial();
  const repo = repoIdentity(port.repo), ref = port.ref;
  return {
    async dispatch(leaseValue: RepoLease, approval: unknown, signature: unknown) {
      // Validate and snapshot once before any external operation. Do not retain
      // mutable input references across the async call or allow a key per request.
      let a: Approval, bytes: Buffer, sig: Buffer;
      try {
        bytes = repoReviewBytes(approval);
        a = Object.freeze({...approval as Approval});
        if (!bytes.equals(repoReviewBytes(a))) throw denial();
        if (typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) throw denial();
        sig = Buffer.from(signature,'base64url');
        if (sig.length !== 64 || sig.toString('base64url') !== signature) throw denial();
      } catch { throw denial(); }
      const lease = Object.freeze({...leaseValue});
      const check = () => {
        const now = clock();
        if (!Number.isSafeInteger(now) || now < a.issuedAt || now >= a.expiresAt ||
            a.repo !== repo || a.ref !== ref || a.reviewer !== reviewer || a.holder !== writer ||
            a.repo !== repoIdentity(lease.repo) || a.holder !== lease.holder || a.job !== lease.job || a.fence !== lease.fence ||
            !verify(null,bytes,publicKey,sig)) throw denial();
      };
      check();
      // Gate the actual write under guardWrite, including after potentially slow
      // preparation. A denial after the durable intent is recorded remains
      // uncertain/fail-closed; an operator must reconcile, never replay blindly.
      const gated: RemoteGitPort = {...port,
        prepare(request, observed, fence) {check(); return port.prepare(request,observed,fence);},
        pushAtomic(request, marker, beforePush) {check(); port.pushAtomic(request,marker,()=>{beforePush?.();check();});}};
      const remote = openRemoteRepoWriter(lock,ledgerPath,gated);
      try { return await remote.write(lease,{operation:a.operation,expectedHead:a.expectedHead,commit:a.commit},clock); }
      finally { remote.close(); }
    },
    // Host-only, read-only reconciliation; never re-dispatches.
    reconcile(operation: string) {
      const remote = openRemoteRepoWriter(lock,ledgerPath,port);
      try {return remote.reconcile(operation);} finally {remote.close();}
    },
  };
}
