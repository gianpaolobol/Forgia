# Stato — Forgia

> Formato fisso: `gianpaolobol/registro-delle-idee` → `PROTOCOLLO_AI.md`, sezione 4. Massimo una pagina: i dettagli restano in `AGENTS.md`, Issue #7 (registro RV-01).

## Cos'è
Creatore di app di Gian: client Expo per iOS, Android e web e gateway di sviluppo Node separato.

## Fase
in sviluppo

## Dove è pubblicata
non pubblicata

## Prossimi passi
1. Proseguire secondo il piano di Codex; ogni nuova versione passa dalla revisione RV-01 di Claude (Issue #7)

## Blocchi
- GIA-37: lock, writer locale e candidato remoto atomico su fixture bare; trasporto GitHub, enforcement credenziali/ruleset, dispatch reale e RV-01 da qualificare.
- CI mirata e TypeScript verdi su #67 (primo SHA); regressione completa, prova hosted, native e rilascio ancora pendenti.

## Componenti condivisi
- Usa da altri repository: —
- Offre agli altri: Gateway AI gratuito multi-fornitore (`server/providers.ts`, `server/gateway.ts`)

## Linee guida
Segue la versione **1.1.0** (`LINEE_GUIDA.md`).

## Registro aggiornamenti
- 2026-11-26 [Claude] Prima compilazione dai contenuti del repository; le voci "da confermare" vanno verificate.
- 2026-12-21 [Codex] Riconciliato il candidato Forgia con main senza merge su main; test mirati RL1–RL9/RW1–RW6 15/15 su Git locale e SQLite.

- 2026-12-21 [Codex] PR #67: candidato remoto con ledger durevole, 21/21 test locali (RL1–9/RW1–6/RR1–6); primo SHA CI 14/14, linee guida OK, nessun artefatto. Main invariato; GIA-35 criterio CI gratuita soddisfatto per Forgia pubblica. Nessun merge o attivazione.
