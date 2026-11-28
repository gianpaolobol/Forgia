# F06 — produttività per funzionalità (28 novembre 2026)
Base 621e4b13218a4e175964d0fc973316133db99f18. Assegnazione #38 commento 7247056011. Autocontrollo Codex, nessuna review indipendente.

Comando realmente eseguito: node --test scripts/portfolio-productivity.test.mjs
Linux, Node 22.16.0. TAP 7 pass, 0 fail, 0 skip. Durata 307,68 ms.
Blob Git dei file provati: d47b3aa7006650a53c306979b5cac23bd8e6596d (modulo), cc1adc4a133322b05ce869c119a2ab135203261b (test).
P1 conteggio e nessuna autorizzazione; P2 simulazione/build; P3 SHA e criterio obsoleti; P4 self-review e prova duplicata; P5 ID/repository duplicati; P6 fasi mancanti e metadata sconosciuti; P7 processo CLI e file reali, nessun echo del contenuto invalido.

## Contratto del manifest
JSON schemaVersion: 1, projects: array. Ogni progetto: repository (owner/name), candidateSha (40 hex minuscole), features: array. Ogni feature: id (stabile e univoco nel repository), criterionSha256 (64 hex), implementation, integration, realUse, review. Ogni fase è null oppure un oggetto con kind (rispettivamente code, integrated-test, real-use, independent-review), candidateSha, criterionSha256, evidenceSha256 (64 hex), actor (ID logico minuscolo), result (pass, fail, simulation).
Esempio incompleto: {"schemaVersion":1,"projects":[{"repository":"test/repo","candidateSha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","features":[{"id":"feature-1","criterionSha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","implementation":null,"integration":null,"realUse":null,"review":null}]}]}
Un solo candidato per repository per report; conteggi progressivi non additivi. Mantieni gli ID stabili tra periodi, non sommare snapshot settimanali. ID diversi per la stessa funzionalità non sono rilevabili automaticamente. Le evidenze devono essere controllate fuori dal CLI: hash e attori non attestano autenticità o indipendenza; il report restituisce evidenceVerified=false e releaseAuthorized=false. Nessuna misurazione di progetti reali eseguita. I limiti del manifest presuppongono un file locale fidato; non accettare upload non fidati. Non è verifica di freeze, quota, installazione, store o autorizzazioni.
Non eseguiti npm test completo, TypeScript, Node24, provider reali o prove fisiche. Nessun workflow, build, costo o merge. F14 #61 e Builda #62 restano separati.
