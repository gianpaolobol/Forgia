# AC1–AC6 — continuità dello snapshot autorizzazioni, 28 novembre 2026

Base immutabile: 6bdce3ab54c33a19e17b68250c7df662729a4fb7. Main 72cc042aa334c3ad0e9a9a91c251a20fab0cf06e; #52 eb5f8b1f02fdbe50a9a56b11073b34b724a1b74c (base del candidato, 34 commit dietro); backup iteration-30 3550c19758e3ab886c9ce30ed8d61467e68350ca. #61 Notification Hub e #62 Builda separati.

Rischio riprodotto: il processo protetto accettava di nuovo un grant revocato dopo sostituzione della directory attiva con uno snapshot precedente. Verificava directory e marker solo all'avvio. AC2–AC5 fallivano sulla baseline.

Ambiente reale di test: Linux, Node 22.16.0, filesystem locale temporaneo, soli account sintetici. Tre file produttivi ricostruiti dal connettore GitHub e verificati con git hash-object: server/durableLocalAuth.ts 4c4d399999121cf7bf4550c4c293a61522fc1bcc; server/pilot.ts 180e94f482d54e7c3caabd77ff307676045a6bf2; src/core/lanPilot.ts 6e3d41221f05e3620faad07c8ceaba508cf7a6d0. Checkout completo non disponibile (git ls-remote fallisce per DNS). Delta locale: auth c5d7de5cdb955a80ad11fe3479cf75b378f0130d; test cd72cf16ec3e8be9bc6c946996ab239f28ae3a62.

Comando riproducibile dalla root: `node --experimental-strip-types --test tests/auth-snapshot-continuity.test.ts`.

| Caso | Base | Delta |
|---|---|---|
| AC1 rotazione atomica e revoca | PASS | PASS |
| AC2 sostituzione directory con snapshot precedente | FAIL | PASS |
| AC3 sostituzione con symlink | FAIL | PASS |
| AC4 perdita/sostituzione marker | FAIL | PASS |
| AC5 permessi directory non privati | FAIL | PASS |
| AC6 snapshot eccessivo/malformato, restart valido | PASS | PASS |

TAP baseline: 6 test, pass 2, fail 4, skip 0. Delta: 6 test, pass 6, fail 0, skip 0, ripetuto due volte. Controllo identità dev/ino e permessi della directory e del marker prima/dopo lettura; snapshot limitato a 65537 byte, controllo metadata del descrittore e del path, fsync marker nuovo e directory POSIX. Normale rotazione di accounts.json continua a funzionare; modifiche concorrenti possono rifiutare la singola lettura. Nessun segreto, chiamata provider, nuova CI o build.

Limiti: prova mirata del componente produttivo effettivo usato da gateway e worker, NON HTTP completo, NON SQLite in questa prova, NON test di power loss, NON garanzia contro un attore con accesso privilegiato al filesystem, NON protezione anti-rollback persistente dopo riavvio. Backup coerente e riconciliazione offline obbligatori. Windows ACL e identità filesystem da collaudare. Autocontrollo, RV-01 pendente; B9/MP3–MP5, Node24, prove provider e fisiche aperte.
