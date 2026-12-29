---
name: muse-shim
description: Session-affinity shim for tbona's dual Muse-Glimmer-1.5 instances — two single-card llama-servers (:11411 Vulkan0, :11511 Vulkan1) behind one port (:11311) with prefix-sticky routing. Use when: starting or checking the Muse brain on tbona, a conversation keeps losing its prefix cache, one card looks hot while the other idles, or the user mentions muse-shim / session affinity.
version: 1.0.0
allowed-tools: Bash
---

# THE MONKEY

A small Node monkey that remembers which card each conversation belongs to, so
prefix caches stay warm and neither card eats the whole fleet.

## Setup (tbona)

Script: `bin/muse-shim.mjs` in the grimoire repo (Node, raw `node:http`, no deps;
tests in `test/muse-shim.test.js`). Point the unit's `ExecStart` there: early copies
in `~/tmp/locatesta` logged a route but sent every request to the first card.
Systemd user units (in `~/.config/systemd/user/`):

| unit | port | device |
|---|---|---|
| `llama-muse-v0` | 11411 | Vulkan0 |
| `llama-muse-v1` | 11511 | Vulkan1 |
| `muse-shim` | 11311 | `SHIM_UPSTREAMS=127.0.0.1:11411,127.0.0.1:11511` |

Both backends run Muse-Glimmer-1.5-30B-UD-Q4_K_XL + mmproj Q4_K_M + dflash
Q4_K_M (`--spec-type draft-dflash2 --spec-draft-n-max 5`), `-c 524288 --parallel 2`,
q8_0 KV, `--jinja`, alias `muse`. No custom chat template file (tbona's
`~/tmp/chat_template.jinja` is a Qwen template). Build: `build-vulkan` b13792
(`4ce0974e7`) — no rebuild needed; vision works despite `LLAMA_BUILD_MTMD=OFF`.

Start all three: `systemctl --user start llama-muse-v0 llama-muse-v1 muse-shim`

## How affinity works

- **Key:** SHA-256 (16 hex) of the system prompt's first 4096 chars + the whole
  first user message. The stable head of an agent prompt; history grows below it, so the
  key does not change turn to turn. Hashing the whole prompt would re-key
  every turn.
- **Sticky:** `key -> backend`, 2 h TTL, 8192 cap. A hit reuses the pinned
  card, keeping that conversation's prefix cache warm in that instance.
- **New keys:** least-loaded by (in-flight, then assignment count). The
  assignment tie-break is load-bearing — with sequential requests in-flight
  is always 0 and without it everything piles onto :11411.
- **Hotspot escape:** sticky hit honored unless the backend is down
  (failover, mapping reassigned) or in-flight >= `SHIM_HARD_CAP` (2, equal to
  `--parallel` — beyond that llama-server queues instead of decoding, so
  spill that one turn only). Backends bind `127.0.0.1` only; the shim is the
  only front door, so direct backend hits cannot bypass affinity.
- **Health:** `/health` polled every 5 s. Connection error before first
  response byte retries on the other backend.

## Check

- `curl -s http://127.0.0.1:11311/shim/status` — health, in-flight, assignments, sticky count.
- `journalctl --user -u muse-shim -n 50` — route lines show key + `sticky=`.
- Bench evidence: dual singles ~79.5 t/s aggregate (concurrent) vs
  tensor-split ~31 t/s per stream. KB: "Muse Glimmer 1.5 UD-Q4_K_XL on tbona".

## Rules

- Never `pkill -f 'llama-server'` / `'muse-shim.mjs'` — it matches the
  invoking shell's own command line and kills it. Kill by PID from `ss`.
- Bodies over `SHIM_BODY_CAP` (8 MB) skip keying and go least-loaded.
- Clients see alias `muse`, not `Qwen3.6_35B_A3B`. The old Qwen unit
  (`llama-server.service`) is kept, disabled, for rollback.
- Do not load-test or restart `aid:11311` from here — it is in use.

## Tone

Short status: upstreams, sticky count, last route lines. No narrative.
