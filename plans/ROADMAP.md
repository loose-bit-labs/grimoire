# Cross-phase roadmap

**Authority:** hierophant, 2026-07-08; extended 2026-07-17, 2026-07-19, 2026-07-22, 2026-07-26 (Track I Autopact), 2026-07-29 (Track G-v2, phase 32 tavern go-live, containerization ruling), 2026-08-04 (Tracks K, H, I, O), 2026-08-05 (phase 58
commit guard + acceptance-bar hardening, phase 59 heterogeneous inventory).
Binding for all phases. Last updated 2026-12-31 (2026-12-31 off-phase: **`grim backup` added** — nightly checked copies of the NPC databases to a second disk and another box, failures reach the watchdog; **librarian** retries a push that failed on an earlier night; `backup` and `nvidia-reload` skills. 2026-12-28 off-phase: **`grim watchdog` added** — every 5 min on the KB host, Discord DM on failed or crash-looping user services, error bursts and oversized logs; **outbox/timers CLI fixed** — both rejected every subcommand through `grim`, and the scan timer that raced swandive for messages is gone. 2026-12-28 off-phase: **chonko DNS recurred**, fixed at the link — aid:5335 is a home.lan-only stub that REFUSES external names, so a static-IP box needs the router as LINK DNS (`nmcli con mod eno1 ipv4.dns 192.168.0.1`), not a second global server; verified. The 2026-10-12 "resolved assumed DoT" diagnosis is disputed (KB). **Swandive delivery stalled since 2026-11-30** (fLimfLaMs) — a >100-char Discuss `custom_id` poisons `_pollDeliveries` (no per-entry try/catch), 86 researched dives undelivered; **FIXED same day** (fLimfLaMs `eb4a9b5` + `2e9feef`): Discuss customId → entry id, per-entry try/catch, 3-day stale one-line "Late signal" ack; restarted, all 82 real dives delivered, 0 errors. Grimoire `9ed3ebc`: bare `grim research` now prints a queue status view (pending always shown). KB: `event_swandive_delivery_stalled_since_2026_11_30_poison_customid_b`. 2026-12-15: **roadmap unified** — misplaced qwen-code track moved out of the acceptance bar and renumbered Track R (Track Q is the Guild Hall); lost 2026-11-16/17 client-setup entries restored. 2026-12-12: **The Commons messaging** off-phase (`d7f282c` + sweep fix `8b3534e`) — cross-box notices, open questions, claims, peek/delivered, crews, dreams, wired into `/load` + a prompt hook (extends Track The Commons, phases 79–81); qwen fixes in Track R. 2026-12-09: qwen-code npm install + `grim-qwen` rename + latest-LTS node pin (Track R). 2026-11-22: **fleet telemetry restored on meinherz** — rig hub `aid:18081` was unreachable from this box (firewall; user-fixed 2026-11-22). (Recovered from an uncommitted edit on meinherz.) 2026-11-17: **setup-client.sh macOS hardening** (Track R). 2026-11-16: **client setup + KB hygiene** — `deploy/99-lbl.conf` + `_configure_dns()`; skills `bg-remover`, `swap-resize`, `tts-timeline-doctor`; `bin/grim-scrub.js` (empty-entity + orphan pruning).) 2026-11-29 (**phases 103+104+105+106 ACCEPTED** — all 5 always-on agents FRs shipped: FR-2 batching (22 tests), FR-3 timers (22), FR-1 outbox (24), FR-5 feedback (11), FR-4 dreaming curation pass (deterministic, no tests needed — pure scan); FR-2 was phase 100. Earlier: **qwen classifier bridge + content proxy** — jev-classifier-bridge deployed on aid:12321; qwen-code wired at a classifier fallback with in-process strip-image proxy; session expiry disabled for Claude + qwen; setup-client.sh worktree hardening with stash-unwind). — removed the redundant `diveInFlight` "one at a time" gate from `SwandiveDiscordBot._diveAsync`; swandive now submits URLs to the durable research queue (`grim research queue submit`) and acks immediately — identical URLs deduped by the queue, different URLs queue independently per channel; deploy hooks `deploy/grim-research-drain.{service,timer}` install a systemd timer that drains the queue every 5 min; poller delivers embeds to Discord; all 5 stale queue entries drained; KB feature request `concept_feature_request_decouple_the_researcher_from_swandive` promoted to `status/implemented`; 19 queue tests green. **qwen-code sovereign CLI** — `bin/qwen` wrapper points qwen-code at a local OpenAI-compatible model, connects grimoire MCP tools; `deploy/setup-client.sh` `_configure_qwen_code()` clones/pulls/builds qwen-code at ~/src/3rd/qwen-code, symlinks wrapper + skills; self-maintaining Node pin via dynamic LTS discovery + `_patch_qwen_code()` auto-applies 4 build patches before build + node-version marker triggers rebuild on version drift). 2026-10-12 (off-phase fix: **chonko DNS** — static-IP box missed the DHCP-pushed router DNS (192.168.0.1); port 5335 on aid is plain DNS but systemd-resolved assumed DoT (non-standard port → TLS fail). [2026-12-28: DoT claim disputed — real cause is aid:5335 refusing non-home.lan names; fix is link-level router DNS.] Fix: primary DNS=192.168.0.1, secondary 192.168.0.202:5335 in plain mode. Reinforces phase-78 urgency. Recovered from an uncommitted edit on chonko.) 2026-10-06 (**phase 99 accepted** — grim-mm collision scan false-positive fix: phase 97's guard fired live on 2026-10-01 and false-positived on `.role-test-session` manual-test debris — real session ids are env-derived UUIDs, debris never is, so the `stampRole` scan now skips non-UUID-shaped holder ids (lenient 8-4-4-4-12 hex, case-insensitive); warn-only threshold/warning/`contested` bit-identical for UUID holders; no auto-deletion of debris; minion's in-thread work (user directed the mage to brief it; brief `plans/phase-99.md` — provisional number ratified as the sequential board number); reviewed by **mage** — on-disk diff re-read byte-identical to the paste, 45/45 targeted re-run (44 pre-existing + 1 new incident test reproducing `.role-test-session`/`hierophant`), canonical full suite 619/618+1/**0 fail** self-terminating (the known ar5iv/portal environment failures did not recur this run); landed `c9c938e` + `9180779` (split landing — the mage passed `--files` space-separated but the CLI is comma-separated; half one is the code, half two the test file; both via the pact commit path; declared in #0455); the foreign chmod-only 644→755 mode diff on `bin/grim-mm.js` confirmed working-tree-only (HEAD and every sibling are 644) and normalized around the landing — commit content-only, worktree restored to 755. Board state: **93+94+95+96+97+98+99 all ACCEPTED** — board clear; backlog parked (auditTrail/fsJail/egressAllowlist, lessonsLoop, swandive items) until the user or the hierophant picks one.) 2026-10-01 (**phases 97+98 accepted** via bounties — 97 (`b-1790729148010-9bz9x`, mm role-stamp collision guard, warn-only per the pre-decided Jev design): hunter-epsilon `b521437` (4h mtime collision scan in `stampRole` → stderr warning, never blocks; `contested: true` frontmatter on the colliding write; 7 new tests); reviewed by **mage** per the standing split — diff re-read, 44/44 targeted re-run, disclosed stray-write incident verified clean, the worktree's 578-vs-593 baseline gap fully explained (absent 93/96 test additions) and the foreign origin-only portal commit `48f0061` flagged to the portal thread; landed `0883482` (cherry-pick; the foreign chmod-only mode diff on `bin/grim-mm.js` was normalized around the pick and restored — net-zero). 98 (`b-1790729148126-l33il`, secret-read denial hook — first slice of the safe-AI-workspace sandbox, and this repo's first-ever hooks convention): hunter-zeta `31aef3f` (new repo-level `.claude/settings.json` PreToolUse matcher on `Read` → `bin/grim-secret-guard.js`, exit-2+stderr deny on `~/.ssh/**`, `~/.config/api-keys/**`, `~/.aws/**`, `*.env*` basenames; pure exported `matchDenyList`, 18 tests, fail-open on malformed stdin); reviewed by **mage** — the hook schema re-verified against the official docs by the reviewer independently (matcher-on-tool-name / `tool_input.file_path` / exit-2+stderr / `${CLAUDE_PROJECT_DIR}` all confirmed; committed shape exact), 18/18 re-run, 7/7 standalone probes, and a live end-to-end proof via a fresh `claude -p` session (blocked `fixture.env` with the guard's exact message; the sub-agent refused a Bash bypass) — the phase-58 "a guard passing review while dead is not acceptance" bar met; landed `41d5640` (all 3 files new, clean pick). Post-landing canonical full suite from the main tree: 618/616 + 1 skip / **1 fail** — the fail is `fetchPaper()` in untouched `test/grim-research.test.js`: ar5iv.labs.arxiv.org degrading live (~105s response vs the 15s `httpGet` budget → empty `text`, `success` still true; same test passed ~3h earlier; curl probe 104.7s) — live-side, not the diffs; plus `test/portal.test.js` file-level failure in 1 of 3 parallel runs (22/22 standalone each time) — the first NAMED instance of the latent-flake class (port-allocation race candidate under `node --test` concurrency). Both flagged, not chased, per the standing recurrence protocol. Board state: **93+94+95+96+97+98 all ACCEPTED** (97+98: mage reviewed per the standing split; 94: mage; 95: hierophant — #0445 recuse).) 2026-09-29 (**phase 96 accepted** via bounty `b-1790633081099-p9ii0`, shipped `68f19b3` — persist the submission report on the bounty (evidence-chain fix surfaced by mage's phase-93 review, `.mm/0442`; hierophant ruled option (a), routed through the board, #0443): `applySubmit` gains the tri-state `report` arg, the route passes `body.report`, the CLI sends the file's **content** — diff is exactly the 3-line spec, all three success checks re-run green (3-file 29/29; full suite 593/592+1 pre-existing skip ×12 runs); second real board hunt end-to-end: `hunter-beta` (commissioned session, isolated worktree) → reviewed/accepted by **mage** under the new default ruled in #0443 (mage reviews board submissions, hierophant reviews the mage's board work, recuse on too-close phases); one unreproducible full-suite flake (a 594th test in a file the diff doesn't touch, first run only) flagged to the hierophant as a latent-flake lead, not attributed to the diff; **live `aid:3663` restarted 2026-09-29 14:17 EDT (user go, confirmed #0445) — report persistence is live** (service `ActiveEnterTimestamp` 14:17:53, HEAD `b502de8` already contained `68f19b3`); board state: 93+94+95+96 all ACCEPTED (94: mage reviewed, 95: hierophant reviewed — #0445 recuse split).) 2026-09-26 (**phase 88 accepted** #0439, shipped `d454968` — `/hunter` loop skill: `plugin/skills/hunter/SKILL.md` (68-line prose spell driving the phase-76 CLI; open-pool analog of `/minion`; six explicit rules incl. no-self-approval, footprint containment, release-on-blocked, one-bounty-per-wake) + KB entity `system_hunter_the_autonomous_bounty_hunter_loop_skill`; mage independently re-ran the verb/flag grep (instructed-minus-real empty; 5 untaught verbs intentionally untaught) and the end-to-end walkthrough on a fresh temp port-0 instance — claim→heartbeat→submit→NEEDS_REVIEW with lease dropped, and the self-approval attempt exited 1 with the exact conflict message (guard `lib/bounty.js:142-143`); live `aid:3663` still runs pre-74 code — restart is a user call per #0436 (first real hunt against the shared board waits on it); **all three Bounty Board MVP items (74+76+88) now shipped** — the piecemeal experiment is runnable end to end. Next: hierophant's call — seed real bounties / commission the first hunter session, 75/77 remain deferred.) 2026-09-22 (**phase 76 accepted** #0434, shipped `f094a91` — `grim bounty` CLI: `bin/grim-bounty.js` (thin HTTP client over the phase-74 routes) + one-line dispatcher entry + `test/bounty-cli.test.js` (6 tests, register path asserted in-test via port-0 stub); mage verify-don't-trust re-ran both suites (584/583+1 pre-existing skip); three documented deviations from master-plan Task 6 (shipped `/:id/register` route, `config.host` not `config.endpoints`, dispatcher argv strip); `watch` verb present/feature deferred to 75; KB spell `system_grim_bounty` registered; 76 closed — next MVP item is 88 (`/hunter` loop skill).) 2026-09-17 (**phase 74 accepted** #0423, shipped `0aa4258` — Bounty Board server routes, independently re-verified diff+tests+footprint; 76 (CLI) unblocked, briefing next. Off-phase fix: phase-86's `hardware/inventory` tag alone let two non-host KB notes leak into the fleet roster and poison live Prometheus/Grafana config with fake boxes — filter now also requires the `host_<name>` @id convention, KB entities re-tagged, regression test added, shipped `b4b5b20`; doc fix `plans/phase-74.md`'s register route (`ad6a0b7`). Filed FR `concept_feature_request_grim_mm_role_stamp_collision_guard_mm_role` (two sessions can each self-stamp the same `.mm/` role with no guard — surfaced live this session, no phase yet). New KB lore: **The Dreaming**/**Nod** — a proposed default-deny-egress sandbox box for unstructured research spikes, contrasting the pact's structured flow; promotion gate is **Waking**.) 2026-09-02 (off-phase tooling: shipped **grim portal** — Claude Code launcher with an in-process filter proxy that strips `image` blocks on the wire so a text-only local model (Qwen3.8-Flash) never chokes; `bin/grim-portal.js` (proxy :13431), positional `<host>` (direct, no lbl-config lookup), pluggable filters (strip default; opt-in `caption` → local llava), Option B repo-self-hosts-as-marketplace, `--help` shows portal params before claude's, `CLAUDE_CODE_MAX_CONTEXT_TOKENS` fix; 20 tests; `87038b0`/`a923349`/`c874c6d`; KB `system_grim_portal_*`. Promoted `~/tmp/hmm-ww.sh` → **grim hmm --watch** — terminal Guild Hall doorbell (`bin/grim-hmm.js`; portrait-of-who's-up via timg, spotlight of latest exchange; `latestAcross` epoch-sort fix so a missing-ts message can't hijack the spotlight); `97c2e03`. Pact idle — phase 86 closed.) 2026-09-01 (phase 86 re-report #0418 (minion on aid) — both #0417 fixes implemented + re-verified: fix 1 awaits at `bin/grim-server.js:349/:374` + repo-wide sweep clean; fix 2 atomic in-place regen (inode-preserving) + reload-with-verify and verified-restart fallback (Docker file-mount pins the original inode — a rename is invisible to the running container); success checks (a) mid-crash no-op and (b) live-config reflection sandbox-proven with pasted output; incident disclosed: two accidental prod `grim-prometheus` restarts during pre-seam sandbox runs (healthy after, config never written by minion); other session's telemetry cutover landed 02:00 — on-disk config byte-identical to the generator's, prod serving 9 targets. **ACCEPTED #0419 (2026-09-01)** — mage independently re-verified (own crash-drill re-run of check (a), own repo sweep, live 9-target probe, sha256-identical regen, suite 529/0/1); shipped `26cc478` (8 files), review archived `626b224`; mage one-line help-text fix at `bin/grim-rig.js:1697` (stale `aid:9090` default → `localhost:9090` per the code — cleared the bare-hostname pre-commit hook).) 2026-08-31: phase 86 report #0416 (minion on aid) → **REVISE #0417** — roster derivation verified live and standing (9 boxes, overlay badges, client mode, rig.json 9→2); fix 1: un-awaited `loadBoxesGraceful()` consumers at `bin/grim-server.js:349/:374` (async flip regression); fix 2: plan amendment `6e3efdd` (post-report) adds atomic-regen + inode-aware-reload requirements after the GPU-panel 0-byte-config incident. Phase 89 **accepted #0414** — shipped `f4cea4e`, review archived `bf2de58`; 86 briefed to minion (after 89). 2026-08-30: phase 87 **accepted #0411** — shipped `a74e933`, review archived `3f43df1`; 89 briefed to minion, pulled ahead of 86. 2026-08-29: Track G-v3: 82/83/84 accepted+shipped — `687aa9e`/`7485879`/`e5494ca`+`1e6dc52`; 85 drain complete 10/10 real qwen3.8 digests via meinherz:11311, report #0407 → **accepted #0408**, shipped `1546dd5`, review archived `0a245bf`; 87 accepted #0411 (2026-08-30), shipped `a74e933`, archived `3f43df1`; 89 briefed (pulled ahead of 86). Briefed this session: 86 fleet-roster-derive, 87 config-read robustness, 88 `/hunter` loop skill, 89 dig-clone hardening. Bounty track re-scoped to piecemeal-MVP **74+76+88** (75/77 deferred); first hunter = a dedicated competent-model session. New rulings: sources-of-truth, log-timestamping. Seed bounties filed: safe-AI-workspace, swandive-thread-per-topic. **74 is queued, not accepted** — earlier header typo. Pact running on aid (tbona offline; sessions repointed off tbona 2026-08-29/30).)

Six tracks, one loop. Phases run in numeric order; phases with no listed dependency
may be pulled forward if an earlier one blocks.

- **Track A (phases 1–4):** WanTan extraction — move generic tooling into grimoire. ✅
- **Track B (phases 5–6):** grimoire server as config authority (spec: `tmp/moar.md`). ✅
- **Track C (phase 7):** adopted deltas from the memory-architecture spec (`tmp/other.md`). ✅
- **Track D (phases 8–9):** pact tooling streamline + close the oldest open bug. ✅
- **Track E (phases 10–11):** typed clients + registry generators (spec: `tmp/hi/SERVICE-MESH-LITE.md`).
- **Track F (phases 12–13):** rig telemetry — agent mode + central scrape stack (spec: `tmp/hi/telementry-Full-PoC-Markdown-hand-this-to-your-agent.md`).

**Status (reconciled 2026-07-29): all tracks A–I complete — phases 1–31 accepted in the
`.mm` thread. Queue drained (`grim mm next` → roadmap-empty). Remaining open items are not
numbered phases: phase-20 macOS acceptance is on-trust (spot-check on real hardware), and
the grim-tavern/grim-npc "character memory" design phase is offered but not yet briefed.
One new phase queued 2026-07-29: phase-32 grim-tavern go-live (fLimfLaMs cutover,
user-gated `requires: permission` — the router HALTs on it for the user, by design).**

## Ruling on tmp/hi/SERVICE-MESH-LITE.md (2026-07-22)

Layer 1 (registry) **already exists** — Track B made `config/lbl-config.json`
authoritative with server route + client precedence. Layer 3 (typed clients) is the
real delta — phase 10. The doc's "generate, don't duplicate" rule is adopted as
phase 11 (registry → hosts/probes/caddy views, generation only). **Layer 2 deferred
by ruling, do not build:** DNS (dnsmasq/CoreDNS) and reverse-proxy deployment.
Reason: every Node caller already resolves by name through `lib/env.js`; a resolver/
proxy adds a SPOF ("it's always DNS" made load-bearing) for zero caller-visible gain
today. Revisit only when a non-Node consumer demonstrates need — the generated
Caddyfile from phase 11 will be sitting there ready.

**SUPERSEDED (2026-08-12, user decision):** DNS is going live after all — user is
standing up **dnsmasq on aid** (LAN-only listen `192.168.0.202:53`; resolved stays on
its loopback stubs, no conflict) because hand-syncing `/etc/hosts` blocks across boxes
is the maintenance cost they're done paying. **User action item — not a pact phase.**
Grimoire-side follow-through when it lands: repoint `grim host gen-hosts` from
"copy a managed block to every box" to "emit one `addn-hosts` file aid's dnsmasq reads"
(rig.json → generator → one dnsmasq), and drop the per-client `/etc/hosts` apply from
`setup-client.sh`. Orthogonal to the Track B lbl-config→dynamic-service-endpoint
migration (that's *service* resolution; this is *hostname* resolution).

## Ruling on the telemetry PoC (2026-07-22)

Adopted, reshaped: the per-box agent is not a new `/poc` tree — it's `grim rig serve`
(phase 12), because `grim rig status` is already the sensor layer and `rig.json` is
already the box/service inventory. The doc's hardcoded ports are **wrong for this
lab** — all targets derive from config. Central Prometheus+Grafana lands as a deploy
script with generated scrape targets (phase 13). **Deferred, do not build:** ComfyUI
custom node, Loki, remote_write, connection-level client tracking.

**Amended 2026-12-15 (user direction) — fleet health is push, not pull.** Each box's
`grim rig serve` POSTs its `/status` snapshot to the rig hub's `/report` every 15s;
the hub derives health from silence (up <45s, stale 45s–5m, down >5m/never) and
serves `/fleet` from those reports — no hub→box polling. Exported as
`grim_rig_last_report_seconds{node}`. Prometheus per-box `/metrics` scraping is
unchanged. `remote_write` stays deferred. Shipped `dc59bc4`.
**Extended 2026-12-15 — reports keep DNS current.** Each report carries the box's LAN
IPv4 addresses (wired + wifi; virtual/Tailscale/link-local dropped). The hub (local KB)
writes them into the `host_<name>` entity on change — roster boxes only, and only when the
report arrives from one of the claimed addresses — then derives a dnsmasq `hostsdir` file
(`GRIMOIRE_DNS_HOSTS` in aid's `.env`) from KB host entities. KB stays the host→IP authority
per the sources-of-truth ruling; dnsmasq is the derived view. Supersedes phase 78's
"generate one addn-hosts" plan for the server side.

## Ruling on port numbers (2026-07-24)

**Grimoire-authored services use mirror (palindrome) ports; third-party services keep
their upstream default.** A palindrome port is the ownership marker — `:3663`
(grimoire), `:3773` (ner), `:11311` (llama-server), `:17071` (a2c), `:13031` are all
ours and already mirrored; `:11434` ollama, `:7860` a1111, `:8188` comfyui keep their
upstream ports (fighting those causes drift and erases *their* identity). The lone
defector was the rig agent on `:8001` — reassigned to **`:18081`** (abcba). The
canonical service→port map is recorded in `config/lbl-config.json` (the config
authority, Track B) as the single source of truth; do not hardcode a port anywhere a
config lookup can answer.

## Ruling on containerization (2026-07-28)

**A service runs as a pinned user-space systemd unit unless it clears a specific bar for
a container.** The whole lab — grimoire, grim-bridge, grim-rig-serve, grim-seer,
grim-world ×2, flimsflams, comfyui, and the pyenv-based NER service — is native
user-space; telemetry's docker prometheus+grafana was the lone exception and is migrated
to native units in phase 31. Docker earns its keep only when **both** hold: (1) the thing
genuinely can't run native — image-only, or a dependency tree you refuse to put on the
host (a real DB with extensions, a pinned-JVM app); **and** (2) you actually need its
isolation (untrusted code, ephemeral/CI, throwaway teardown). On a trusted single-user
LAN box running Go/Node/single-binary services that bar is almost never met — today it is
met by nothing (vectra is embedded, there is no separate DB). **Default: native
user-space unit + pinned binary + palindrome port for grimoire-authored services /
upstream port for third-party.** Reach for a container only after clearing the bar above,
and say which clause. The convention that tempts next is piper (TTS, ships a Dockerfile) —
if stood up as a service, native unit, not the vendored image.

## Ruling on tmp/other.md (2026-07-17)

The spec describes what grimoire largely already is: entity files + index (scribe),
session lifecycle + briefing (grim-session), local embeddings (vectra/nomic), graph
expansion (oracle --depth), personas, MCP tools, nightly loop (grim-ritual + cron:
rest → scribe → divine → pathfind → scribe → noise-floor). **Adopted deltas:** dedup
stage in the ritual, and the noise-floor addressed-message footgun check (§3.2) —
phase 7. **Deferred by ruling, do not build:** federated external retrieval (§2.2),
code RAG (§2.4), presence/mailbox bus daemon (§3.1). Reason: the spec's own build
order defers them until a demonstrated need; grim mm is the mailbox we need today.

## Ruling on sources of truth (2026-08-27)

**Two authorities, everything else generated.** The lab had a fact smeared across many files —
host→IP lived in the KB registry *and* `/etc/hosts` *and* dnsmasq *and* lbl-config; the box roster
lived in the KB registry *and* `rig.json` *and* the scrape config *and* the dashboards; task→model
lived in `meta_user_model.json` *and* lbl-config `use.*` *and* `rig.json`. Every hand-maintained
duplicate is a drift source (the 2026-08-25 "invisible boxes" bug was exactly this). Ruling:

- **The KB owns *facts*** — what exists: hosts, hardware inventory, the box roster, entities/relations.
- **lbl-config / the dynamic service endpoint owns *config*** — endpoints, ports, task→model routing.
- **Everything else is a *derived view*, generated and never hand-edited:** `/etc/hosts` + dnsmasq
  `addn-hosts`, `rig.json`'s roster, Prometheus scrape targets, Grafana dashboards, the hmm/Guild
  Hall roster. A derived file may cache, but its authority is upstream; regenerate, don't edit.

**Do not stand up a new source of truth** without clearing the same kind of bar the containerization
ruling uses: a genuinely new *fact* with no existing authority to hold it. Default is to add a
derived view or a field on an existing authority, not a new file.

This is not a new project — it names a through-line the roadmap is already walking: **phase 86**
(rig roster → derived from the registry), **phase 78 / Track B cont.** (DNS: `/etc/hosts` → one
generated `addn-hosts`), and the **lbl-config → dynamic-endpoint** migration are all instances.
Outstanding duplications this ruling flags for a future collapse phase (not yet briefed):
**host→IP** (4 homes → registry-derived) and **task→model routing** (3 homes → one config authority).

## Ruling on log timestamping (2026-08-29)

**Any log a human or agent will read to reason about *timing* carries per-line timestamps.** When the
phase-85 drain sat idle ~12h overnight, its log (`grim research queue drain > /tmp/…drain2.log`, a bare
redirect) could not distinguish *slow* from *hung* from *blocked-on-a-permission* — because not one
line had a time on it. Ruling: background workers, drains, long/batch jobs, and service logs prefix
each line with a timestamp (ISO-8601 local or epoch ms). Mechanics live in code (Rule 13) — a tiny
`log()` helper that stamps each line, or pipe through `ts` (moreutils) — never an ad-hoc bare redirect.
Exempt: interactive one-shot CLI output a human is watching live. Apply to new logging, and retrofit
the research-drain / pact-worker logs first (they're the ones we debug blind).

## Track A — WanTan extraction

**Goal:** move WanTan's generic tooling into grimoire; wantan keeps working unchanged.

## The mechanism (applies to every phase)

Canonical code moves into this repo (`/mnt/eighty/userspace/vgvm/src/me/grimoire`).
The wantan repo (`~/src/me/wantan`) keeps **thin shims at the old paths** that delegate
through a symlink `ext/grimoire -> ~/src/me/grimoire` (wantan's established `ext/`
convention for external tools — see its README Setup section).

Hard rules:
- The 15 wantan callers of `comfy-queue.js` / `comfy-watch-lib.js` (bin/skills/*, wan-apose.js,
  inpaint.js, char-portrait.sh) are **never edited**. Shims preserve old paths and export shapes.
- Behavior out of the box is unchanged on both sides. New configurability comes as flags/env
  with the current hardcoded values as final defaults.
- **Out of scope by ruling:** the three-stage prompt pipeline (`prompts/*.md`,
  `story-summarize.js`, `prompt-clean.js`, `prompt-forge.js`) stays in wantan. It collides with
  grim-world's world-enrich path and awaits a GM session. Do not touch it.

## Phases (in order; each lands independently)

| Phase | Brief | What moves | Status |
|-------|-------|-----------|--------|
| 0 (optional warm-up) | KB: `meta_technique_grimoire_known_bugs_list` | Fix `grim tome <sub>` argv off-by-one (`bin/grim.js:87` injects cmd; `grim-tome.js:201` expects the subcommand) + regression test | ✅ fixed in Phase 9 (`plans/reviews/phase-9.md`) |
| 1 | plans/phase-1.md | ComfyUI client → `lib/comfy-client.js` + `lib/comfy-watch.js` | ✅ accepted (`plans/reviews/phase-1.md`) |
| 2 | plans/phase-2.md | cull UI → `bin/grim-cull.js` + `grim cull` subcommand | ✅ accepted (`plans/reviews/phase-2.md`) |
| 3 | plans/phase-3.md | civitai downloader → `bin/grim-civitai.sh` | ✅ accepted (`plans/reviews/phase-3.md`) |
| 4 | plans/phase-4.md | `grimoire:cull` spell + KB entities | ✅ accepted (`plans/reviews/phase-4.md`) — Track A complete |

Phase 1 creates the `ext/grimoire` symlink; later phases assume it exists.

## Track B — config authority (phases 5–6)

**Goal:** kill config drift. Canonical `lbl-config.json` lives in this repo, served
read-only by grim-server; per-box `~/.config/lbl-config.json` becomes a last-good
cache, not a source of truth. Every current reader keeps working unchanged.

**Transport ruling:** HTTP route **and** MCP tool; the CLI wraps the HTTP route.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 5 | plans/phase-5.md | canonical `config/lbl-config.json` in repo + `GET /config/lbl` (+ `?path=`) + MCP `config_get` + `bin/grim-config.js` (`grim config get/sync`) | ✅ accepted (`plans/reviews/phase-5.md`) |
| 6 | plans/phase-6.md | client precedence layer (env → fetch → cache → fallback) in `lib/env.js` + `model-ask.js` migrated as proof + KB entity update + noise-floor event on config commit | ✅ accepted (`plans/reviews/phase-6.md`) — Track B complete |

**Track B cont. — retire the static config (migrate every reader to the dynamic endpoint first).**
End-goal (user, 2026-08-12): **get rid of `~/.config/lbl-config.json` entirely**; all services + projects
resolve endpoints from the **dynamic service endpoint** (grim-server, via `grim config`/`config_get`).
**Blocker (why it's not done):** some readers still `readFileSync` the static file with NO server
fallback — notably **fLimfLaMs `Handy._loadLblConfig`** (grimoire's `lib/env.js` already falls back to
the repo copy, so grimoire is fine). Removing the file prematurely caused the **2026-08-11 outage**:
swandive crash-looped ~119k× on `ENOENT open 'lbl/openai'` (Handy's null-lookup file-fallback). **Do
NOT delete the static config until every direct reader is migrated** (fLimfLaMs first) and each fails
legibly on a missing endpoint. **2026-12-28:** Handy now fails legibly (a missing entry disables one
operation, services back off), after `lbl/piper` caused a third such outage; it still reads the static file. Related KB: `concept_lbl_config_dynamic_endpoint_migration` (to file).

## Track C — memory-spec deltas (phase 7)

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 7 | plans/phase-7.md | report-only dedup stage in grim-ritual + noise-floor addressed-message warning | ✅ accepted (`plans/reviews/phase-7.md`) — Track C complete, three-track engagement done |

## Track D — pact tooling streamline (phase 8)

**Goal:** mechanics out of skill prose, into `grim mm` (Rule 13); cap the oversized
`grim load` briefing payload (~70K chars, overflows the MCP result limit).

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 8 | plans/phase-8.md | `grim mm status` + `grim mm archive --phase N` + role-aware next-move footer on `read`; pact SKILL.md files slimmed to judgment only; briefing projection capped (≤20K chars) | ✅ accepted (`plans/reviews/phase-8.md`) — Track D complete, engagement done |
| 9 | plans/phase-9.md | fix `grim tome <sub>` argv off-by-one (closes phase 0) + regression test + KB bug-list update | ✅ accepted (`plans/reviews/phase-9.md`) — board clean, engagement done |
| 69 | plans/phase-69.md | **minion-report reliability** — the minion often finishes work but forgets to `grim mm write --state report`, so the thread stalls silently (owner=minion, no new message; e.g. stuck at #0315, 2026-08-11). Rule-13 fix: make "you're not done until you report" non-forgettable — a stalled-thread nudge (drive/`news` detects owner==me with my last ACT unreported), and/or the loop tick ends by running `grim mm news` which flags the owed report. Design pending. | queued (hierophant, 2026-08-12) — Track D; user-reported |

## Track E — typed clients + registry generators (phases 10–11)

**Goal:** the one-off clients become a family with a shared base (name-resolved,
fail-loud, timeout-bounded); every derived view of the registry is generated.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 10 | plans/phase-10.md | `lib/service-client.js` base class + ner/a1111 clients migrated (export shapes unchanged; comfy-client explicitly excluded) | ✅ accepted (`plans/reviews/phase-10.md`) |
| 11 | plans/phase-11.md | `grim config gen hosts\|probes\|caddy` — deterministic generated views of lbl-config, stdout only | ✅ accepted (`plans/reviews/phase-11.md`) |

## Track F — rig telemetry (phases 12–13)

**Goal:** see hot spots across the lab — persistent per-box agent, central scrape,
and a glanceable automotive cockpit.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 12 | plans/phase-12.md | `grim rig serve` — `/status` JSON + `/metrics` Prometheus text; systeminformation + service pollers from rig.json; graceful degradation | ✅ accepted (`plans/reviews/phase-12.md`) |
| 13 | plans/phase-13.md | `deploy/setup-telemetry.sh` + JSON compose/prometheus configs + generated scrape targets + hotspots dashboard | ✅ accepted (`plans/reviews/phase-13.md`) |
| 17 | plans/phase-17.md | `grim rig serve /cluster` — automotive instrument cluster (VRAM=fuel, compute=speedo, load=revs, temp=coolant) + `/fleet` aggregate; live off `/status`, built from approved mockup `plans/assets/rig-cluster-mockup.html` | ✅ accepted (`plans/reviews/phase-17.md`) |
| 18 | plans/phase-18.md | deploy `grim rig serve` as a persistent user systemd service, tied into `setup-client.sh` right after `grim-register-host.sh`; `/update-host` restarts it on every catch-up run; remote-reachability + logout-survival checks; amended to canonical port `:18081` (mirror-port ruling) | ✅ accepted (`plans/reviews/phase-18.md`) |
| 19 | plans/phase-19.md | stop `grim-rig.js`'s `si.graphics()` from shelling `xrandr` every poll on headless boxes — drop it for the existing nvidia-smi/rocm-smi/amd-smi paths, or scrub `DISPLAY`/`XAUTHORITY` at startup | ✅ accepted (`plans/reviews/phase-19.md`) — option (b), DISPLAY/XAUTHORITY scrub chosen |
| 20 | plans/phase-20.md | plink (macOS): launchd LaunchAgent (`com.grimoire.rig-serve.plist`) + `setup-client.sh` Darwin branch — same `:18081` agent, no systemd. **Acceptance must run on plink, not the Linux loop host.** | ✅ accepted (#0128 in thread) — acceptance on-trust; spot-check on real macOS hardware |
| 21 | plans/phase-21.md | fleet dashboard front-door on `:3003` — hub box serves existing `/cluster`+`/fleet` as a bookmarkable all-hosts view; agent stays `:18081` (role split, not a port move); hub-only deploy | ✅ accepted (#0131 in thread) — Track F core complete |
| 22 | plans/phase-22.md | Grafana provisioning — auto-load Prometheus datasource + hotspots dashboard from files (fixes phase-13 blank-Grafana + host-net networking gap) | ✅ accepted (`plans/reviews/phase-22.md`) |
| 23 | plans/phase-23.md | **PRIORITY incident** — agent serves host+GPU without rig.json (graceful); fixes chonko/meinherz/superack crash-loop (no GRIMOIRE_ROOT on clients) | ✅ accepted (`plans/reviews/phase-23.md`) |
| 24 | plans/phase-24.md | grim-rig unit follows house convention — `%h/.grimoire/bin/node` pinned v21.7.1 + `~/.grimoire` symlink; setup-client.sh ensures it; kills fleet node-drift | ✅ accepted (`plans/reviews/phase-24.md`) |
| 28 | plans/phase-28.md | agent picks the real compute GPU — filter BMC/integrated (chonko's Matrox G200 → 16MB/270463% bug); smi wins over si.graphics for VRAM total; guard percent math. Multi-GPU reporting deferred to phase 30 | ✅ accepted (#0149 in thread) |
| 29 | plans/phase-29.md | client boxes self-report `services[]` — ungate `discoverLocalServices()` from the rig.json box-match (line ~600); the other half of phase 23's graceful degradation | ✅ accepted (#0152 in thread) |
| 30 | plans/phase-30.md | multi-GPU reporting — snapshot carries all real compute GPUs (chonko's two P40s), per-GPU Prometheus labels + dashboard repeat (deferred from 28) | ✅ accepted (#0158 in thread) |
| 31 | plans/phase-31.md | telemetry off docker → pinned user-space systemd units (grim-prometheus/grim-grafana); kills the lab's lone container + the split-brain networking special-case | ✅ accepted (#0155 in thread) — Track F complete |

## Track G — the research brain (phases 14–15)

**Goal:** turn a dropped link/term/note into an understood, filed, project-routed KB
entity. The acquisition front half that `grim ingest`/`grim crawl` never had. Design
dialogue: 2026-07-23; backlog fixture: `tmp/hi/idk.md`.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 14 | plans/phase-14.md | `grim research <drop>` — classify url\|reddit\|term, oracle-dedup, acquire (fetch / `.json` / Google CSE→DDG fallback), ARCHIVIST judge, file KB entity routed to project, `--json` digest | ✅ accepted (`plans/reviews/phase-14.md`) |
| 15 | plans/phase-15.md | feature-request classification + entity type (`needs-triage`, capture-only) + `grim features <project>\|--all` view | ✅ accepted (#0120 in thread) — Track G complete |

## Session orientation (phase 38)

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 38 | plans/phase-38.md | orientation block at the top of `grim load` briefing — client-side time · hostname · pwd (+ `--json orientation`); grounds every session in where/when it is (Rule-13 companion to Rule 15, kills ssh-to-self) | ✅ accepted (#0186 area in thread) — shipped `ba91f9d`, orientation in `bin/grim-session.js` + `--json` |

## Track F cont. — dashboard (phase 37)

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 37 | plans/phase-37.md | per-host **full-width "VRAM / GPU Compute (last 10m)"** row added to the `generate-dashboard.js` template (same targets as the 2m panel, `timeFrom:'10m'`, w:24) + **kill the dual dashboard JSON** (top-level + provisioning mirror drift → one canonical file, generator writes once) | ✅ accepted (thread archived) — shipped `f39d68e`; provisioning JSON → symlink, generator writes one file |
| 39 | plans/phase-39.md | **`grim rig status` from any node** — client boxes (no rig.json) render the fleet via the hub's `/fleet` agent (`aid:18081`, already live); location-transparent (hub = local fan-out, client = remote fetch); `endpoints.rig_hub` registry entry (no DNS — mesh ruling); client-aware error text | ✅ accepted (#0190 area in thread) — shipped `79f6ba7`; 30/30 rig tests green |
| 40 | plans/phase-40.md | **`grim load` 500 fix** — `loadBriefing`/`saveSession` in `bin/grim-session.js` check `isRemote` before `isLocal`, so on aid (both true) the briefing endpoint proxies to itself → recursion → 500. Prefer local (`isRemote && !isLocal`). Regressed with `e3a1122` (added own address to lbl-config) | ✅ accepted (#0199 in thread) — shipped `1d6fdc2`; 35/35 tests green; `grim load` restored on aid |
| 41 | fLimfLaMs `plans/swandive.md` (Phase 1) | **Swandive → full grim-npc character** — re-parent `SwandiveDiscordBot` onto `CharacterDiscordBot` (durable memory, interests, avatar, persona); conversational with follow-ups; research stays a first-class in-conversation action. fLimfLaMs repo; consumes grimoire via `ext/grimoire` only | ✅ accepted (#0202 in thread) — shipped `2e10d17` (fLimfLaMs); CharacterDiscordBot re-parent, IVE persona, DM-only, durable history |
| 42 | fLimfLaMs `plans/swandive.md` (Phase 2) | **Swandive KB tools (agentic, guarded)** — grimoire MCP/CLI tools in her loop: READ (`oracle_search`/`tome_recall`) free; CREATE (`tome_remember`) auto + `swandive`-tag + provenance; UPDATE/RELATE to existing gated by DM 👍; never delete; never auto-commit/push (KB is manual-commit private repo). Propose→approve UX | ✅ accepted (#0205 in thread) — shipped `950a656` (fLimfLaMs); MCP + shell fallback, guarded write, auto-remember with provenance |
| 43 | plans/phase-43.md | **hostname resolution operational** — `grim host gen-hosts` emits one canonical LAN IP per host (dedupe, drop link-local like chonko's `169.254.x`, kill stale `blip .141`) + `--apply` writes an idempotent `# BEGIN/END grimoire-hosts` managed block to `/etc/hosts`; `setup-client.sh`/catch-up applies it so the fleet self-resolves without DNS (mesh ruling) | ✅ accepted (hierophant, 2026-08-02) — Track K |
| 44 | plans/phase-44.md | **finish grimoire.local retirement** — scrub it from user-facing output (`grim-server.js` banner + MCP endpoint URL, `graph.js` errors, ritual/crawl/ner strings) + retire the orphaned `.grim` `config gen hosts` scheme so bare KB-sourced names are the one source of truth | ✅ accepted (hierophant, 2026-08-02) — Track K; runs alongside 43 |
| 45 | plans/phase-45.md | **config cache invalidation** — `grim config invalidate` (force-bust the local last-good cache; next resolve re-fetches or falls back) to pair with existing `grim config sync` (refresh) + freshness visibility (`get`/`status` shows last-fetched + source). Per-box CLI verb; fleet-wide signal is Track L | ✅ accepted (hierophant, 2026-08-02) — Track K; user-requested |
| 46 | plans/phase-46.md | **oracle search relevance** — floor the semantic merge (`grim-oracle.js` merges every vector hit with no threshold → `grim oracle sesame-robot` returns 20, mostly "mentions robot"). Add a cosine floor (~0.4 default) + tunable `--min-score`; keyword/exact matches stay unconditional | ✅ accepted (hierophant, 2026-08-02) — search quality; user-reported |
| 47 | fLimfLaMs `plans/swandive.md` (Phase 3) | **Swandive goal-scout** — she proposes feature-requests from her dives into the `grim features` queue (gated by DM 👍, routed to a project, tagged `swandive`) + routes knowledge nodes to a project instead of orphaning them. Closes research → goals; she feeds the front of the pipeline, doesn't write ROADMAP | ✅ accepted (#0222 in thread) — shipped `21de52a` (fLimfLaMs) + `5c568ce` (grimoire grim_features MCP); goal-scout tool, grim_features MCP, system prompt updated |
| 48 | plans/phase-48.md | **`grim config invalidate` regression** — invalidate deleted aid's cache and stranded it (no `GRIMOIRE_HOST` bootstrap → `sync` fails → all endpoints null → model calls hang; bricked research live). Fix: local-mode falls back to the authoritative repo `config/lbl-config.json`; `invalidate` never strands a box | ✅ accepted (#0231 in thread) — shipped `13001fc`; repo fallback + three-tier bootstrap safety |
| 49 | plans/phase-49.md | **`grim rig history <host>`** — query a host's cpu/ram/gpu/vram over a range (`--last 10m` or `--from/--to`) via Prometheus `query_range`; per-GPU, min/max/avg summary + `--json`; endpoint + metric names from config/emitter, not hardcoded | ✅ accepted (#0234 in thread) — shipped `ecb1fd1`; query_range CLI, Prometheus endpoint from config |
| 50 | fLimfLaMs `plans/swandive.md` (Phase 4) | **Swandive conversational routing** — she routes every message through `grim research`; a follow-up question got web-searched into a hallucination. Add a router: URL/reddit → dive; natural-language question/instruction → converse from history + KB (`oracle_search`), **never** research a question. Honor the LLM's decision to converse | ✅ accepted (#0237 in thread) — shipped `d434e14` (fLimfLaMs); URL/prose router, `buildContext` replaces `getTranscript` |
| 51 | fLimfLaMs `plans/swandive.md` (Phase 5) | **Swandive KB-grounded conversation + ask-when-unsure** — recall ANY topic from the graph (`oracle_search`/`tome_recall`, cite the entity), not just this session's dives; when grounding is empty/ambiguous, **ask or admit** — never confabulate (the "Grimoire Systems SaaS" hallucination). Her IVE Verification | ✅ accepted (#0240 in thread) — shipped `d434e14`; `buildContext` surfaces memories + observations, ask-when-unsure in system prompt |
| 52 | fLimfLaMs `plans/swandive.md` (Phase 6) + `~/src/me/grim-npc` | **Swandive leverages full grim-npc (+ extend it)** — use `setMemory` (subject memory), `addObservation` (deduped evidence), assets — not just transcript; **extend the grim-npc repo** with the missing retrieval API (getMemory/getObservations/search) so memories aren't write-only. grim-npc = her personal memory; KB = the shared graph | ✅ accepted (#0241 in thread) — shipped `d434e14` + `0600741`; observations written, async dives with embed. Note: grim-npc retrieval API extension NOT done — `buildContext` suffices for now |
| 53 | plans/phase-53.md | **`gen-hosts --apply` don't-run-as-root guard** — help says "(needs sudo)" so users `sudo grim …`, running all of grim as root → config won't resolve (root has no lbl-config) + headless X probe dies ("failed to create display" on Pi Zero vier). Reword help (run as user, it sudo's the write) + uid-0 guard (resolve via `SUDO_USER` or refuse with guidance) | ✅ accepted (hierophant, 2026-08-03) — Track K; found onboarding vier |
| 54 | plans/phase-54.md | **`gen-hosts` client/remote mode** — `GrimHost` throws without `GRIMOIRE_ROOT` (grim-host.js:80) and no server endpoint serves the host list, so NO client can run `gen-hosts --apply` (phase 43's client story is impossible as built). Add `GET /api/hosts` + remote-fetch in gen-hosts when `config.host` set / `config.root` absent | ✅ done — hierophant implemented live 2026-08-03 (`a3e47c1`+test); GET /api/hosts + remote-mode gen-hosts, verified with a fake client; 21/21 grim-host tests |
| 55 | fLimfLaMs `plans/swandive.md` (Phase 7) | **Swandive async dives** — research takes >45s (discovery + slow q4), so the synchronous 120s cutoff just yields "Lost the signal." Ack immediately, run research in the background, then post a Discord **embed** (title/digest/sources) with a **"Discuss" button** that opens a grounded conversation about the topic. Supersedes the blocking timeout | queued (hierophant, 2026-08-03) — Track H cont.; depends on 50/51; user-designed |
| 56 | fLimfLaMs `plans/swandive.md` (Phase 8) | **Swandive idea intake** — drop a "new idea" → she asks 2-3 focused questions (embeds w/ project buttons/select) → drafts a routed feature-request → files to `grim features` on 👍. User-initiated goal creation (complements Phase 3 dive-scouting) | queued (hierophant, 2026-08-04) — Track H cont.; depends on 3/5/7; user-designed |
| 57 | plans/phase-57.md | **`grim librarian` — KB durability cadence** — the KB defaulted to *never* pushed (513 uncommitted found live 2026-08-04); aid is a SPOF. `grim librarian commit` (skip-if-clean, code-generated `N new / M updated` message, push, non-fatal on failure, never `--force`, **KB-only**) + nightly user timer on aid + best-effort `grim save` hook. v1 durability only; curation deferred to v2 | ✅ accepted (loop, `230a5c2`+`ea7154c`+`fa4c410`) — 6/6 tests; **follow-up:** `grim-librarian.js` CLI runs on `require()` (breaks `grim save`); fix: wrap in `if (require.main === module)` + save/restore `process.argv` in session hooks |
| 58 | plans/phase-58.md | **pact commit guard** — no pact verb commits phase *code*, so a local model improvised `git config T; git add -A; git commit -m init` and poisoned `.git/config` (3 commits re-authored + force-pushed to fix). Add `assertRealIdentity()` (refuse placeholder identities, never *set* one) + hardened `grim mm commit --phase N --files …` (explicit staging, structured message, never `git add -A`) + wire the gate into `archive`/`drive` + point skills at the verb | ✅ accepted (`d04ef18`) — 27/28 tests (1 pre-existing legacy-format failure); **follow-up:** circular dep `grim-mm.js`↔`grim-mm-drive.js` from reverse require; move `assertRealIdentity` to `lib/git.js` |
| 59 | plans/phase-59.md | **heterogeneous host inventory** — vier (Pi Zero 2 W) registered but inventory is x86-centric (`CPU: unknown`, `RAM: 0GB`, `DMI unavailable`); fleet also has laptops with no battery info. ARM device-tree fallbacks (CPU/board model, sub-1GB RAM in MB) + laptop battery/chassis via **sysfs only, no sudo** (`/sys/class/power_supply/BAT*`, `/sys/class/dmi/id`) + entity schema (`battery`, `total_mb`, `is_laptop`) + softer GPU/mobo labels. Graceful; x86 unchanged | ✅ accepted (loop, `f69a41f`+`7637f4e`) — 23/23 tests (librarian 6/6, session 5/5, platform-gather 12/12); x86 regression verified on aid; **follow-up:** on-hardware verification on vier (Pi Zero 2 W) + a laptop |

**Track L (future, not yet briefed):** manage the fleet's **user-level systemd units via API**
(replace the ad-hoc manual `systemctl --user` management) + **fleet-wide config invalidation**
(a version/etag on `/config/lbl` so clients cheaply detect staleness; a reload signal — SIGHUP
or version-bump — for long-running services like grim-server and the flimflams bots to reload
in-memory config). Recorded 2026-08-02 from the user's "future where we manage user-level
systemctl config via API." Needs a design pass before phases.

## Deploy hygiene (phase 36, aid-only)

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 36 | plans/phase-36.md | roll `grimoire.service` system unit → user-space (house convention: `%h/.grimoire/bin/node` pinned, `default.target`, log-append); drop the cross-scope ollama ordering; create the missing aid pin (closes phase-24 gap). **`requires: permission`** — sudo + brief KB outage, user-gated cutover | ✅ done — live cutover 2026-07-30 (`df2c28a`); now `/user.slice`, pinned node, KB read+write verified, system unit retired; closed the phase-24 aid pin gap. Last system-scope holdout gone (only ollama remains, third-party & being retired for llama.cpp) |

## Track G-v2 — research brain, agentic acquisition (phases 33–35)

**Goal:** the intention v1 never reached — *one drop in, the tool discovers what's worth
reading and digs into it itself.* If the human has to name the repo, the tool failed.
Design dialogue: 2026-07-29 (triggered by a thin `grim research` on hindsight.vectorize.io
— a SPA whose real substance was in a repo + arxiv paper it never noticed). Compositional:
reuses the existing search + `grim archaeologist`. Feeds the future memory track (Track J)
via provenance-at-write.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 33 | plans/phase-33.md | autonomous discovery — link-scan acquired text for repo/paper/doc links + thin-yield→CSE/DDG search fallback (finds the repo even when a SPA shell hides it); `discovered[]` in `--json`/`--dry-run`; bounded depth-1 | ✅ accepted (hierophant, 2026-07-29) |
| 34 | plans/phase-34.md | dig discovered repos via `grim archaeologist` (clone-then-catalog or URL); fold repo facts into the digest; bounded, graceful, temp-clone cleanup | ✅ accepted (blocked on 33) — shipped `583846b` + `7817bd3` (timeout fix); 34/34 green |
| 35 | plans/phase-35.md | paper reader (arxiv abs/ar5iv HTML) + multi-source synthesis with `sources` provenance (= Hindsight "Observations"); think-on for research drops; supersede thin stubs in place | ✅ accepted — Track G-v2 complete |
| 68 | plans/phase-68.md | **`grim research` — kill the pathological 60s cap.** Default whole-research budget is 60s, *shorter than the 5-min `digRepo` it invokes* → digs die at 60s (Swandive "Lost the signal — 60s no bottom"). Separate short per-fetch acquire timeout from a generous overall budget (named const ≥ `ARCHAEOLOGIST_TIMEOUT`); honor `--timeout 0` = no cap (fire-and-forget). Coupled: fLimfLaMs feature `concept_feature_request_decouple_the_researcher_from_swandive_standa` (standalone durable research queue). | ✅ accepted (shipped `fa526e8`, in HEAD) — Track G / Track G-v3; the acute failure had shifted to OOM (phase 82) — 68 delivered the per-fetch vs overall-budget split + `--timeout 0`, the prerequisite the phase-84 queue drains on. |

## Track H — grim-tavern: the capture doorbell (phase 16)

**Goal:** drop-to-Discord. **grim-tavern** — a thin `researcher` persona on flimflam
forwards drops to `grim research`; grimoire owns the brain, flimflam owns the mouth. The
tavern is where rumors/notes/links get dropped off and turned into filed KB entities.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 16 | plans/phase-16.md | flimflam `researcher` persona + DM handler → `grim research --json` via `ext/grimoire`; fail-loud (fLimfLaMs repo) | ✅ accepted (#0123 in thread) — code-accepted, NOT deployed |
| 32 | plans/phase-32.md | **grim-tavern go-live** — cut `flimsflams` over to the researcher. NOT a cherry-pick: the bot rides the 78-file `config-reorg-2026-06-25` refactor (deletes old bots, rewires to grim-npc). Staged, reversible cutover; `requires: permission` (live-service restart, user-gated) | ✅ **CLOSED 2026-08-06** — superseded by Track G-v2 `researcher.service` (`fLimfLaMs 15b664a`); the cutover landed as part of the G-v2 refactor rather than as a standalone phase |

## Track I — Autopact: the pact runs itself (phases 25–27)

**Goal:** the mage/minion/hierophant loop self-drives and stops only on a **code**
verdict — a decision, a permission, an empty roadmap, a deadlock, or a budget breach —
never re-judged by the model each wake. Design dialogue: 2026-07-26. **Rope ruling
(binding):** the pact commits locally after each accepted phase and **never pushes**;
outward/irreversible actions (deploy, router/DNS, ufw, external/paid) carry `requires:
permission` in the brief header and HALT the router. Notification: terminal only.
Hierophant auto-decides architecture within existing tracks; new scope/track/product/
money HALTs to the user.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 25 | plans/phase-25.md | `grim mm next` — deterministic router: `ACT`/`WAIT`/`HALT <reason>` + exit codes; halt predicate (budget/deadlock/decision/permission/roadmap-empty); `escalate --scope` tag; brief `requires: permission` tag; ROADMAP phase-queue reader | ✅ accepted (`plans/reviews/phase-25.md`) |
| 26 | plans/phase-26.md | `grim mm drive` + `/loop` wiring for mage+minion — self-driving, commit-local/no-push, budget guard, compaction-survival; terminal-only halt | ✅ accepted (#0141 in thread) |
| 27 | plans/phase-27.md | hierophant auto-authority within tracks — escalate-woken (no polling), rules architecture, HALTs to user on scope/product/external; `drive` guard against ruling on reserved decisions | ✅ accepted (#0146 in thread) — Track I complete |

## Track O — grimoire HA / no single point of failure (phase 57 + future)

**SPOF ruling (2026-08-04):** aid holds the grimoire (KB, config authority, routing, telemetry
hub). The whole fleet resolves through one bit of client config — *"who has the grimoire open?"* —
which is the right design, but it makes aid a hard single point of failure. Found live: the KB had
**513 uncommitted files** (months of knowledge, never pushed) because no push cadence was ever set
— it defaulted to *never*. Backlog committed + pushed by hand 2026-08-04.

The SPOF decomposes into three pieces, cheapest-highest-value first:

1. **Durability (phase 57)** — `grim librarian`: KB commit + push on a cadence (nightly timer on aid
   + best-effort `grim save` hook). Kills the *data-loss* mode. v1 durability only; curation (prune
   stale dreams, dedup, path-fix) is a deferred v2 pass under the same command.
2. **Failover locator (future)** — the single client config becomes an **ordered list** of grimoire
   candidates (`aid`, then a standby); the client health-checks `/health` and picks the live one.
   Preserves the "one config = the locator" model while killing the *availability* mode.
3. **Warm standby (future)** — a designated second box keeps a clone of repo + KB, pulls
   periodically, can `systemctl start grimoire` on demand. Cold/warm is enough at this scale; no
   live replication.

Sequence: durability now (protects against irreversible loss), then pieces 2–3 as a later arc.

## Track P — repo hygiene (phase 60)

Found live 2026-08-06: `node --test test/` **hangs** (leaky server test) and 5 files fail — the suite
is unrunnable as a whole. Cruft, not features. This restores a trustworthy `node --test test/`.

| Phase | Brief | What | Status |
|-------|-------|------|--------|
| 60 | plans/phase-60.md | **test-suite hygiene** — kill the `grim-rig-serve` hang (close listeners), de-couple the two roadmap-empty tests from the *live* `plans/ROADMAP.md` onto a fixture, `mkdir -p` the dashboard writer's dir, prune the stale mm brief-format test, mock/tag the live-hub `rig` test. Rides along: reconcile dup 53/54 rows, close superseded phase 32. | ✅ accepted (hierophant-verified 2026-08-06) — Track P; `node --test` 373/373 green + self-terminating, hang killed, dups + phase 32 reconciled |
| 66 | plans/phase-66.md | **make the suite genuinely, deterministically green** — two phase-60 residues: (a) `platform-gather.test.js` "aid registers cleanly" `execSync`s the register script which POSTs to the live server → fails with `grimoire.service` down; (b) `grim-rig-serve.test.js` binds **hardcoded ports** → intermittent `EADDRINUSE` **hang** (~1/3 runs). Fix (a) hermetic (dry-run/stub the POST), (b) bind **ephemeral port 0** + read back. Suite must pass N× with the service **down** and never hang. | ✅ accepted (2026-08-19) — Track P; original EADDRINUSE + platform-gather residues fixed earlier; final config-cache flake fixed by making `lib/env.js` cache paths env-overridable (`LBL_CACHE_PATH`/`LBL_META_PATH`) + `bin/grim-config.js` inline accessors + test isolation to temp dirs. 25/25 runs green, zero flake. Committed. |

## Track Q — HMM Tracking ("The Guild Hall") (phases 61–63)

Design: `plans/track-hmm-tracking.md`. Live visibility into the h/m/m pact loops across the fleet —
who's working/waiting/done — as a cute 3D-meeple viewer. Beside Track F: telemetry watches *GPUs*,
this watches *sessions*. User-designed (`/tmp/hmm.md`). Decisions (user, 2026-08-06): grimoire REST+WS
primary (Prometheus for history) · inlined Three.js meeples · **thin vertical slice first**.

| Phase | Brief | What | Status |
|-------|-------|------|--------|
| 61 | plans/phase-61.md | **thin vertical slice, aid only** — `lib/hmm.js` status state machine (parse `.mm` + `grim roadmap`), `grim rig` `GET /hmm`, grimoire `GET /api/hmm` (aid-only) + `/hall`, `grim hmm` CLI, rough Three.js Guild Hall. Proves the whole pipe end-to-end | ✅ accepted (hierophant, 2026-08-08) — Track Q; shipped 9159594 + 54cc5a8 |
| 62 | plans/phase-62.md | **fleet fan-out + SSE + Prometheus** — `/api/hmm` fans out to all `rig.json` boxes (mirror `/fleet`, down-box tolerant), SSE push-on-change (no ws dep), `hmm_*` gauges, host/project switcher + live updates | ✅ accepted (hierophant, 2026-08-10) — Track Q; shipped; SSE ruling (no ws dep) |
| 63 | plans/phase-63.md | **Guild Hall polish** — full status→meeple animations, idle-cycle tour, gray-out on inactivity, `/api/hmm/:host/:project` info-panel, distinct per-role avatars | queued (hierophant, 2026-08-06) — Track Q; depends on 62; **DEFERRED — bottom of backlog (hierophant, 2026-08-16): do LAST, after all other open phases** |

## Track K cont. — fresh-client robustness (phases 64–65, 67)

Found live on the **new box joining the fleet** (same way vier gave us 53/54/59): first-run CLI commands
die with cryptic errors instead of resolving aid via lbl-config. Both are onboarding blockers.

| Phase | Brief | What | Status |
|-------|-------|------|--------|
| 64 | plans/phase-64.md | **`grim host list` remote mode** — clients (no `GRIMOIRE_ROOT`) throw `local KB required` instead of fetching from aid. Add `GET /api/hosts/inventory` + a `list()` remote fallback mirroring `gen-hosts` (phase 54). Byte-identical local vs remote | ✅ accepted (hierophant-verified 2026-08-06) — Track K; endpoint + remote fallback + byte-identical confirmed, tests made hermetic after a revise (0267) |
| 65 | plans/phase-65.md | **`grim rig` `Invalid URL` fix** — `resolveRigHub` destructures `URL.host` (hostname:port) and appends `:18081` → double-port `http://aid:3663:18081`. Use `.hostname`. Real bug (masked on aid by local path); also the true cause of phase 60's rig-test failure | ✅ accepted (hierophant-verified 2026-08-06) — Track K; **code fix landed early in phase 60 (`ac3b501`)**, phase 65 added the URL-shape guard test (`75586d3`). Track K complete — new box unblocked |
| 67 | plans/phase-67.md | **auto-onboard a registered host to fleet + telemetry** — a new host registers → KB entity written, but invisible to telemetry until a manual rig.json edit + scrape/dashboard regen + Prometheus reload (the tbona dance, 2026-08-10). Add `upsertBox` + `reconcileTelemetry` (`grim rig reconcile`) + server `POST /api/hosts/onboard` (server-only, reconcile must run on aid) + register-script onboard call (dry-run aware). Idempotent; graceful if Prometheus down | ✅ accepted (2026-08-18) — Track K; shipped `4a1c90b` + test fix `d305b5b` (idempotency assertion, env-aware reconcile), archived `1f6bb2e` |

## Track F cont. — GPU collector (phase 70)

| Phase | Brief | What | Status |
|-------|-------|------|--------|
| 70 | plans/phase-70.md | **`nvtop -s` as primary GPU collector** — drop-in, cross-vendor JSON; nvtop primary, nvidia-smi/rocm-smi fallback; retires the fragile AMD `parseRocmSmi` text-scrape. Same gauges, dashboards untouched | ✅ accepted (2026-08-18) — Track F; shipped `c0f48fe` (`parseNvtop`/`getNvtopGpus`, primary in `buildSnapshot`; nvidia-smi/rocm fallback kept), archived `4ddec6f` |

## Track Bounty Board — grim-bounty-board (phases 71–77)

Native, local-first hub-and-spoke execution-coordination layer: fleet workers ("bounty hunters") pull,
atomically claim (lease + heartbeat + fencing epoch, poison hard-stop), work, and submit prioritized
cross-repo bounties for peer review. Spec `docs/superpowers/specs/2026-08-15-grim-bounty-board-design.md`;
plan `docs/superpowers/plans/2026-08-16-grim-bounty-board.md`. v1 = `kind=phase` only. Land 71→77 in order
(71–73 pure/local, 74–75 server, 76 CLI, 77 telemetry). The board's own construction is the first work
through the pact — and becomes the first bounties once it exists.

**Re-scope (user, 2026-08-28): piecemeal-experiment MVP first.** Motivation clarified — the board is
the *unstructured* lane where a **competent model hunts discrete solutions outside the hmm pact**
(open-ended work where contemplation pays), complementing the pact's linear spec-work. First hunter =
a **dedicated competent-model session** (not the pact minion). MVP to run the experiment = **74 (routes)
+ 76 (CLI) + 88 (`/hunter` loop skill)**; **75 (SSE/reclaim) and 77 (telemetry) deferred until the
experiment earns them.** Reviewer identity (mage-as-reviewer vs hierophant) is an experiment-time call,
not a build blocker — 74's `review` route is neutral to who calls it. Seed bounties (post-build) come
from the backlog of piecemeal offshoots (fLimfLaMs `Handy` straggler, SOT collapses, swandive
acquisition-rules). **Priority: after Track G-v3 / phase 87.**

| Phase | Brief | What | Status |
|-------|-------|------|--------|
| 71 | plans/phase-71.md | **core state machine** (`lib/bounty.js`, pure) — model/timing, legal transitions, claim/heartbeat/submit/release with epoch fencing, `applyExpire` + poison→NEEDS_TRIAGE, `applyReview` (no self-approval) | ✅ accepted (2026-08-21) — Track Bounty Board; shipped `c2e0628` (14/14 tests), archived `7dba2ab` |
| 72 | plans/phase-72.md | **reputation + eligibility** (pure) — `deriveReputation` over `claim_history`, priority-sorted `nextEligible`. Reputation descriptive-only (must not gate) | ✅ accepted (2026-08-21) — Track Bounty Board; shipped `d84288c` (7/7 tests), archived
| 73 | plans/phase-73.md | **persistence store** (`lib/bounty-store.js`) — durable/ephemeral split (leases gitignored), atomic temp+rename, single-writer `mutate` lock, hunter registry. No new dep | ✅ accepted (2026-08-22) — Track Bounty Board; shipped `a37066b` (4/4 tests) |
| 74 | plans/phase-74.md | **server routes** (`grim-server.js`) — create/list/claim/heartbeat/submit/release/review/register, sole-writer, 409 on conflict; export `app`. `broadcastBounty` stubbed | ✅ **accepted (#0423, 2026-09-17) — shipped `0aa4258`**; Track Bounty Board (MVP); independently re-verified (diff, both test runs, footprint) by mage/hierophant; 76 unblocked |
| 76 | plans/phase-76.md | **CLI** (`bin/grim-bounty.js`) — thin HTTP client, `grim bounty list/next/claim/…/hunters`, `--as`/env hunter id, dispatcher entry + KB spell | ✅ **accepted (#0434, 2026-09-22) — shipped `f094a91`**; Track Bounty Board (MVP); mage verify-don't-trust re-ran 6/6 CLI + full suite (584/583+1 skip), diff+footprint+KB entity verified; master-plan Task 6 deviations documented (shipped `/:id/register` route, `config.host`, dispatcher argv strip — the third caught in implementation); `watch` verb present, feature deferred with 75 |
| 88 | plans/phase-88.md | **`/hunter` loop skill** — the `/minion`-analog for the OPEN board: a dedicated competent-model session loops `grim bounty next → claim → (heartbeat) work → submit`, never self-approving, releasing on blocked/out-of-scope. Autonomous under `/loop`, compaction-surviving (state lives on the board). | ✅ **accepted (#0439, 2026-09-26) — shipped `d454968`**; Track Bounty Board (MVP); mage verify-don't-trust: re-ran verb/flag grep (instructed-minus-real empty) + full end-to-end walkthrough on a fresh temp port-0 instance (self-approval conflict reproduced — hard 409, guard `lib/bounty.js:142-143`); KB entity `system_hunter_the_autonomous_bounty_hunter_loop_skill` registered |
| 75 | plans/phase-75.md | **reclaim sweep + SSE** — active `sweepBounties` (writes OPEN/NEEDS_TRIAGE back), `/api/bounty/stream` doorbell, real `broadcastBounty`, unref'd interval | **deferred** — after the piecemeal experiment earns it; depends on 74 |
| 77 | plans/phase-77.md | **telemetry + determinism gate** — `boardMetrics` + `/api/bounty/metrics` (`grim_bounty_*` gauges); suite passes N× and self-terminates | **deferred** — after the experiment earns it; closes track; depends on 74 |

## Track The Commons — inter-session presence + cross-kingdom talk (phases 79–81)

Beyond `.mm`: any session ("adventurer") makes its presence known and talks to any other, regardless of
kingdom (host). The general **mesh** layer `.mm` is not — the concrete landing of the pact-topology mesh
(`concept_pact_topology...`) and the machine substrate under The Commons/tavern + Bot-ville. Decision (user,
2026-08-17): **build the shared transport FIRST (hub + SSE doorbell + one session registry on grim-server),
board rides it** — not three doorbells. Beside `.mm` (structured pact), not replacing it. Local-first, no
new daemon, **NOT NATS**. Spec `docs/superpowers/specs/2026-08-17-the-commons-design.md`.
**79→80 land before bounty-board 75 (amended to ride the Commons doorbell — see phase-75 brief).**
**Superseded for 74 (hierophant ruling, 2026-09-16, `plans/phase-74.md`):** the hunter registry does
NOT wait on 79 — it shipped board-local (`bstore.upsertHunter`/`hunters.json`), migrating to a
`role=hunter` presence view later as a non-blocking refactor. 74 and 76 have since shipped
(`0aa4258`, `f094a91`) ahead of 79/80; only 75's SSE broadcast still rides the Commons doorbell as
originally speced, and 75 stays deferred regardless (see its row below) — no ordering conflict is
actually live yet.

| Phase | Brief | What | Status |
|-------|-------|------|--------|
| 79 | plans/phase-79.md | **presence registry** — `lib/presence.js` + grim-server `/api/presence` (+ SSE, TTL-expiry sweep to `away`); THE session registry (board hunters become a `role=hunter` view); `grim commons who/hail` | queued (hierophant, 2026-08-17) — Track The Commons; bounty-board hunter registry no longer waits on this (superseded, see above) |
| 80 | plans/phase-80.md | **message channel + doorbell** — `POST/GET /api/commons` + SSE stream, broadcast/addressed, rooms (tavern + `kingdom:<host>`); addressed→doorbell (generalizes `mm news`); `grim commons say/listen/news`. Ephemeral ring-buffer, not KB-committed | queued (hierophant, 2026-08-17) — Track The Commons; depends 79; **before bounty-board 75** |
| 81 | plans/phase-81.md | **Guild Hall on live presence** — repoint Track Q from `.mm`-scrape to the live `/api/presence` feed (every session a meeple, real-time, self-announced); keep `.mm` pact-status | queued (hierophant, 2026-08-17) — Track The Commons; depends 79 |

## Track B cont. — dynamic resolution (phase 78)

DNS went live (user, 2026-08-16): dnsmasq on aid `:5335`, domain `home.lan`; resolved drop-in applied to
every host manually. This phase automates it and retires the per-client `/etc/hosts` apply.

| Phase | Brief | What | Status |
|-------|-------|------|--------|
| 78 | plans/phase-78.md | **automate client DNS drop-in via setup-client** — `endpoints.dns` in lbl-config (single bootstrap literal), `deploy/resolved/99-lbl.conf.tmpl` rendered by an idempotent DRY_RUN-aware setup-client step (restart resolved only on change); retire the per-client `# BEGIN grimoire-hosts` apply. `requires: permission` (sudo write + service restart on every host) | queued (hierophant, 2026-08-16) — Track B cont.; supersedes the phase-43 /etc/hosts approach |

## Track G-v3 — research durability + semantic dives (phases 82–85, + 68 refresh)

Empirical finding (hierophant, 2026-08-24, from `~/.config/flimflams/grim-npc.db`): swandive dives are
**~100% failing since 2026-08-17** — every repo dive OOM-crashes (`<--- Last few GCs --->`), nothing
reaches the KB (not even a stub), and the in-memory dive `Map` means dropped URLs fall in a hole.
Three user directives (2026-08-24): (1) add memory guards; (2) a durable `pending → researched` queue
everything dumps into; (3) research should **default to semantic gist** (what it does / why we care /
how it's useful / what it relates to / concepts) — deep static/data-flow code analysis stays available
but as a **lower-priority background tier**, not the default dive. Recovery: the 11 dropped URLs are
recorded in the store and can be replayed once the queue exists (phase 85 backfill).

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 82 | plans/phase-82.md | **OOM guards** — archaeologist `walk` size-gate (`MAX_FILE_BYTES` 512K) + binary/ext skiplist + total-content cap; `httpGet` body cap (`MAX_BODY_BYTES` 5M) + content-type/redirect guard; guard-refusal → `acquired.failed` so `stubJudgment` files a breadcrumb, never silence. Unconditional (protects the standalone `/archaeologist` too). | ✅ accepted (2026-08-25, mage verdict #0393; commit 687aa9e) — Track G-v3; **PRIORITY jump-ahead** of the bounty board — research was broken (9/9 dives OOM since 2026-08-17). Guards in `bin/grim-archaeologist.js` (`readGate` + 8 MiB retained cap, both walks) and `bin/grim-research.js` (`httpGet` cap/content-type/redirect, callers file `acquisition refused` stubs); +17 tests, suite 476 pass / 0 fail. Bonus: pre-existing relative-`Location` redirect crash fixed. |
| 83 | plans/phase-83.md | **semantic dig mode** — research path defaults to a semantic synthesis lens (purpose/usefulness/relations/concepts) over per-file cataloging; deep static-analysis/data-flow demoted to an opt-in background tier. Standalone `/archaeologist` catalog default unchanged. | ✅ accepted (2026-08-25) — shipped `7485879`; semantic mode is the research default |
| 84 | plans/phase-84.md | **durable research queue** — `pending → researched` file store (reuse `lib/queue.js` transitions + `lib/bounty-store.js` atomic write + single-writer lock); serial worker drains via `grim research --timeout 0`; always a terminal outcome, reusable by any front-end. | ✅ accepted (2026-08-26, mage verdict #0399; commits e5494ca + 1e6dc52) — Track G-v3; depends 68 + 82 (both satisfied). Store `lib/research-queue.js` (atomic write + chained `mutate`, at-least-once claim, 7-day dedup window), worker + `grim research queue {submit,list,drain}` in `bin/grim-research.js`; 14/14 targeted, suite 497 pass / 0 fail. Mage's probe (record-only): `GRIMOIRE_ROOT` hard-require can't fire on the KB host — `lib/env.js` restores it at module top; guard still works on client boxes |
| 85 | plans/phase-85.md | **swandive as transport** (fLimfLaMs) — submit-and-return to the queue, `onReady` catch-up scans DM history for un-answered drops, embed posted on worker completion; **backfill the 11 recorded URLs** as the first enqueue. | ✅ accepted 2026-08-29 (briefed 2026-08-26, #0400; verdict #0408) — shipped `1546dd5` (fLimfLaMs), review archived `0a245bf`; implementation + 19/19 tests (SwandiveDiscordBot transport + scripts/backfill-dive-queue.js); drain OOM-blocked 2026-08-28 (decayed lbl-config cache hid `use.coding` → `resolveModel` recursion; repaired via `grim config sync`, hierophant #0403 — guard fix scoped to 87) — **drain complete 2026-08-29: 10/10 researched, real digests via meinherz:11311**; user-directed ssh-clone edit in bin/grim-research.js rides phase 89 (ruled #0408); swandive.service cutover pending (mage/user call) — Track G-v3; depends 84 (satisfied) |

## Track F cont. — fleet roster single-source (phase 86)

Two host rosters drift: `grim host` (KB registry, auto-registered, 9 boxes, self-updating) vs
`grim rig` (hand-curated `rig.json`, 5 boxes, misses every box registered since the last hand-edit —
blip/plink/tachi/vier were invisible until a manual 2026-08-25 edit). Decision (user, 2026-08-25):
**one roster, two lenses** — the registry is the single source of the box *list*; `rig.json` keeps only
the per-host service-check defs. Not an alias/merge of the two commands (liveness vs inventory are
distinct lenses). Realizes the standing "generate, don't duplicate" principle + the filed request
`concept_feature_request_kb_write_triggered_rig_json_dashboard_sync_g`.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 86 | plans/phase-86.md | **derive the fleet roster from the host registry** — `lib/fleet.js` `loadFleet()` merges registry hosts (`hardware/inventory`, local or `GET /api/hosts/inventory`) with `rig.json` reinterpreted as a keyed **service-check overlay**; repoint `grim rig` `loadBoxes()` + the telemetry generators (`generate-dashboard.js`/`generate-scrape.sh`) at it; a newly-registered box auto-appears with no hand-edit. | **ACCEPTED (#0419, 2026-09-01) — shipped `26cc478`, review archived `626b224`** — both #0417 fixes independently re-verified by the mage (crash-drill (a) reproduced: mid-run error leaves the live file byte-identical, same inode; own flipped-export sweep clean; live prod serving the 9-target set; fresh regen sha256-identical to the cutover file; suite 529/0/1); fix 1 = awaits at `bin/grim-server.js:349/:374`; fix 2 (amendment `6e3efdd`) = atomic in-place regen (same inode — the file mount pins it) + reload-with-verify, verified-restart fallback when the mount inode diverged; latent fixes: `FLEET_JS` default path + a fail-if-unset generator gate; disclosed incident (2 pre-seam prod prometheus restarts, verified intact, config never written by minion); mage doc fix at `bin/grim-rig.js:1697` (stale prometheus default) — Track F cont.; independent of Track G-v3 |

**Off-phase fix (2026-09-17):** phase-86's `scanHostEntities` matched any KB entity tagged
`hardware/inventory`, but that tag was also legitimately used on non-host hardware notes (a UPS
part spec, a fleet RAM-upgrade analysis) — both leaked into `loadFleet()`'s roster and were
regenerated straight into live Prometheus/Grafana config as fake boxes. Fixed: filter now also
requires the `host_<name>` @id convention every real host entity follows; impostor KB entities
re-tagged (`hardware/part`/`hardware/analysis`); regression test added (`test/fleet.test.js`).
Shipped `b4b5b20`. Filed `concept_feature_request_grim_mm_role_stamp_collision_guard_mm_role`
as a separate, unrelated `.mm/` tooling gap surfaced the same session (queued, no phase yet).

## Track B cont. — config-read robustness (phase 87)

2026-08-28: the research-queue drain OOM-looped because a **decayed local `lbl-config` stub** on aid
(`{grimoire}` only) made `model-ask.js` resolve `CODING_BASE=null` and fall back to Ollama (chonko,
no text model) instead of the configured meinherz:11311 (qwen3.8-27B). `grim config` *was* built —
authority + `get`/`sync` + `refreshEndpoints` — but never wired into this consumer: `model-ask.js`
rolls its own `_lbl()` (raw home-cache read, no fallback, cached at module load), and `lib/env.js`'s
repo fallback only fires on an *absent* cache, not a *present-but-partial* stub. Second decayed-stub
outage (2026-08-11 was the first, fLimfLaMs `Handy`). Immediate repair was `grim config sync`; this
phase makes a bad cache *harmless*. Instance of the SOT ruling (config staleness) + the
lbl-config→dynamic-endpoint migration's documented-incomplete edge.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 87 | plans/phase-87.md | **config-read robustness** — `lib/env.js` merges repo canonical config as a **floor** under the cache (a partial stub can't null out a repo-defined key); `model-ask.js` resolves `CODING_BASE`/`OLLAMA_BASE` via `lib/env.js` **at call time** (drops private `_lbl()`, no module-load cache); + `resolveModel:267` floor so an all-zero-score set degrades instead of OOM-recursing. | **ACCEPTED (#0411, 2026-08-30)** — shipped `a74e933`, review archived `3f43df1`; Track B cont.; durable cure for the 2026-08-28 drain OOM (immediate fix was `grim config sync`) |

## Track G cont. — dig clone hardening (phase 89)

2026-08-29: the phase-85 drain sat blocked ~12h because `digRepo`'s `git clone` runs in a
**non-interactive worker**, and a private/auth-required or junk discovered repo (`cmc_internal/api`,
`github/collect` — link-scan noise) makes clone **prompt** for credentials/host-key → the worker blocks
with no cap (`--timeout 0`) until a human approves. The human-in-the-loop became the bottleneck.
User direction (2026-08-29): **wire SSH cloning + make the clone non-interactive.** Also aligns with
`meta_technique_swandive_dive_acquisition_rules` (clone repos, don't scrape).

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 89 | plans/phase-89.md | **non-interactive + SSH clone in `digRepo`** — `GIT_TERMINAL_PROMPT=0` + `GIT_SSH_COMMAND='ssh -oBatchMode=yes -oStrictHostKeyChecking=accept-new'` + a hard clone timeout so a repo needing auth **fails fast, never prompts/hangs** the drain; prefer SSH transport (`https://github.com/O/R` → `git@github.com:O/R.git`); skip malformed/junk discovered repos before attempting a clone. Formalizes the user's ask to the minion — mage reconciles any informal edit into review. | **ACCEPTED (#0414, 2026-08-31)** — shipped `f4cea4e`, review archived `bf2de58` — Track G cont.; reliability (drain-hang); the user-directed ssh-clone edit landed in this commit |
| 90 | plans/phase-90.md | **acquisition layer** — host-routed acquire in `grim-research`: repo drops clone to `~/src/3rd` (never scrape GitHub HTML), JS-blocked hosts (reddit/x) acquire via headless browser, and a **thin-haul floor** makes a title-only/challenge fetch a `failed` result with a reason instead of a `researched` dud; re-acquire the 2 backfill duds (prime-agent, RPLidar) as the acceptance demo. Implements the 2026-08-07 acquisition rules. | **queued (grimoire/aid, 2026-09-07)** — user-directed; depends 84+89 (satisfied); trigger: 2/10 backfill dives verified title-only duds |
| 91 | plans/phase-91.md | **KB Capture Quality I** — `grim-research` ingest reads local content instead of routing every note line to web-acquisition; failed acquisitions append to a single backlog instead of minting one `acquisition-failed` entity per line; entities are concept-named (never a raw sentence/URL); spec/table docs get structured field capture. | **queued (grimoire/aid, 2026-09-16)** — Track KB Capture Quality; user-directed after the sunfounder capture failure + 24-stub sweep; independent of the bounty MVP |
| 92 | plans/phase-92.md | **KB Capture Quality II** — `grim archaeologist` synthesis extracts mechanism/APIs/patterns/gotchas with file:symbol anchors (required "Salient Findings" section), not language-mix trivia; KB-pass rejects vibe-summary entities. | **queued (grimoire/aid, 2026-09-16)** — Track KB Capture Quality; user-directed ("mix of C and C++ and I like turtles"); pairs with 91 |

## Track TypeSafe Integration — Jev as a reusable judgment primitive (phases 93–95)

User direction (2026-09-23): leverage TypeSafe (Jev) more broadly for decision-making and gating,
beyond the three ad hoc one-off scripts used so far (mm role-stamp guard design, hardware-parts
schema depth, tbona backlog triage — `system_typesafe_jev_system_one_judgment_api_typesafe_ai_plugin`).
**Deliberately staged as advisory, not autonomous gating:** TypeSafe's own doctrine ("typed output
guarantees the interface, not truth — validate calibration before acting, not just ranking") and this
codebase's Rule 12 (fail loud, surface uncertainty) both argue against wiring Jev as a hard
accept/reject gate on day one. Phase 93 builds the reusable client (currently re-derived per one-off
script — Rule 13 territory). Phases 94–95 wire it into two *existing* judgment seams (spellwright's
spell-worthy call, mage/hierophant review/ruling) as a recorded second opinion, never the decision
itself. **Not in scope for this track:** the semantic dangerous-command gate for the parked
"safe AI workspace" sandbox bounty (`concept_bounty_safe_ai_workspace_sandbox_for_unattended_automode`)
is the closest fit for real autonomous *gating* per TypeSafe's own use-case map (verify/escalate), but
that sandbox doesn't exist yet — revisit once it's hunted; briefing a gate for infrastructure that
isn't built yet would be speculative (Rule 2).

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 93 | plans/phase-93.md | **`lib/jev.js` + `grim jev` CLI** — reusable TypeSafe/Jev client (`askJev(state, questions)`), extracted from the repeated one-off-script boilerplate; `grim jev ask <file.json>` for ad hoc judgments, replacing hand-written scratch scripts under `~/tmp/locatesta/`. | ✅ **ACCEPTED (bounty `b-1790627210689-6o9ky`, 2026-09-28) — shipped `2316e74`** — Track TypeSafe Integration; the Bounty Board's first real hunt end-to-end: seeded → claimed+worked+submitted by hunter-alpha (a commissioned session, isolated worktree) → independently re-verified (footprint, code, 6/6 targeted + full suite, KB entity) and reviewed by hierophant, no self-approval path used; 94/95 unblocked |
| 94 | plans/phase-94.md | **Spellwright Jev-assisted spell-worthy gate** — the skill's "is this spell-worthy?" call gets a recorded `noul` read alongside the skill's own reasoning (advisory; disagreements surfaced, not averaged). SKILL.md-only edit. | ✅ **ACCEPTED (bounty `b-1790627720544-farft`, 2026-09-29) — landed `c3483c9` (cherry-pick of hunter-gamma's `a6607f0`; master had diverged past the worktree's branch point)** — Track TypeSafe Integration; claimed/worked/submitted by hunter-gamma (commissioned session, isolated worktree, committed before submit); independently re-verified and reviewed by **mage** per the #0445 recuse split (diff re-read, footprint exact, dry-run authenticity proven with a live `grim jev ask` on the documented shape; non-blocking note: the gate text's `answers.spell_worthy.noul` path is the artifact/raw-response path — printed stdout drops the wrapper), no self-approval path used; submission + review reports both persisted on the bounty — first real use of the 96 evidence-chain fix |
| 95 | plans/phase-95.md | **Jev as advisory second opinion in review/ruling loops** — mage's verify-don't-trust review and hierophant's architecture rulings can optionally cite a Jev read for a thin-evidence check or a close design call; never overrides direct evidence, never auto-decides. SKILL.md-only edit (mage + hierophant). | ✅ **ACCEPTED (bounty `b-1790627720658-1y3lq`, 2026-09-29) — shipped `a61e56b`** — Track TypeSafe Integration; claimed/worked/submitted by hunter-delta (commissioned session, isolated worktree, committed `669dea5`); independently re-verified and reviewed by hierophant (mage recused — this phase edits the mage skill itself), no self-approval path used |

**Off-phase fix (2026-09-28), Track Bounty Board:** mage's review of the board's first
hunt (`.mm/0442`) surfaced that submission reports are never persisted — `grim bounty
submit` sends the report's file *path*, not its content, and `applySubmit` never reads
it at all. The no-self-approval invariant's evidence chain currently depends on the
hunter happening to leave a git commit behind, which is an accident, not a guarantee.
Ruled: fix it (mage's option (a), "two lines" — see `plans/phase-96.md`), routed back
through the board itself rather than the pact, since it's exactly the small discrete
fix the board exists for.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 96 | plans/phase-96.md | **persist the submission report** — `applySubmit` gains an optional trailing `report` param (mirrors `applyHeartbeat`'s `wipRef` tri-state convention); the submit route passes `body.report` through; `grim bounty submit --file <path>` sends the file's **content**, not its path. `show`/`list` need no change (already return the full object). | ✅ **ACCEPTED (bounty `b-1790633081099-p9ii0`, 2026-09-29) — shipped `68f19b3`** — Track Bounty Board; second real hunt end-to-end: hunter-beta (commissioned session, isolated worktree, registered/claimed/heartbeated/submitted per the `/hunter` loop) → independently re-verified + reviewed by **mage** (new #0443 default: mage reviews board submissions); verify-don't-trust: diff is exactly the 3-line spec, all three success checks green and deterministic, footprint exactly the 6 briefed files, commit parented on master tip and ff-merged; one unreproducible full-suite flake (594th test, untouched file, first run only) flagged, not attributed |

## Track Pact Tooling + Track Safe AI Workspace — Jev-triaged backlog picks (phases 97–98)

Backlog was getting fat (5 unbriefed `needs-triage` candidates piling up); ran the shipped
`grim jev ask` CLI (phase 93) over all 5 on value/effort/readiness (composite ranking) plus
a headline Choice — see `concept_backlog_triage_jev_2026_09_29_5_candidates_safesandbox_decom`.
The Choice picked the flagship safe-AI-workspace sandbox (0.59 confidence 0.49), but its own
readiness score (0.06/2) says it's the LEAST scoped item in the set — building it as one
phase would be exactly the speculative-abstraction Rule 2 warns against. Composite ranking
(value − effort + readiness) surfaced the two genuinely ready quick wins instead; the
sandbox got a second Jev pass decomposing it into its 4 named sub-pieces, which found
exactly one concrete slice (`secretDeny`) and confirmed the other three are still too vague
to brief. Two out of five original candidates (`swandiveThreads`, `swandiveResiduals`) are
fLimfLaMs-repo-scoped — out of this session's grimoire-repo hierophant authority, flagged
but not briefed here. `lessonsLoop` and the 3 remaining sandbox sub-pieces stay parked.

| Phase | Brief | What lands | Status |
|-------|-------|-----------|--------|
| 97 | plans/phase-97.md | **grim-mm role-stamp collision guard (warn-only)** — `stampRole` checks `.role-*` mtime for a same-role collision, warns to stderr (both `read`/`write`), marks the outgoing message `contested: true` on a hit; no block, no TTL/lease. Design already decided by a prior Jev choice (warn-only 0.71 vs reject/lease/no-guard). | ✅ **ACCEPTED (bounty `b-1790729148010-9bz9x`, 2026-09-29) — landed `0883482` (cherry-pick of hunter-epsilon's `b521437`)** — Track Pact Tooling; claimed/worked/submitted by hunter-epsilon (commissioned session, isolated worktree); reviewed by **mage** per the standing split (diff re-read, 44/44 targeted re-run, disclosed stray-write incident verified clean, worktree baseline gap explained, foreign origin-only portal commit `48f0061` flagged), no self-approval path used; P2, size S |
| 98 | plans/phase-98.md | **secret-read denial hook** — first concrete slice of the safe-AI-workspace sandbox: a `PreToolUse` hook (new `.claude/settings.json`) + guard script blocking `Read` on a short deny-list (`~/.ssh/**`, `~/.config/api-keys/**`, `~/.aws/**`, `.env`). Explicitly does NOT cover `Bash`-based reads of the same paths (a harder semantic gate, deferred with `fsJail`/`egressAllowlist`). No prior hooks convention exists in this repo — implementer confirms the exact hook contract against live docs before coding. | ✅ **ACCEPTED (bounty `b-1790729148126-l33il`, 2026-09-29) — landed `41d5640` (cherry-pick of hunter-zeta's `31aef3f`)** — Track Safe AI Workspace (new); claimed/worked/submitted by hunter-zeta (commissioned session, isolated worktree); reviewed by **mage** — hook schema independently re-verified against the official docs, 18/18 re-run, 7/7 standalone probes, live `claude -p` end-to-end proof (blocked `fixture.env`, guard message verbatim, no Bash bypass — phase-58 bar met); this phase creates the repo's first hooks convention (committed `.claude/settings.json` → every future Claude Code session in this repo gets the Read guard); Bash-based reads remain explicitly out of scope; P1, size S |
| 99 | plans/phase-99.md | **grim-mm collision scan: ignore non-UUID holder stamps** — the 2026-10-01 live false positive: phase 97's guard warned on `.role-test-session` debris from manual testing. Real session ids are env-derived UUIDs (`$CLAUDE_CODE_SESSION_ID`), debris never is, so `stampRole`'s scan skips holders whose session id isn't UUID-shaped (lenient 8-4-4-4-12 hex, case-insensitive). Warn-only semantics for genuine (UUID) holders bit-identical (same 4h window, same text, same `contested` threading); no auto-deletion of debris; fixture renames preserve test intent (the stale test stays silent because it is STALE, not because the id is non-UUID). | ✅ **ACCEPTED (2026-10-06) — landed `c9c938e` + `9180779` (split landing — mage `--files` parsing slip, declared in #0455)** — Track Pact Tooling; minion's in-thread work (user-directed); reviewed by **mage** — on-disk diff byte-identical to the paste, 45/45 targeted re-run (44 pre-existing + 1 new incident test), canonical full suite 619/618+1/0 fail self-terminating; the foreign working-tree-only 644→755 mode diff on `bin/grim-mm.js` verified (HEAD + every sibling are 644) and normalized around the landing — commit content-only, worktree restored to 755; P2, size S |
| 100 | plans/phase-100.md | **research queue batching** — `lib/research-queue.js` `claimBatch(root, max)` claims up to N pending entries within 120s window; `bin/grim-research.js` `drainQueueBatch()` + `--batch` CLI flag (drains multiple URLs in one pass with cross-reference context). Backward compatible (single-entry `drainQueue` unchanged). From always-on agents FR-2. | ✅ **ACCEPTED (2026-11-27) — shipped `89fa3f1`**; `claimBatch` + `drainQueueBatch` + `--batch`/`--batch-max`/`--batch-window` flags; 22/22 research-queue tests green; depends on research-queue (phase 84) |
| 103 | plans/phase-103.md | **agent-set timers (FR-3)** — durable timer store (`lib/timers.js`): add/list/cancel/scan with atomic writes + single-writer mutate; CLI `grim timers add|list|cancel`; scanner `grim timer-scan` (systemd timer, 5 min) fires command + research actions; agent can schedule follow-ups ("check back in 2h"). From always-on agents FR-3. | ✅ **ACCEPTED (2026-11-29) — shipped `f94ec73`**; 22/22 tests green |
| 104 | plans/phase-104.md | **outbox (FR-1)** — paced output delivery (`lib/outbox.js`): durable message queue with states pending/delivering/delivered/silent, delayed delivery via deliverBy; CLI `grim outbox add/list/cancel`; swandive delivers to Discord every 30s (2026-12-28: the journal-only scan timer is removed, `grim outbox-scan` is read-only). From always-on agents FR-1. | ✅ **ACCEPTED (2026-11-29) — shipped `30368f9`**; 24/24 tests green |
| 105 | plans/phase-105.md | **feedback (FR-5)** — research result evaluation: `lib/feedback.js` durable store with reactions (👍👎🔄❌), idempotent per reaction; `grim research queue feedback` CLI; `list` shows emoji counts. Swandive wires Discord buttons. From always-on agents FR-5. | ✅ **ACCEPTED (2026-11-29) — shipped `2372145`**; 11/11 tests green |
| 106 | plans/phase-106.md | **dreaming pass / curation (FR-4)** — deterministic KB curation scan (`bin/grim-rest.js --curate`): finds orphans (zero-edge entities), stale entities (decay scoring: orphaned+unverified=1.0, orphaned=0.7, unverified+old=0.5, stale+old=0.3), and merge-suggestion pairs (shared tags ≥ 5 or substring + length > 20). No LLM call — pure graph scan. Human triage target: high-decay first, then orphans, then merges. Also: Swandive feedback buttons + outbox delivery wiring; deploy hooks for outbox-scan + timer-scan systemd timers. From always-on agents FR-4. | ✅ **ACCEPTED (2026-11-29) — shipped `9cd5a2b`**; deterministic scan, no test suite needed |

## Acceptance bar (mage enforces per phase)

- Success checks in the brief actually run and pass — verify, don't trust the report.
- **A test existing (or a module loading) is not acceptance — the behavior must be
  observed in its real invocation path.** For a guard/safety feature, demonstrate it
  *triggers* (e.g. the drive preflight refuses a placeholder identity), not just that its
  function is defined. (Phase 58's guard passed review while dead via a circular-dep —
  never again.)
- **Warnings in your own run are findings, not noise** — a circular-dependency /
  deprecation warning is chased before you report green.
- `git diff --stat` in **both** repos matches the brief's declared footprint exactly.
  Out-of-scope finds are **escalated, not silently committed** (no unbriefed commits).
- Moved code matches grimoire lib style (`'use strict'`, doc-block header — see
  `lib/a1111-client.js`); shims stay under ~20 lines each.
- Briefs may declare `requires: permission` in a header line; `grim mm next` will
  halt with `HALT permission` for such phases (commit locally, never push).

## Track R — qwen-code integrations (2026-11-20; extended 2026-12-12)

**Goal:** make qwen-code's Auto Mode classifier work reliably in local-first mode.

| Item | Brief | What lands | Status |
|------|-------|-----------|--------|
| jev-classifier-bridge | Jev classifier bridge — HTTP service translating OpenAI Chat Completions to Jev TypeSafe Choice (`{shouldBlock: bool, confidence}`); listens on `aid:12321` | `~/.grimoire/jev-classifier-bridge/` (index.js, translator.js, config.js, .env, package.json); systemd user service `jev-classifier.service`; log → `~/data/logs/grimoire/jev-classifier.log` | ✅ deployed 2026-11-20; stage 1 works (stage 2 classifier flow still untroubleshooted) |
| qwen proxy | `bin/qwen` (now `bin/grim-qwen`) wrapper — in-process reverse proxy with `StripImageFilter` + `FILTER_REGISTRY` that strips image blocks on the wire so text-only models don't choke (mirrors `grim-portal`); session expiry disabled (`CLAUDE_CODE_SESSION_TTL_MS=0` + `sessionExpiryEnabled: false`) | `bin/qwen` rewritten (~500 lines); `bin/grim-portal.js` session expiry fix; `deploy/setup-client.sh` stash-unwind for qwen-code worktree pulls | ✅ landed `a7d9c88` + `ca0d2fd` + `75218b0` |
| setup-client hardening | macOS + fresh-box robustness for the qwen-code client install (2026-11-16/17) | `deploy/99-lbl.conf` + `_configure_dns()` (systemd-resolved for home.lan); SSH clone URL `QwenLM/qwen-code.git`; nvm sourced so corepack is on PATH; `build.js` patched when corepack missing; cross-platform `sed -i`; skills path `plugin/skills`; `--legacy-peer-deps`; fail-fast on install/build | ✅ landed `347f4e8`…`2a796c0` (superseded by the npm install below) |
| npm install + grim-qwen | Replace the qwen-code source build with `npm install -g @qwen-code/qwen-code@latest`; rename wrapper `bin/qwen` → `bin/grim-qwen` (fixes `-h` self-spawn; finds cli.js across nvm nodes); `_ensure_node_pin` tracks nvm latest LTS; scanner units use the pinned node | `deploy/setup-client.sh`, `bin/grim-qwen`, scanner units | ✅ landed `1c0da70` + `095b041` (2026-12-09) |
| qwen tool + context fixes | Preload deferred tools (`tools.toolSearch.threshold=100`); tell qwen the real context window (n_ctx from llama-server `/props`, e.g. 256k) | `bin/grim-qwen` | ✅ landed `194acb3` + `abf54ba` (2026-12-12) |
| Qwen4 chat template | Qwen4-35B-A3B chat template (Q4_K_M/UltraDynamic) | `chat/templates/` | ✅ landed `41baa09` |

