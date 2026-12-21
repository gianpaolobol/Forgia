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
- GIA-37: #68 qualificata sul solo pilota (380 PASS/3 skip); RV-01 Claude approva delta pilota, segnala B1/B2 per produzione. Correzione isolata 38/38 locali, nuova RV-01 e CI/pilota sul nuovo SHA, trust provisioning e cutover pendenti.
- CI mirata, TypeScript e regressione completa verdi sulla precedente revisione codice b43d259; 370 PASS, 3 skip, loopback OK. Prove native e rilascio pendenti.

## Componenti condivisi
- Usa da altri repository: —
- Offre agli altri: Gateway AI gratuito multi-fornitore (`server/providers.ts`, `server/gateway.ts`)

## Linee guida
Segue la versione **1.1.0** (`LINEE_GUIDA.md`).

## Registro aggiornamenti
- 2026-11-26 [Claude] Prima compilazione dai contenuti del repository; le voci "da confermare" vanno verificate.
- 2026-12-21 [Codex] Riconciliato il candidato Forgia con main senza merge su main; test mirati RL1–RL9/RW1–RW6 15/15 su Git locale e SQLite.

- 2026-12-21 [Codex] PR #67: candidato remoto con ledger durevole, 21/21 test locali (RL1–9/RW1–6/RR1–6); primo SHA CI 14/14, linee guida OK, nessun artefatto. Main invariato; GIA-35 criterio CI gratuita soddisfatto per Forgia pubblica. Nessun merge o attivazione.

- 2026-12-21 [Codex] Pilota GitHub 50818354325: push atomico e rifiuto concorrente confermati. Adapter HTTPS candidato, 22/22 locali; App dedicata e protezione obbligatoria ancora da collaudare.

- 2026-12-21 [Codex] Regressione completa sul pilota: 373 test unitari/runner, 370 PASS, 3 skip, zero fail e loopback OK. Primo collaudo HTTPS interrotto prima della scrittura; compatibilità formato token stateless aggiornata, riprova necessaria. Ruleset append-only attivo sul solo pilota.

- 2026-12-21 [Codex] Pilota reale https://github.com/gianpaolobol/forgia-writer-pilot: adapter HTTPS e recovery OK (50819769934), ruleset 30126402 e 30126592 attivi, 3 scritture token ordinario negate (50820203990). App privata registrata (ID 6328037), non installata: chiave privata e installazione limitata al pilota da completare con titolare; nessun bypass. Nessun merge/main produttivo.

- 2026-12-21 [Codex] App pilota installata e limitata; 50826857223 positivo App, token revocato, 50827044350 negativo token ordinario GH013 (3/3). Nuovo gate firma indipendente candidato RD1–4, 26/26 locali. Nessun merge, produzione o rilascio.

- 2026-12-21 [Codex] 50827907486: dispatcher con App qualificato su firma sintetica, npm ci/check/test verdi: 377 test, 374 PASS, 3 skip, zero fail; loopback OK, zero artefatti. #67 cumulativa verso main (321 commit/201 file, draft mergeable), #63/#65/#66 chiuse come superate, rami conservati; main invariato.

- 2026-12-21 [Codex] Correzione P0 separata per scadenza lease/firma durante PREPARE→PUSH: 5 test RED sulla base #67, 31/31 PASS su Git/SQLite locali Node 24.24.0. Nuovo candidato isolato; full CI, replica hosted e RV-01 pendenti; main e App pilota invariati.

- 2026-12-21 [Codex] RR10: adattatore HTTPS canonico con broker sintetico e shim Git che blocca la rete, RED sulla base e GREEN sul fix; 32/32 mirati. Nessun token reale/effetto remoto. CI sul precedente commit verde; nuova CI e RV-01 pendenti.

- 2026-12-21 [Codex] RV-01 B1/B2: abort certo auditato, incertezza realmente ambigua invariata; lock DB dedicato e binding persistente. Tre RED sulla base #68 e SQLITE_BUSY riprodotto (5,293 s); 38/38 PASS Node 24 sul delta. Nessuna produzione, App o costo; dettagli in docs/GIA37_REMOTE_GATE.md.
