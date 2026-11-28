# [Codex] F13 — gate locale cumulativo CG1–CG7 (29 novembre 2026)

## Scopo e provenienza
Base 2dbc9d7dc312d539a7f3dd33915be48368501db7, main 72cc042aa334c3ad0e9a9a91c251a20fab0cf06e, backup iteration-30 3550c19758e3ab886c9ce30ed8d61467e68350ca. Prima del delta: candidato 335 commit avanti, 0 indietro rispetto a main. PR #52 (eb5f8b1f), #61 Notification Hub (c1b88fc6), #62 Builda (8781ae08) non toccate. Assegnazione #42, commento 7247729794. Nessun push main, nuova PR, job di compilazione o chiamata provider.

## Uso sul checkout effettivo
Su nodo autorizzato e isolato, senza credenziali, con Node 24, Git, npm e dipendenze già installate secondo lockfile, eseguire dalla radice pulita del candidato:

```sh
node scripts/cumulative-local-gate.mjs --candidate SHA_COMPLETO_DEL_CHECKOUT
```

Il gate controlla SHA, pulizia dei file tracciati/non ignorati e blob lockfile, usa HOME e cache npm temporanei, ambiente child allowlist, modalità npm offline e ignore-scripts (solo gli script richiesti), esegue regressione del gate, npm run check e npm test (unit + integration loopback) in sequenza, ricontrolla SHA/lockfile/pulizia e restituisce esiti e SHA-256 dei log locali. Interrompe dopo una fase fallita; nessuna installazione automatica, nessun export/build, nessuna promozione release. Conservare report e log privati, condividere soltanto estratti redatti. Rimuovere directory log dopo conservazione autorizzata. Il flag npm offline non costituisce un firewall; usare un ambiente fidato senza rete esterna per i test sintetici, con porte loopback previste libere. Non è un controllo dell'integrità di node_modules rispetto a ogni pacchetto del lockfile: preparare le dipendenze in ambiente isolato con cache disponibile e processo autorizzato. I log non sono attestazioni indipendenti e non si firmano automaticamente.

## Prove effettive
Linux, Node v22.16.0, npm 10.9.2, Git 2.47.3. `node --test scripts/cumulative-local-gate.test.mjs` due volte consecutive: 7 pass, 0 fail, 0 skip in ciascuna (14 esecuzioni di test, non 14 casi distinti). Repo Git temporanei, subprocess reali e npm reale per CG7. Il test seam del numero di versione Node è una fixture, non un collaudo con Node 24.
- CG1: sequenza tre processi, variabile sintetica non ereditata, hash dei log, flag di non autorizzazione.
- CG2: major errata e SHA errato bloccano prima dei test.
- CG3: checkout sporco bloccato.
- CG4: failure typecheck sintetico interrompe la sequenza, ricontrolla checkout.
- CG5: modifica lockfile dopo test blocca pass.
- CG6: dipendenze mancanti non attivano installazione.
- CG7: npm reale esegue check, unit, integration sintetici con script lifecycle esclusi e checkout intatto.

I due file testati localmente hanno blob Git rispettivamente f1296b78c740620d7d34e1714a81aae40eb93580 e 14b6330b71622ec4b18890731ad0fc3d77bf4ddd, verificati identici dopo caricamento. La CLI reale in questo ambiente con SHA base ha rifiutato l'esecuzione con node24-required, exit 1 e zero fasi. Tentativo git ls-remote: DNS GitHub non disponibile; nessun checkout completo o npm ci. Ollama e llama-server non presenti sul PATH. Nessun test applicativo cumulativo Node24, nessuna inferenza reale, nessuna prova fisica, nessuna review indipendente.

## Gate ancora aperti
B9/MP3–MP5 HTTP/SQLite su checkout reale, typecheck e suite Node24 effettivi, provider locale e cloud gratuito autorizzati, controllo remoto Windows/iPhone fisico, RV-01 stesso revisore piano/esiti. La prova del runner è solo autocontrollo di uno strumento di collaudo e non chiude un requisito funzionale V1. Non cambiare main, PR #52/#61/#62, workflow, lockfile o backup. Dopo i test cumulativi e le correzioni congelare candidato e verificare quota/autorizzazioni prima di una sola build finale.
