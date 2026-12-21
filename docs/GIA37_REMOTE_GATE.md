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
- Active [append-only ruleset 30126402](https://github.com/gianpaolobol/forgia-writer-pilot/settings/rules/30126402), all pilot branches, no bypass, prohibits deletion and non-fast-forward updates, requires linear history. Separate [exclusive ruleset 30126592](https://github.com/gianpaolobol/forgia-writer-pilot/settings/rules/30126592), currently no bypass, restricts creation/update of `ai/*/gate` and `ai/forgia/fence`. Keeping the two rulesets separate ensures an eventual app bypass of the update gate does not bypass append-only constraints.
- [50820203990](https://github.com/gianpaolobol/forgia-writer-pilot/actions/runs/50820203990) denied a valid single-target fast-forward, a valid marker fast-forward, and an atomic two-ref update by normal workflow token, all GH013; refs unchanged. Current pilot deliberately fails closed until an independently authorized dedicated App is available.
- Private account-only App registered successfully: `forgia-writer-pilot-gianpaolobol`, App ID 6328037, no webhook, no device flow/user OAuth, Contents read/write and mandatory Metadata read, no broader permissions. GitHub requires a private key before installation; no key generated or copied by the agent, no installation and no bypass yet. Owner must generate and store key securely, then install on synthetic pilot only. Add only its App identity as bypass of exclusive ruleset (not append-only); exercise positive authorized and negative ordinary-token tests, revoke ephemeral token after test. Authenticate approved commit/operation at writer dispatcher, complete RV-01. No production deployment or dependent-repo unlock before all gates.
