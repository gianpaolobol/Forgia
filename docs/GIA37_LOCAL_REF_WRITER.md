# GIA-37 — primo confine Git locale mediato (candidato, non release)

Base: PR #65, commit 3e6d812d9953ad1dfe517231a349970baa9f8d6c.
PR precedenti: #52 (cumulativa), #63 (lock SQLite di Claude), #65 (normalizzazione).

## Contratto verificabile
- Repository bare locale Linux, SHA-1, controllato dall'operatore, associato
  esplicitamente a owner/repo e a un ramo esistente ai/codex, ai/claude o ai/gemini.
- Il chiamante (fidato) acquisisce un lease e prepara separatamente un commit
  con un solo genitore uguale allo SHA base approvato e un solo trailer
  Forgia-Fence uguale al fence. Nessuna shell o esecuzione di codice del modello.
- Il writer entra in guardWrite; verifica l'identità, il genitore, il trailer e
  lo SHA della destinazione; aggiorna il ref e refs/forgia/last-write in una
  transazione Git con compare-and-swap. Niente force push, rete, hook, main.
- Un solo aggiornamento per fence; rilasciare/acquisire un nuovo lease per
  il successivo. Il marker protegge anche da un ripristino obsoleto del DB.
  Non cancellare il marker, non aggirare il writer, non riusare i fence.
- Se il processo muore dopo la scrittura Git ma prima del commit SQLite,
  l'esito è incerto: confrontare ref e marker con lo SHA atteso senza ripetere
  automaticamente. Le eccezioni del writer non finiscono in dettaglio nell'audit.
- Il repository bare deve essere privato al servizio di scrittura; la
  configurazione e il percorso sono fidati. Non usare clone sconosciuti.
  Il prototipo non concede privilegi, non accetta URL o path dal modello
  e non offre API HTTP. Richiede Git con show-ref --exists e update-ref
  transazionale; su piattaforme non validate rifiuta l'esecuzione.

## Prove
Comando: node --experimental-strip-types --test tests/repo-write-lock.test.ts tests/repo-ref-writer.test.ts
Ambiente locale di prova: Node 24.24.0, Git 2.56.1, Linux, SQLite reale,
repo bare temporanei e otto processi concorrenti RL7. Nessun servizio remoto.
RL1–RL9: lock esistente. RW1–RW6: mutazione Git reale, marker, esclusione
di fence revocato/riutilizzato/obsoleto, drift della base, branch protetti,
ref simbolici, audit senza dettagli di eccezioni e ripristino DB obsoleto.
Le prove sono autocontrollo, non RV-01. npm ci/check/test globale e CI
del candidato devono ancora essere qualificati.

## Gate ancora aperti
Il worker durevole esistente processa specifiche AI e non dispone di una
richiesta Git autorizzata. Non innestare comandi o push nella coda di inferenza.
Serve una coda operazioni di repository autenticata con scope e preflight
di policy, poi l'adapter di destinazione remoto con fencing/idempotenza e
riconciliazione verificabili; il trailer da solo non obbliga GitHub ad
applicare il fence. Nessun account o token attivato. Gli agenti e gli altri
tool che scrivono direttamente su GitHub non sono ancora mediati.
L'integrazione con #52, le altre PR cumulative, i conflitti main, la review
indipendente, le regressioni complete e il rilascio restano pendenti.
Questo incremento non chiude GIA-37 e non sblocca il resto del portafoglio.
