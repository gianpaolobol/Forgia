# Stato — Forgia

> Formato fisso: `gianpaolobol/registro-delle-idee` → `PROTOCOLLO_AI.md`, sezione 4. Massimo una pagina: i dettagli restano in `AGENTS.md`, Issue #7 (registro RV-01).

## Cos'è
Creatore di app di Gian: client Expo per iOS, Android e web e gateway di sviluppo Node separato.

## Fase
in sviluppo

## Dove è pubblicata
non pubblicata

## Prossimi passi
1. Eseguire npm ci, check e test completi su Node 24; ripetere DF1–DF7 (già 7/7 su Node22) e collaudare MP3–MP5 e B9 HTTP sul candidato cumulativo.
2. Collaudare provider AI locale e cloud gratuito, recupero, controllo remoto e installazioni fisiche.
3. Chiudere RV-01 (Issue #7), congelare SHA/lockfile/backup/evidenze, verificare quota e autorizzazione, quindi una sola CI/build finale per piattaforma e candidato prima di ogni merge; riutilizzare gli artefatti.
4. Notification Hub #61 separato: consegna reale opt-in e integrazione solo dopo review e CI.

## Blocchi
- [Codex] Ambiente Node 24 e checkout completo non disponibili; dispositivi e provider reali non verificati. Quota storage CI sconosciuta. Review indipendente pendente.

## Componenti condivisi
- Usa da altri repository: —
- Offre agli altri: Gateway AI gratuito multi-fornitore (`server/providers.ts`, `server/gateway.ts`)

## Linee guida
Segue la versione **1.2.0** (`LINEE_GUIDA.md`).

## Registro aggiornamenti
- 2026-11-26 [Claude] Prima compilazione dai contenuti del repository; le voci "da confermare" vanno verificate.
- 2026-11-28 [Codex] Riconciliazione isolata di #44 con checkpoint cumulativo F05; #52 congelata con CI storica verde, nessun rilascio.

- 2026-11-28 [Codex] Delta F05/R03: guard cache post-risposta, caratterizzazione V8 4/4 con dipendenze sintetiche; suite integrata ancora aperta.

- 2026-11-28 [Codex] DF1–DF7 eseguiti due volte, 7/7 su Node22 e SQLite reali; provider sintetici. Evidenza docs/evidence/2026-11-28-df-integrated.md. Node24/HTTP/CI/review ancora aperti.

- 2026-11-28 [Codex] B1–B8 8/8 su SQLite reale e Node22: marker di cutover quota/cache impedisce downgrade/reinizializzazione dopo perdita isolata del DB. B9 HTTP predisposto, non eseguito.

- 2026-11-28 [Codex] QI1–QI3 e Q1–Q7: 12/12 su Node22/SQLite; date quota corrotte e clock negativo respinti senza reset. Gate V1 invariati.

- 2026-11-28 [Codex] MA1–MA4 + M1–M5b 10/10 Node22/SQLite: contratto unico registro–adapter, ID malformati respinti; nessuna CI nuova. Linee guida v1.2.0 preparate nel registro, non propagate su main; applicare subito direttiva titolare build finali.

- 2026-11-28 [Codex] F09 recupero persistente agente/control: 1/1 PASS ripetuto 3 volte, Node22, 2 DB disco e HTTP sintetico. Gate fisici e provider aperti, nessuna CI.

- 2026-11-28 [Codex] Runner reale alternativo Ollama: preflight LR1–LR6 6/6 Node22, trasporti sintetici incluso HTTP locale; LA6–LA7 predisposti, non eseguiti. Provider reale e gate V1 ancora aperti.

- 2026-11-28 [Codex] ORC1–ORC4 4/4 dopo correzione catalogo–registro, baseline 1/4; Node22 fixture sintetiche, gate live invariati.

- 2026-11-28 [Codex] JC1–JC6: 6/6 due volte su Node22/SQLite reale; marker jobs-required impedisce reimport da snapshot queued dopo perdita isolata del DB. Gate HTTP/Node24/provider/dispositivi/RV-01 aperti.

- 2026-11-28 [Codex] AC1–AC6 6/6 due volte (base 2/6): continuità directory/marker auth live, lettura snapshot limitata, revoca. Linux Node22, prova componente; nessun nuovo gate V1 chiuso.

- 2026-11-28 [Codex] CLI produttività P1–P7 7/7 Node22; snapshot linee guida v1.2.0 sul candidato, non main; nessun nuovo gate V1 chiuso.


## 2026-11-29 — [Codex] F13, gate cumulativo locale CG1–CG7
Candidato derivato da 2dbc9d7d: `node scripts/cumulative-local-gate.mjs --candidate SHA_COMPLETO` su checkout pulito, dipendenze già installate e Node24; verifica SHA/lockfile, ambiente child ridotto, npm offline/ignore-scripts, regressione del gate, typecheck e suite unit/integration, log hash e controllo finale. Nessun install/build automatico o release. CG1–CG7 7/7 PASS due volte Linux Node22.16/npm10.9.2, fixture Git/processi reali e npm reale con script sintetici; CLI reale rifiuta Node22 prima delle fasi. DNS GitHub e runtime AI mancanti nell'ambiente: suite applicativa cumulativa non eseguita. [Evidenza](docs/evidence/2026-11-29-local-cumulative-gate.md). B9/MP3–MP5, provider reali, nodo fisico, RV-01 e build finale restano aperti; #52/#61/#62 separate, nessuna nuova CI/build/spesa. Questo è uno strumento di collaudo, non funzionalità V1 accettata.


## 2026-11-29 — [Codex] F04/F05: risposta AI bounded JSON
Helper condiviso per limiti byte, UTF-8/JSON e cancellazione stream; integrazione nei due adapter di lettura (inferenza e catalogo/key OpenRouter). BJ1–BJ6 due volte 6/6 PASS Node22, incluso HTTP loopback sintetico; integrazione completa Node24 e gate reali ancora aperti. [Evidenze](docs/evidence/2026-11-29-bounded-ai-response.md). Nessuna CI/build/spesa. Nessuna funzionalità V1 formalmente accettata.


## 2026-11-29 — [Codex] F04/F05: contratto risposta adapter
PR1–PR9: 5/9 prima, 9/9 dopo (due esecuzioni) su Linux Node22.16 con trasporto sintetico dei cinque adapter; respinge envelope null/non oggetto, errori HTTP 200 e terminazioni esplicite non stop, verifica limiti e cancellazioni. Evidenza locale con riserva integrità helper, non RV-01 né suite cumulativa Node24. Nessun gate V1 chiuso. Vedi docs/evidence/2026-11-29-provider-response-contract.md. Nessuna CI/build/spesa.
