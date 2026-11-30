# Phase 102 — Investigate down Prometheus scrape targets (plink, tachi, vier, tbona)

**Authority:** hierophant, 2026-10-12. **Repo:** grimoire (ops phase). **Track: Infra.**
**Depends on:** nothing.

## Why

Flagged in a prior session (2026-09-29, phase 97/98 landing window) and never actioned:
4 Prometheus scrape targets — `plink`, `tachi`, `vier`, `tbona` — are showing down in the
fleet dashboard. This has sat open across multiple campfire checkpoints without anyone
picking it up. It's small and bounded enough to just do.

## What lands

A per-target diagnosis and, where the fix is trivial (service not running, firewall rule,
stale config), the fix itself. Where the fix is non-trivial (host offline, hardware issue),
a clear report of what's actually wrong so it can be triaged separately.

1. For each of `plink`, `tachi`, `vier`, `tbona`: check reachability (`ping`/`curl` the
   exporter port per `rig.json`), check whether the expected exporter process/service is
   running on that host, check Prometheus's own scrape config for staleness (wrong
   port/hostname after a host change — note `tbona` has had several role changes this
   quarter per `host_tbona`'s KB history, a stale scrape target entry is plausible).
2. Fix what's trivially fixable (restart a dead exporter, correct a stale config entry).
3. For anything not trivially fixable (box is genuinely offline, hardware issue, etc.),
   report the specific cause per host — don't lump all 4 into one "down" bucket if the
   causes differ.
4. Update the Prometheus/Grafana config and KB (`host_*` entities / the fleet hardware
   entities) if any host's actual status has changed since last recorded.

## Footprint

Prometheus scrape config (wherever it's generated — see `bin/grim-rig.js` /
`grim-prometheus` per CLAUDE.md's architecture table), no application code expected to
change. KB updates to the relevant `host_*` entities if status changed.

## Success checks

- All 4 named targets have an explicit, individually-stated diagnosis (not a blanket
  "network issue").
- Any trivially-fixable targets are actually fixed and confirmed back up in Prometheus
  (not just "should be fixed now" — re-check the scrape status).
- Anything not fixed this phase has a clear enough report that a future phase (or the
  user, for anything requiring physical access) can act on it without re-diagnosing from
  scratch.

## Out of scope

Any hardware repair/replacement for a genuinely-offline host — that's a user call, this
phase just gets to a clear diagnosis.
