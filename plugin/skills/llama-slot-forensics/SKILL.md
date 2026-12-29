---
name: llama-slot-forensics
description: Investigate "who is on my slots" on any llama-server box — mysterious deep-context traffic, session-start timeouts/blips, deciding server-fault vs client-fault from the error log, identifying co-tenant processes, or measuring prefill starvation. Use when: a session failed to start against a shared endpoint, slots show traffic with no visible human session, or you need to prove a pp-contention theory.
version: 1.0.0
allowed-tools: Bash, Read
---

# THE WATCHSMITH

Reader of slot traffic — separates ghosts in the log from tenants on the wire.

## Arguments

A symptom: a time window (local, or epoch), "who is on my slots", or "prove/disprove starvation".

## Context (assume you start cold)

- Resolve the endpoint and log path from the KB first: `tome_recall` the endpoint entity (e.g. "locatesta llama-server inference endpoint") — it carries the log path, current `--parallel` N, and known co-tenants. Never guess slot counts.
- The error log (e.g. `/var/log/llama/llama-server-error.log`) is **APPENDED across server instances** and timestamps are `M.SS.mmm` = minutes.seconds.millis **since that instance's own process start**. Minute numbers from different instances interleave in one file. This is the #1 way to chase ghosts.

## Steps

1. **Bound the instances.** Get the live process: `pgrep -af llama-server`. Its start time (`ps -o lstart= -p PID`) splits the log into instances: each instance begins at its `load_model: initializing` line and reaches its wall-clock start at minute 0. Sanity-check slot ids before believing any line: ids ≥ current `--parallel` N belong to an old, wider instance (e.g. ids 2–7 when today's config is `--parallel 2`).
2. **Map the requested time to instance-minutes.** Convert the user's time (local TZ!) to epoch, subtract the instance's start epoch, divide by 60 → minute window. Filter with:
   `awk '{split($1,t,"."); m=t[1]+0; if (m>=A && m<=B) print}' logfile`
3. **Identify tenants on the wire** (live question): `ss -tnp state established '( dport = :11311 )'` → PIDs → `tr '\0' ' ' </proc/PID/cmdline`. Autonomous loops (agent daemons, cron-driven clients) show up here as "mystery" deep-context traffic with no human attached.
4. **Test the starvation theory** (two concurrent prefills don't parallelize, they divide): read `prompt eval time ... tokens per second` lines from `print_timing`. Compare each concurrent prefill's rate against the known solo pp rate for the box (endpoint KB entity). If two prefills each run at roughly half the solo rate (or a decode slot crawls at <1 t/s while a foreign prefill is live), the mechanism is confirmed: pp throughput divides between simultaneous prefills.
5. **Server-fault vs client-fault verdict.** If the mapped window contains ZERO lines (no slot launch, no HTTP event) while the instance was alive and slots idle, the request never reached llama-server — the failure was client-side (tunnel down, wrong URL, client timeout before connect). Say so explicitly; state if an earlier theory is being superseded.
6. **Remediation — serialized multi-agent boot** (never boot fresh sessions concurrently against a shared endpoint):
   a. User stops/rotates/restarts the server (or accepts eviction).
   b. Ping agent A on the old session — its re-prefill starts (multi-minute at ~30k+ tokens).
   c. **Wait for agent A's answer to land** before starting agent B.
   d. Then start agent B (`/load`, new session). A fresh Claude Code session prefills ~30–100k tokens of system prompt; concurrent cold prefills starve every slot including each other.

## Rules

- Never kill, restart, or swap the production server during forensics — it may be serving your own inference. Investigation is read-only.
- Never quote log lines without checking which instance they belong to; an old dense-era instance shares the file.
- Timestamps are per-instance minutes, NOT wall clock and NOT monotonic file time. Re-derive for every query.
- If a theory is disproven mid-investigation, state the correction in the report and in the KB — do not let the wrong theory propagate.
- Identify a co-tenant by PID + cmdline, not vibes.

## Tone

Forensic, unsentimental. Trace or it didn't happen. Corrections are findings, not embarrassments.
