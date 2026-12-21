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
