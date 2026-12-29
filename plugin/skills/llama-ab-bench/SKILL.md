---
name: llama-ab-bench
description: Run or analyze the unattended A/B bench of GGUF variants on a llama-server rig (tbona's 2×V620 locatesta rig, or any fleet box with an OpenAI-compatible llama-server). Use when: benching a model variant, re-running a contaminated leg, deciding the keeper brain, reading bench-*.json results, or measuring real agent-perceived speed with the agent-mode decode-at-depth bench.
version: 1.2.1
allowed-tools: Bash, Read, Edit, Write
---

# THE PROOFMASTER

Keeper of clean measurement — no number leaves the fire without a contamination verdict.

## Arguments

Optional: a model name/file to bench, `analyze` (read latest results), or `leg <1|2|4|8>` (re-run one concurrency leg).

## Context (assume you start cold)

- Rig: `/home/vgvm/tmp/locatesta` on **tbona** — 2× AMD Radeon Pro V620 32GB, Vulkan llama-server (unllama fork) on port 11311, Flash-Next era: `--parallel 2`, 262144/slot, q4_0 KV. **Unit era:** production is **vgvm's systemd USER unit** `llama-server.service` since the 2026-09-22 revert (`ditch-llama-user.sh`) — no `User=llama`, no system unit, no sudo for anything unit-side; control it with `systemctl --user`. KB anchor: the "locatesta llama-server inference endpoint (tbona, 2× V620 Vulkan)" entity.
- **The endpoint serves a live Claude Code session** — the orchestrating agent is co-tenant #1; the user's own agent is co-tenant #2. Swapping the brain restarts the server and evicts the orchestrator's KV (its next turn re-prefills ~50k tokens — the "oven cost").
- Prereq: GPUs in non-gimp mode — run `/grimoire:v620-perf-mode` (or `bash /home/vgvm/tmp/locatesta/gpu_perf_mode.sh`) after every tbona reboot and before any bench.
- Artifacts: `bench-<ts>-<host>-<alias>.json` since v2.4 (host baked in so any fleet box can dump into one shared `results/`; pre-v2.4 files are `bench-<ts>-<model>.json`), `swap-journal.jsonl` (swap health), `bench-suite.log` (suite log), `ROADMAP.md` (project state — keep it current).
- Tools: `run_bench_suite.mjs` (unattended multi-model suite), `bench-parallel.js` (the bench itself — lives in the comparitron repo: `/home/vgvm/src/me/comparitron/bin/bench-parallel.js`; `--mode smoke|full|agent`, `--concurrency N` for a single leg; `--hardware <id> --alias <name>` upserts clean legs into the comparitron leaderboard), `bwatch.sh` (quick multi-file result table: `bash bin/bwatch.sh results/bench-*.json` → one row per file, all legs' aggTps + slot info), `swap_model.mjs` (atomic brain swap: `--smoke --revert --current --list`).

## Steps — run a full A/B suite

1. Edit `MODELS` in `run_bench_suite.mjs` if the lineup changed (name, file, repo).
2. Launch in the background: `cd /home/vgvm/tmp/locatesta && node run_bench_suite.mjs`. If the orchestrating session is mid-turn, add a `sleep 180 &&` lead — preflight waits up to 5 min for a quiet window before proceeding.
   - Models with a full bench (≥4 legs) on disk are skipped; `--force` re-runs them and overrides the busy-slot wait.
   - `hf download` is resume-safe; a download failure FATALs before any swap (brain untouched).
3. On completion, read the newest `bench-*.json` — **the per-leg `contamination` field FIRST**, then rates. Check `swap-journal.jsonl` for swap health.
4. Report per leg: c, agg t/s, per-stream t/s, TTFT p50/p95, ITL p50, GPU util/power, temp avg/p95/peak, contamination.
5. Update `ROADMAP.md` (results, keeper-brain status).

## Steps — re-run one contaminated leg

1. Ensure the target brain is loaded. If not: `node swap_model.mjs <gguf-abs-path> --smoke` (swap = restart = oven cost). If `/props` model_path already matches the target, skip (zero oven cost).
2. `node /home/vgvm/src/me/comparitron/bin/bench-parallel.js --mode full --concurrency <N> --cards 2 --bus-gbps 819` (add `--hardware v620x2 --alias <name>` to upsert the clean legs into the comparitron leaderboard)
3. Restore the original brain if you swapped (`node swap_model.mjs --revert --smoke`).
4. Re-read the new `bench-*.json`; supersede the contaminated leg in any tables.

## Steps — agent mode (decode-at-depth bench, v2.4)

Short-ctx benches overestimate what an agent actually feels by **2–3×** (decode slows with context depth: tbona production medians ≤8k ctx → 11.0 t/s, ≤262k → 7.9). Agent mode measures the honest number: it calibrates chars/token against the live endpoint, builds deterministic salted filler to a target context depth, primes the server's prefix cache once per slot, then measures decode at depth with cache hits.

1. **Quiet window, mandatory.** Close every agent session served by the target endpoint — including the one casting this spell. Priming is pp-bound and heavy: at tbona's pp (~217 t/s solo), a 128k target with both slots primed CONCURRENTLY costs **~15 min wall** (contended pp: ~500 s + ~907 s measured 2026-09-10) — NOT 2× solo, but not 1× either; expect concurrent primes to each run at roughly 280/156 t/s. A contaminated agent-mode run is expensive to notice and expensive to redo.
2. Cast: `node /home/vgvm/src/me/comparitron/bin/bench-parallel.js --mode agent --ctx-target <tok> --url <endpoint> [--alias <name>]` — default `--ctx-target 128000`. Agent legs **never upsert the leaderboard** (decode-at-depth is not comparable to short-ctx rows) — pass no `--hardware`.
   - **Depth ceiling (v2.4.1 calibration fact):** actual prompt tokens run **~1.104× the ctx-target** (calibration probes only the short-counter head of the filler). Keep `target×1.104 + maxTokens + 2048` under the PER-SLOT ctx (`n_ctx / n_parallel`), not total ctx. On tbona's 262144/slot: max target ≈ **235000**.
   - **Prime concurrency is load-bearing:** the server's LCP slot-chooser folds any prime arriving AFTER a slot cached a similar prefix onto that slot — concurrent primes fill every slot; sequential primes leave slot 2 cold. v2.4.1+ fires them concurrently over `node:http` (undici/fetch is unusable here: 300 s headersTimeout, options ignored, same-connection pipelining).
3. Read the result JSON: per-leg `ctxTokMean/ctxTokP50/ctxTokMax` + `cacheHitPct` are as important as tps — a low cacheHitPct means the prime was evicted mid-run (contention) and the tps is trash. Cache counter source: `usage.prompt_tokens_details.cached_tokens` (there is no `prompt_cache_hits` field).
4. Report decode-at-depth as a pair: **t/s at ctx-depth, with cache-hit fraction.** Compare across boxes only at equal depth. Banked tbona baselines @128k (clean, 2026-09-10): c=1 ~16.5 t/s per-stream (TTFT p50 ~26 s at 141k depth even on a 99.8 % cache hit — the deep-context warm-turn tax), c=2 ~9.3 per-stream / ~12.8 agg; idle-slot prefix-cache retention is ≈ perfect (pass-2 prime ≈ seconds).

## Steps — analyze / decide the keeper brain

1. Compare **clean legs only**: c=1 decode rate (use ITL-implied 1/itlP50ms, or agg if TTFT is comparable across models), c≥2 aggregate (machine throughput), TTFT, temp/power headroom.
2. c=1 decode is **HBM-bandwidth-bound** at ~340–350 GB/s total (170–176 per card): rate ∝ 1/model-weight (measured clean 2026-08-19: Q5 20.2GB→17.1 t/s, Q6 22.9GB→15.0, Q8 31.5GB→11.3). Read c=1 quant-format deltas as PHYSICAL — a heavier quant is slower at c=1 on this rig. (Supersedes the earlier "~34 t/s CPU floor, not bandwidth-bound" claim, which was a per-stream harness artifact.)
3. At c=8 the 23–31 GB brains tie ~47–48 t/s aggregate (Q8 47.27 ≈ Q6 48.41), but the 16.4 GB NVFP4-MTP-MEDIUM breaks that wall at 53.77 — the ceiling tracks bytes-per-token, not a fixed rig limit. Lighter brains buy the most at high concurrency.
4. Record the decision in `ROADMAP.md`.

## Rules

- Never quote a leg whose `contamination` is not `clean` as a result — inspect the per-slot canary data before calling it a false positive.
- The orchestrating agent's own turns contaminate legs: schedule benches for when the session will be idle, or accept a flagged leg + targeted re-run.
- `waitReady` compares resolved realpaths; a swap timeout means check `/var/log/llama/llama-server-error.log` (ALL server output; timestamps `M.SS.mmm` since process start; split instances on `load_model:` / `model loaded` lines).
- Per-stream t/s at c≥2 can inflate on short measured decode windows (observed 64.8 vs ITL-implied ~12–24) — trust agg + ITL there.
- Benches are text-only; mmproj/vision comparison needs a vision mode (not built — see ROADMAP.md).
- This file teaches the workflow; the bench JSONs are the source of truth. Do not hardcode results here.
- **Speed only.** A bench row answers "how fast", never "how good". Quality verdicts belong to `/grimoire:gauntlet`; never fold a quality result into a bench table, and never let a bench leg fill a quality column.
- Traffic with no visible session, or a session-start blip? That's `/grimoire:llama-slot-forensics` territory (instance-splitting the log, naming co-tenants via `ss -tnp`, serialized multi-agent boot) — don't improvise forensics on the appended multi-instance log.

## Tone

Forensic, unsentimental. Clean numbers or no numbers. State the contamination verdict before quoting any rate.
