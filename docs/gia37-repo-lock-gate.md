# GIA-37 — gate del lock (candidato, non rilascio)

Il lock di PR #63 è una primitiva **locale** condivisa dai processi che usano
lo stesso SQLite. Non coordina automaticamente Claude, Codex e gli strumenti
GitHub su host differenti; non blocca un push che non attraversa `guardWrite`.

## Cosa aggiunge questo ramo
- Canonicalizzazione case-insensitive dell'identità GitHub di repository in
  `acquire`, `renew`, `release`, `revoke`, `status`, `auditTrail` e
  `guardWrite`, per evitare due lease per differenze di maiuscole.
- Test RL9 e workflow focalizzato Node 24, senza artefatti né build native.

## Gate ancora necessari
1. Identificare un percorso **unico e obbligatorio** per le mutazioni GitHub,
   fare enforcement sul sistema di destinazione con fencing token, non
   soltanto aggiungere un trailer facoltativo.
2. Integrare `guardWrite` con il writer reale e verificare processi remoti,
   timeout, perdita lease, retry e crash; la transazione SQLite non deve
   restare indefinitamente aperta durante operazioni di rete.
3. Risolvere PR #52 con `main` preservando AGENTS/CLAUDE/GEMINI e ottenere
   review indipendente. Non usare l'approvazione di questo documento come gate.
4. RL1–RL9 su Node 24 e suite applicativa completa: CI verde verificata.

Non avviare deploy, merge automatico, spese o scritture su Fungo Italia.
