# [Codex] GIA-37 — remote write gate / candidate (2026-12-21)

Status: not production-qualified. Builds on the consolidated GIA-37 candidate.
`server/repoRemoteWriter.ts` adds a synchronous Git transport for trusted,
operator-owned staging and destination bare repositories. The separate remote
is accessed via Git protocol, not direct ref mutation. The hosted candidate
uses a canonical GitHub HTTPS URL and broker-supplied short-lived installation
token, not a stored credential or a token in command-line arguments. A clean
operator-owned bare staging config is mandatory; redirects, credential helpers,
non-HTTPS protocols and inherited Git overrides are disabled.

## Invariants and recovery

- Canonical owner/repository identity, fixed agent branch, reviewed direct
  child commit, exact preflight base and matching fencing trailer.
- A single append-only branch `refs/heads/ai/forgia/fence` records repository,
  fence, operation, target ref and commit. The operator must initialize it
  with a trusted repository identity and fence zero (or a verified current
  fence after a migration). Missing/invalid marker is a hard stop.
- Marker and target branch must advance in one non-force atomic push.
  No fallback. Independent restored lock databases cannot reuse a fence
  already recorded at the destination. Different writers racing from the
  same marker produce competing children: only one can fast-forward.
- SQLite ledger (separate persistent file from the lock database) records
  the exact intent before dispatch; uncertain/dispatching operations
  block any new operation against that repository in that ledger.
  Identical retries return the stored state, never re-dispatch. Read-only
  reconciliation confirms exact marker and target SHA; otherwise the
  operator must investigate. There is deliberately no auto-clear or replay.
- No main/release merge, force push, or write network access in this
  fixture transport. All paths and the port must be operator-supplied,
  never derived from agent inputs.

## Tests

RR1–RR7 run in the existing lock suite with Node 24, real Git repositories
and SQLite: success and persistence, wrong/fenced/revoked requests,
response lost after successful push and recovery, conflicting marker update
across branches rejecting the entire transaction, absent marker and remote
with atomic capability disabled, and abrupt worker exit after a successful push
with a durable dispatching intent. RR7 checks hosted branch/config and synthetic invalid-token rejection before network.
Local total: 22/22 (RL1–9, RW1–6, RR1–7).

## Required before hosted activation (GIA-37 remains open)

1. GitHub native atomic push and conflicting-marker rejection verified in
   [synthetic pilot run 50818354325](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50818354325). This used the pilot workflow token, not the dedicated App. The new HTTPS adapter is a candidate; qualify it with a scoped App token and a protected pilot before production activation.
2. Enforce sole-writer credentials; prevent direct writes, ref deletion,
   forced updates and bypass to both the marker and all managed refs.
   A cooperative client alone is not a security boundary. Protect staging,
   configs, databases, executable environment and operator review records.
3. Enforce the approved commit/branch/operation at the trusted entrypoint;
   the current code tests the Git invariants but does not itself authenticate
   an independent reviewer. Integrate with the actual write dispatcher.
4. Qualify cutover, crash/restart, bounded dispatch/revocation timing and
   manual reconciliation on a disposable hosted repository. Preserve the
   marker across backup/migration, and ensure the ledger is shared by all
   authorized writer instances. If atomic push is unavailable, stop and
   design an equivalent destination-enforced gateway; no sequential pushes.
5. Independent RV-01 review and explicit authorized activation; do not
   unblock AUTOMCP or declare GIA-37 complete on fixture tests alone.

References: https://git-scm.com/docs/git-push (atomic push);
https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets .

## Evidence checkpoint — [Codex], 2026-12-21

- Synthetic public pilot only: [forgia-writer-pilot](https://github.com/gianpaolobol/forgia-writer-pilot). No production data, source commit, or secret in that repo. Standard public runner, no artifacts.
- Native GitHub atomic push and conflicting-marker rejection confirmed in [50818354325](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50818354325).
- Exact Forgia code candidate `b43d25917bcd7a12b7726186c8a4967801f045c2`: [50819769934](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50819769934) both jobs green. Real HTTPS adapter used only the pilot's ephemeral workflow token; confirmed first write, idempotent retry, response lost after successful second push, read-only reconciliation, unchanged unrelated branch and main. Full npm ci/check/test: 373 tests reported in unit/runner suites, 370 pass, 3 skip, zero fail; all loopback suites pass. Initial attempt halted before mutation; token syntax now accepts legacy and documented stateless `ghs_APPID_JWT` format (see https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-authentication-to-github).
- Active [append-only ruleset 30126402](https://github.com/gianpaolobol/forgia-writer-pilot/settings/rules/30126402), all pilot branches, no bypass, prohibits deletion and non-fast-forward updates, requires linear history. Separate [exclusive ruleset 30126592](https://github.com/gianpaolobol/forgia-writer-pilot/settings/rules/30126592), at the initial checkpoint no bypass, restricts creation/update of `ai/*/gate` and `ai/forgia/fence`. Keeping the two rulesets separate ensures an eventual app bypass of the update gate does not bypass append-only constraints.
- [50820203990](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50820203990) denied a valid single-target fast-forward, a valid marker fast-forward, and an atomic two-ref update by normal workflow token, all GH013; refs unchanged. At that initial checkpoint the pilot failed closed until an authorized App became available.
- Private account-only App registered successfully: `forgia-writer-pilot-gianpaolobol`, App ID 6328037, no webhook, no device flow/user OAuth, Contents read/write and mandatory Metadata read, no broader permissions. GitHub requires a private key before installation; no key generated or copied by the agent, no installation and no bypass yet. Owner must generate and store key securely, then install on synthetic pilot only. Add only its App identity as bypass of exclusive ruleset (not append-only); exercise positive authorized and negative ordinary-token tests, revoke ephemeral token after test. Authenticate approved commit/operation at writer dispatcher, complete RV-01. No production deployment or dependent-repo unlock before all gates.


## Qualification checkpoint — [Codex], 2026-12-21 (supersedes initial App status)

- Owner generated the App key and saved it securely as a repository Actions secret; agent verified App installation 195662183, scope only `gianpaolobol/forgia-writer-pilot`. App ID 6328037, mandatory metadata read and contents read/write. Owner explicitly confirmed installation and the App-only pilot rule exception. API read verified rule 30126592 active with one Integration bypass actor 6328037; 30126402 active, no bypass. No write permission on production repos.
- [50826857223](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50826857223) passed: pinned official token action (v3.5.0 commit acaece7), verified one-repo scope, actual GitHub App atomic push, idempotency, lost-response read-only reconciliation, ephemeral token revoked after job. Fence advanced 3→5; target `38166e584120e821fc5ab6a9fa635e1f6e1dd9fe`, marker `786f862dd10b766d8b41481a96a494326f8dba46` in the synthetic repo.
- [50827044350](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50827044350) passed after the App-only bypass: ordinary workflow token denied GH013 for valid target, marker, and atomic combined updates. All four refs unchanged since successful App test. No production main touched. Pilot uses standard public runner; no artifact uploads.
- Candidate `server/repoWriteDispatcher.ts`: trusted host supplies the exact port, shared ledger, writer identity, distinct pinned reviewer Ed25519 public key and clock. Domain-separated approval bytes bind version, canonical repo, agent ref, holder/job/fence, operation, expected parent/commit, reviewer/review ID and bounded expiry. Approval is checked at entry, preparation and atomic push. Modified/forged/expired/self approvals fail closed; revocation uses the existing lease lock. If expiry occurs after intent record, no push and conservative uncertainty; reconcile read-only. Fixture keys generated in memory solely for tests. This is a new candidate trust contract, **not** a real reviewer registration or a claim that CI/Linear comments are independent signatures. No agent-facing runtime route or automatic production dispatcher activation.
- Local tests Node 24.24: 26/26 (RL1–9, RW1–6, RR1–7, RD1–4), real Git/SQLite fixtures; CI and hosted signed dispatcher qualification have now passed; see the checkpoint below. Earlier full regression 373 tests was on b43d259; the new exact code was tested separately below.
- Remaining: independent RV-01 review of candidate exact code and approval trust contract; real operator-controlled credential/approval provisioning on a trusted host, protected staging/ledger, and authorized production cutover. The existing durable inference worker remains separate; no claim that it dispatches Git writes. Repository map could not be fetched (404), latest diary directory only README. Do not unlock dependent repos automatically.

## Dispatcher qualification and cumulative PR — [Codex], 2026-12-21

- Tested code `f593209aff0cc3a6c5ad0b49b2c081b4630cbb0a`, Node 24, public synthetic pilot [50827907486](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50827907486): both jobs success. `SYNTHETIC_REVIEW_DENIED_BEFORE_TOKEN_ACCESS` and `SYNTHETIC_SIGNED_REVIEW_APP_WRITE_CONFIRMED`, ephemeral App token revoked; forged and modified approval refused without broker call, exact synthetic signature admitted, retry read-only; fence advanced 5→6, codex target 0e0de528093b7d400e86cb87352e8d45f78dfa25, marker 1d2b8ceea4c33de74701382cffcf1e88764cafcf, main and Claude branch unchanged. Synthetic key only; no actual Claude attestation.
- Full regression on same exact code: npm ci/check/test all success, 370 unit tests (367 pass, 3 skip), 1 Windows and 6 local acceptance tests pass, total 377 reported, 374 pass, zero failures; loopback scripts pass. Artifact listing zero. Forgia focused check [50827799550](https://github.com/gianpaolobol/Forgia/actions/runs/50827799550) and guidelines [50827799314](https://github.com/gianpaolobol/Forgia/actions/runs/50827799314) green before retarget.
- [PR #67](https://github.com/gianpaolobol/Forgia/pull/67) retargeted to main at 72cc042aa334c3ad0e9a9a91c251a20fab0cf06e; draft and mergeable confirmed. Comparison 321 ahead, 0 behind, 201 changed files, ancestry verified for #52/#63/#65/#66; #63/#65/#66 closed unmerged as superseded, historical branches preserved. No main modification. #52 remains as historical F09 draft; its head and conflict resolution are contained in the cumulative candidate. Independent review needs the entire cumulative diff, not just the lock.
- Production remains deliberately disabled. Real RV-01 review, trusted reviewer identity/key provisioning or approved equivalent, trusted host/broker and shared database commissioning, actual operational dispatcher integration and production rule authorization remain open. No automatic unlock of dependent repositories. No claim that passing synthetic approval equals certified independent review.

## Lease and approval expiry at mutation boundary — [Codex] 2026-12-21

Baseline `42a40707abcf805ccff72a54b9e84a48e42095b2` (#67): five new regression tests fail because lease expiry during local/remote Git preparation or approval expiry after dispatcher validation can still permit mutation. Recheck lease under `guardWrite` after prepare and directly before `update-ref`/push. The canonical remote port propagates the callback to immediately before the Git invocation, after the credential broker, and the reviewed dispatcher rechecks the signed approval there. Other trusted ports must propagate that callback. If expiry occurs after the durable intent, leave `uncertain` and reconcile read-only. This does not cancel an already in-flight Git operation or permit replay.

Linux Node 24.24.0, Git bare repositories and SQLite, synthetic keys: RW7, RR8, RR9, RD5, RD6 fail on baseline; all 31 tests in three relevant suites pass on the patch. Command: `node --experimental-strip-types --test tests/repo-ref-writer.test.ts tests/repo-write-lock.test.ts tests/repo-write-dispatcher.test.ts`. Hosted delayed-broker test, full npm test/check and independent RV-01 are pending for this revision. No production authorization or credentials, no change to main, no automatic unlock of dependent repositories. See [baseline patch and evidence](https://github.com/gianpaolobol/Forgia/pull/67#issuecomment-7921270655).

Additional regression RR10 uses the canonical GitHub adapter with a synthetic broker and a local Git shim that denies network commands. It proves that the callback runs after broker acquisition and before Git starts: RED on the original baseline, GREEN on the candidate, all 32 targeted tests pass. No actual hosted credential or provider operation is exercised; hosted delay/revocation qualification remains separate.

## RV-01 B1/B2 correction candidate — [Codex] 2026-12-21

Independent review by Claude on Linear GIA-37 (comment dd176e32-9a18-4f60-9549-25148089c8ea) approves the #68 delta for pilot use, not production. Scope was the four Git writer/lock/dispatcher files and three suites; the remainder of cumulative #67 still needs independent review. Exact baseline #68: a81209a147108849fca2d3f6e8bcf2476783f66f. Prior pilot [50868932924](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50868932924) covered THAT SHA: 380 pass, 3 skip, zero fail; old uncertainty behavior. It does not qualify this new delta.

### B1 — terminal abort only with positive proof of no dispatch
- Durable intent is still written before an attempt. A check failure before entering the push transport, or a failure demonstrably before the canonical adapter calls Git (configuration, broker, lease/signature check), writes an append-only, terminal abort proof in `forgia_remote_abort_v1`. The original v1 intent row remains intact; the read API overlays `aborted`. Operation and fence remain consumed in the ledger. Repeated reads/reconcile never dispatch it, and only a new operation with a newly acquired fence and new valid signed approval may write.
- No raw broker exception, credentials or command output are stored. Abort evidence is timestamped with an enumerated reason. If durable abort recording fails, the intent still blocks. Legacy uncertain/dispatching rows are NOT reclassified simply because refs match the old state. Crashes before a durable abort proof and any failure once Git execution has been entered remain uncertain; read-only reconciliation can confirm the exact pair, but never blindly clear or replay. Noncanonical transports without trusted proof remain uncertain. Operator investigation of genuinely ambiguous/historical intents still required.
- The dispatcher checks the signature before transport entry and passes a callback combining lease and approval to the canonical final pre-execute check. In-flight Git cannot be recalled.

### B2 — one lock file per canonical repository
- Both Git writer factories and reviewed dispatcher bind the lock DB to one canonical repository. Binding persists, rejects other repository identities in acquire/renew/release/revoke/guard, and is immutable. No fence is reset or moved. A previously shared mixed-repository DB is deliberately refused; migration requires an offline operator-controlled, independently reviewed plan preserving fence, jobs and audit. For a single-repo legacy DB, binding is in place, retaining all rows.
- The trusted operator must provision ONE persistent, protected lock DB per repository (same file for ALL authorized processes/branches of that repository; different DB files for different repositories), never accept paths from an agent or create per-job copies. Bind before accepting leases. Use distinct protected ledger storage, shared across all writers of the same repo. No old binaries concurrently with this version; stop all workers and take a coherent offline backup before upgrade. DBs must not be copied/reset as an unblock mechanism.
- The transaction still serializes operations within one repo; a blocked network call cannot hold the other repo's database. For N1 the host must isolate the service account/process namespace: Git's child environment contains temporary authorization header data readable by the same OS identity (e.g. /proc on Linux). No arbitrary agent shells or same-UID untrusted processes on that host. For N2, operator UI/runbook must say revocation waits for the ongoing transaction, prevents subsequent writes, does not cancel an in-flight push. Do not display revocation as effective until committed. These operational provisions are not yet commissioned.

### Evidence and acceptance
Linux Node 24.24.0, Git 2.56.1, real local bare repositories, SQLite, synthetic credentials/keys. RR11/RR12/RL10 failed on exact baseline (3/3 RED); separate child process reproduced SQLite busy on a shared DB after 5293 ms while A held the guard transaction. Candidate: 38/38 targeted PASS, no skips. RR11 proves durable terminal state, append-only evidence and a subsequent new fenced write; RR12 broker denial and attempted-Git ambiguity (network-blocking shim), rejects same-fence replay; RL10 independent renewal in a separate process while A holds the guard, refuses a shared writer DB; RL11 mixed historical DB refused without reset, RR13 historical ambiguous row remains blocked, RD7 canonical signed expiry followed by a new signed/fenced write. Existing RR3/RR6 still prove no replay after successful push and lost response/crash. RD4 now proves the dispatcher pre-port denial is aborted; RD6/RR9 preserve uncertainty for unproven custom transport errors. RR10 verifies after-broker check without network. Repeat:
`node --experimental-strip-types --test tests/repo-ref-writer.test.ts tests/repo-write-lock.test.ts tests/repo-write-dispatcher.test.ts`.

Cumulative complete checkout/full npm regression and hosted App requalification for this new SHA are pending; CI uses existing workflow only. Node 24 required (N3); Claude's baseline unit run used Node 22. No workflow/credential/ruleset/production change or new cost. Registry map and dated diary read attempted; both 404. Request new RV-01 on the exact new SHA, including abort/lock upgrade and remaining unreviewed #67 scope, qualify full CI/pilot on exact code, commission real trust/dispatcher, and obtain owner cutover authorization. GIA-37 remains open; dependent projects not unlocked.
