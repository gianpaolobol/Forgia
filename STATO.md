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
- GIA-37: lock e writer Git locale candidati; integrazione autorizzata del writer remoto e RV-01 ancora da completare.
- CI e validazione del candidato cumulativo, prove native e rilascio ancora pendenti.

## Componenti condivisi
- Usa da altri repository: —
- Offre agli altri: Gateway AI gratuito multi-fornitore (`server/providers.ts`, `server/gateway.ts`)

## Linee guida
Segue la versione **1.1.0** (`LINEE_GUIDA.md`).

## Registro aggiornamenti
- 2026-11-26 [Claude] Prima compilazione dai contenuti del repository; le voci "da confermare" vanno verificate.
- 2026-12-21 [Codex] Riconciliato il candidato Forgia con main senza merge su main; test mirati RL1–RL9/RW1–RW6 15/15 su Git locale e SQLite.
