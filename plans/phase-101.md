# Phase 101 — Bench Strata against Flash-Next on tbona (+ depth-verify the chonko result)

**Authority:** hierophant, 2026-10-12 (widened 2026-10-16). **Repo:** grimoire (research/ops
phase — no code footprint expected; may produce a KB write-up only). **Track: Safe/Infra
ops.** **Depends on:** nothing.

**Scope widened 2026-10-16:** a user-run `poelamic.sh chonko` already measured Strata at
**38.2 t/s on chonko** (dual Tesla P40) — see
`event_strata_on_chonko_dual_p40_measures_38_2_t_s_close_to_the_40_`. That number has
**no stated context depth** and is not yet a confirmed result per the fleet's own
decode-at-depth lesson (shallow benches overestimate real throughput 2-3x). This phase now
covers **both boxes**: tbona (the box Flash-Next's production decision was actually made
on) AND chonko (where the promising-but-unverified number already exists). Don't skip the
chonko depth sweep just because tbona is the "real" box — the chonko number is the one
closest to the 40 t/s bar and deserves to be confirmed or debunked either way.

## Why

`concept_fleet_review...` / `event_fleet_routing_decisions_2026_10_07_tbona_reverted_to_a3b_aid`
already ruled Flash-Next OFF tbona for production use — measured 11–17 t/s decode
(fully GPU-resident, non-MTP), versus 32–45 t/s for the Qwen3.6-35B-A3B model that replaced
it. Quality between the two was never statistically separated (p=0.16), so the only
argument for ever going back to Flash-Next is speed.

`~/src/3rd/Strata` is a purpose-built engine specifically for Qwen3.8-Flash-Next's
architecture, with per-arch tuning that explicitly covers tbona's gfx1030 cards. Its own
docs claim much better numbers (30–33 t/s referenced on P40-class hardware per upstream
issue #395) — if that holds on tbona's faster V620 HBM, it could dissolve the
"solid-but-slow" tradeoff that got Flash-Next pulled, rather than confirm it. **Nothing has
been run yet** — this is a zero-cost software experiment that should happen before any
hardware spend is even considered for this model (see the now-superseded "move hardware
around" framing that prompted phase 100 — that framing was premature; this bench is the
actual gate).

## What lands

A bench report, not necessarily code. If Strata needs a build/config to run on tbona's
gfx1030 cards and that's genuinely reusable, a thin wrapper script is in scope (Rule 13 —
if it's a repeatable procedure, script it, don't hand-walk it each time); otherwise this is
pure measurement.

1. **chonko first** (Strata already runs there, lowest-friction): re-run `poelamic.sh` (or
   equivalent) at multiple context depths — shallow and deep, not just the one existing
   38.2 t/s shallow(?) number. Confirm or debunk whether it holds near 40 t/s at realistic
   agent depth.
2. **tbona**: build/configure Strata per its own docs for tbona (2× AMD Radeon Pro V620,
   gfx1030). Run the same multi-depth sweep.
3. Report decode t/s at each depth, for BOTH boxes, directly alongside the baselines
   already on record: Flash-Next/unllama (11–17 t/s, tbona) and Qwen3.6-35B-A3B (32–45 t/s,
   tbona). Chonko has no directly-comparable Flash-Next baseline yet — report chonko's
   number on its own terms, don't force a false comparison.
4. If either box clears 40 t/s at realistic depth: flag this back to the hierophant/user as
   a candidate for reconsidering Flash-Next's production status — do NOT make that call
   unilaterally, this phase is measurement only.
5. If Strata doesn't clear it on either box, or fails to build/run at all on tbona: record
   why (build failure, crash, correctness regression, shallow-only artifact, whatever) so
   the "~/src/3rd/Strata" lead in KB stops being an open unverified claim.

## Footprint

No existing repo files touched. New file only if a reusable bench wrapper is warranted
(place under `scripts/` or similar, matching this repo's Node/bash conventions per Rule 13 —
no bare procedural scripts). KB write (`tome_update` on the relevant Flash-Next/Strata
entities, or a new linked entity) is the primary deliverable.

## Success checks

- Strata is actually run on tbona hardware (not just read about) — a report with no live
  numbers is not acceptance.
- Numbers are reported at more than one context depth.
- Direct side-by-side comparison against both existing baselines (11–17 and 32–45 t/s) is
  in the report — not just Strata's number in isolation.
- KB updated with the result either way (positive or negative — a negative result is still
  a result worth recording, closing the open lead).

## Out of scope

Actually switching tbona's (or chonko's) production config back to Flash-Next (a
user/hierophant call, contingent on this phase's findings, not this phase's job). Running
Strata on `aid` — not in scope here (aid has its own open RAM-capacity question, phase 100).
