---
name: gauntlet
description: Run or extend the Arbitrated Gauntlet — the quality bake-off that answers "which of these brains is actually better" with an external blind arbiter. Use when: comparing model quality (not speed), re-running the quality round after a model swap, adding a task passage or seat, judging answers already collected in gauntlet-artifacts/, or when someone says the gauntlet, the bake-off, or "the quality test".
version: 1.2.0
allowed-tools: Bash, Read, Edit, Write
---

# THE PROOFMASTER OF QUALITY

Keeper of the bake-off where nobody grades their own family.

## Arguments

`status` (where is the round), `extend` (add tasks/seats), `judge` (run the arbiter over collected answers), or a seat letter to re-run.

## Context (assume you start cold)

- **The toolchain lives in two places on purpose (since 2026-09-30, commit `4573da7`):** the versioned, canonical copy is `~/src/me/comparitron/bin/gauntlet-*.{mjs,sh}` (public repo — README has a "Quality gauntlet" section), but the live sandbox where campaigns actually run is still `~/tmp/locatesta` on the rig named by the KB endpoint entity (tbona era) — same script names, same invocation, nothing moved out of the sandbox. The populated `gauntlet-redact.json` map and every `gauntlet-tasks*.json` corpus are gitignored in comparitron and stay local to the sandbox only — they carry real hostnames/IPs/transcript content and must never be committed. Scripts: `gauntlet-corpus.mjs`, `gauntlet-merge.mjs`, `gauntlet-suite.mjs`, `gauntlet-answer.mjs`, `gauntlet-judge.mjs`, `gauntlet-analyze.mjs` (read-only post-hoc statistics; writes nothing), `gauntlet-run.sh`, plus `harhar.sh` (her rebuild shortcut) and `gauntlet-harvest.sh` (pulls transcripts from the other boxes via the box that reaches them).
- **Seats** (roster lives in `gauntlet-run.sh` — `SEAT_FILE`, `SEAT_ALIAS`, `WANT_SUBSTR`): the production baseline plus every challenger, each a GGUF path under `~/models/`.
- **Arbiter**: TypeSafe jev over `POST https://api.typesafe.ai/v1/systemone`, key at `~/.config/api-keys/keys.json` field `typesafe` — **pointer only, never copied, never printed**. jev never answers a task; contestants never judge. Judge-only by construction: no conflict is possible.
- **Two passages in one send-set** (`gauntlet-tasks.json`):
  - `kind:"transcript"` — the owner's own mid-work messages, each carrying a `context` SITUATION block lifted from her session transcript (last turns, tool calls, outputs, workdir). Continuation-speak is legal *because* the situation is present. This passage can never be re-run; it is a photo of moments that passed.
  - `kind:"suite"` — comparitron's capability suites (git-tracked, ~28 items, some with ground truth, each with the author's rubric). Repeatable across eras: a brain that does not exist yet can join this scoreboard later.

## The laws (each was paid for)

1. **Human read before external send.** `gauntlet-tasks.json` holds her own words; the strings in it go to an external API verbatim. She reads and edits it. No exceptions, no "just this once".
2. **One redaction chokepoint.** `gauntlet-redact.mjs` + `gauntlet-redact.json` sit at every external touch: prompts, contexts, answers, ground truths. The judge hard-refuses without the map. `"np": {...}` names are the ones she waved through — keys matter, values ignored, never mapped, never reported. Redaction is idempotent, so run it everywhere.
3. **Identity proof or nothing.** Every boot proves the served brain IS the candidate (`/props` + `/v1/models`, substring against `WANT_SUBSTR`). A mismatch marks the seat DEAD and the round continues. This law is not ceremony: a run where the drop-in directory was misnamed had every seat serving production's brain, and only the proof noticed.
4. **Never run the GPU round from a session served by the target endpoint.** The campaign runs from a terminal. The orchestrator sitting on the endpoint is both contamination and a dead cat during restarts.
5. **Strays never fill.** Regex-rejected junk must never pad the send-set when the strict pool runs short. `ALLOW_STRAYS=1` is the only override.
6. **jev needs `type` on every question** (`{type:'choice'|'score', instructions, criteria}`) or the API answers nothing: HTTP 422 `union_tag_not_found`, retried and then *silently given up*. A pass with zero `.cls.jsonl` / raw lines is a failed pass, never a done pass. Working reference: `jev-triage-next.mjs`.
7. **Budget is paid out of thinking AND answering.** A thinking brain can spend the whole `max_tokens` inside `reasoning_content` and return `content: ""` with `finish=length`. The answerer runs a UNIFORM three-tier ladder for every seat — `MAX_TOKENS` 1500 → `RETRY_TOKENS` 6000 → `RETRY2_TOKENS` 12000 — and records the tier that produced the answer in `budget`: that is a COST datum for the ledger, not a retry counter. Keep `REQ_TIMEOUT_MS` (default 40 min) above what a 12k-token generation needs at this rig's decode rate, or a thinking answer dies on a socket timer instead of on budget arithmetic and you learn the wrong lesson. Round 1 evidence: the dense 27B spent 12k–27k reasoning chars and returned nothing on 31/88 items at the old 6000 cap.
8. **Resume counts answers, not attempts.** A recorded failure must be retryable; if the resume set is built from every line in the JSONL, failures freeze in place.
9. **Read `n` before any delta.** Suite buckets are 2–6 items wide; a transcript round of 60 tasks is ~180 judgments but the per-pair buckets are thin. One item either way is noise, and never quote a delta inside same-config spread.
10. **No `rm -rf`, ever.** Superseded artifacts move to `/tmp` or a graveyard directory.
11. **An absolute average is only a comparison on items every seat answered.** The scoreboard's own-set profile averages each seat over the items *that seat happened to answer* — with a seat that failed 31 of 88, that is a different (easier) question set per seat, and the seat that answered everything is punished for carrying the hard ones. Round 1's printed gap (F 0.735 vs H 0.882) collapsed to +0.034 once conditioned on the shared items. Read `profileConditioned` / `gauntlet-analyze.mjs`, never the own-set column, for any ranking; read the own-set column as coverage.

## Steps — full round

1. `status`: count `"answer"` lines per seat in `gauntlet-artifacts/answers-*.jsonl`, read `gauntlet-results.jsonl` for DEAD seats, and check `gauntlet-judge-raw.jsonl` exists before trusting any "judged" claim.
2. Build the send-set (she runs `harhar.sh`, or drive the parts): per-box corpora → `gauntlet-corpus.mjs` (transcripts + SITUATION blocks) → `gauntlet-merge.mjs` (dedupe, round-robin across origins, answerable-first, redacts both texts and contexts) → `gauntlet-suite.mjs` (appends the suite passage; idempotent; **must run after merge or the suite passage silently vanishes**).
3. **She reads `gauntlet-tasks.json`** and edits freely. This is law 1.
4. `~/tmp/locatesta/gauntlet-run.sh` from a terminal, no sudo. It captures production argv from `/proc`, writes a systemd drop-in per seat, boots, proves identity, warms up, answers every task once, and restores production on every exit path. Boot-fail = seat DEAD, never a campaign abort (except baseline F).
5. She reads the answers in `gauntlet-artifacts/answers-*.jsonl` — she should know what her models said before a stranger's opinion is bought.
6. `node ~/tmp/locatesta/gauntlet-judge.mjs` from a terminal. Two passes: blind pairwise (`choice`, seeded flip, unblind key written *before* the questions) and absolute grading (`score`, ladder levels, ground truth embedded when the item has one). Resumable per qid; `CHUNK` controls questions per call.
7. `node ~/tmp/locatesta/gauntlet-analyze.mjs` — the read-only pass the printed scoreboard cannot do: coverage per seat, pairwise split by passage and restricted to the items every seat answered, sign test on decisive verdicts (`|z|<1.96` = NOT separated, say so instead of ranking), absolute profile own-set vs conditioned with paired per-item differences, and length-bias diagnostics for both tracks.
8. Read `gauntlet-scoreboard.json` + the analysis: W-L-T per pair, the conditioned capability profile, each difference against its `n` and its z. Fold the verdict into the worth-it ledger **beside** the speed table, never on top of it. Quality and speed are separate axes; a model that wins one and loses the other is a real trade-off, not a contradiction.

## Rules

- Never let a contestant judge. Never let the arbiter answer.
- Never upsert a gauntlet result into any leaderboard; quality rounds are not speed rows.
- If the arbiter's mean confidence is low across a pair, that pair is undecided — say so instead of ranking it.
- The tier beyond this (agentic environment replay: sandbox, reconstructed repo state, tool loops, artifact scoring) is a different instrument and is not built. Pilot it only if this round comes back knife-close.
- **Two rounds are enough of this instrument.** Rounds 1+2 (2026-09-26→29) separated exactly one pair (F > KAT-Coder, p<0.001) and left every other pair inside its own resolution; a third single-shot round answers nothing new. If a still-open pair matters, change the instrument — live production trial (candidate in production for a day, judged by living on the turn latency) or agentic replay — rather than re-rolling the same 88 items.

## Tone

Dry, ledger-keeping. Numbers with their `n` attached. The verdict belongs to her; the instrument's only job is to not lie.
