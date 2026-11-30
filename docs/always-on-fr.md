# Feature Requests: Always-On Agents (Anthropic, 2024)

**Source:** `https://claude.com/resources/articles/building-always-on-agents`
**Analyzed:** 2026-11-27
**Initial dive:** swandive dive 129b2fafae39 (produced one-paragraph digest — shallow)

This article describes the technical primitives for building always-on agents.
Grimoire implements all three core primitives (event inbox, timers, durable memory)
with different tradeoffs — polling over webhooks, timers over schedulers, KB over vector memory.
**The architectural insight: Grimoire doesn't need to become an always-on agent system —
it already is one.** But the article describes specific patterns we lack.

---

## FR-1: Outbox — Paced Output Delivery

**Anthropic's pattern:** Separate database table + background dispatcher. Messages can be delivered
silently, with a delay, or deferred. Key insight: *"It's better for the agent to start quiet and
then earn more of the user's attention over time."*

**Grimoire's current state:** Swandive posts research results immediately to Discord embeds.
No pacing, no delivery queue, no "start quiet" behavior. Commons messages are fire-and-forget.

**Gap:** No output delivery primitive at all. Every result goes out the moment it's ready.

**Proposed:**
- `lib/outbox.js` — durable message queue with states: `pending → delivering → delivered` / `silent` / `deferred`
- `grim outbox add <to> <msg> [--delay Ns] [--batch]`
- Background timer drains pending messages with backoff
- Swandive results go through outbox with configurable delay (default 0 for now, can be tuned)
- Agent can mark messages as `silent` (queued but not proactively delivered) for later review

**Priority:** Low-Medium. Adds a new service with limited immediate value. But it's the right
primitive to have before we need it (when swandive starts being more autonomous).

**Phase number:** TBD (after 99)

---

## FR-2: Event Inbox Batching

**Anthropic's pattern:** Multiple incoming events are merged into a single run to optimize agent
responses. One worker, but batches incoming events coalesced during a time window.

**Grimoire's current state:** `research-queue.js` drains one entry at a time. No batching, no
coalescing. If 5 URLs land in 2 minutes, 5 separate digests run sequentially.

**Gap:** No batching mechanism. The queue is serial-per-entry, not batched-per-window.

**Proposed:**
- `lib/research-queue.js` gains a `batchWindow` (e.g., 120s)
- During the window, incoming URLs accumulate in a `batch` array
- When the window closes, a single digest runs over all batched URLs with a combined prompt
- Deduplication still operates per-URL (not per-batch)
- Configurable: `--batch 0` disables batching (current behavior)

**Priority:** Medium. Directly improves research throughput and reduces token cost per batch of URLs.
Good win. Fits Rule 13 (mechanics in code, not in prompting).

**Phase number:** TBD

---

## FR-3: Agent-Initiated Timers (The "Follow-Up" Primitive)

**Anthropic's pattern:** Two categories of timers — **user-set** (recurring schedules) and
**agent-set** (follow-ups the agent creates during its own thinking). The agent can say
"check back on this in 2 hours" and it actually happens.

**Grimoire's current state:** All timers are human-set (systemd timers, cron). The agent
cannot create its own timers. `grim commons hail` sends heartbeats but no timer events.

**Gap:** The agent has no way to schedule future work for itself. Every wake-up is
pre-programmed (poll, drain, heartbeat) — nothing agent-originated.

**Proposed:**
- `lib/timers.js` — durable timer store (`pending → firing → done`)
- `grim timers add <when> <action> [--params]` (create timer)
- `grim timers list` / `grim timers cancel <id>`
- Background timer (5-min) scans for due timers → fires action
- Actions can be: deliver to outbox, add to research queue, post to commons, run a command
- The agent uses this during research: "this topic needs follow-up in a week" → `grim timers add`

**Priority:** Medium-High. This is the biggest conceptual gap — the agent cannot be truly
proactive without self-scheduling. Combined with FR-2 (batching), it makes the research
pipeline more autonomous.

**Phase number:** TBD

---

## FR-4: The Dreaming Pass (Memory Curation)

**Anthropic's pattern:** Background "dreaming" reviews sessions to curate memories and
replace outdated entries. Not just storage — active curation.

**Grimoire's current state:** `grim rest` (Long Rest) runs nightly but does analysis, not curation.
No passive decay of old memories. No consolidation of related knowledge.
KB entities live forever unless explicitly deleted.

**Gap:** The KB is a growing collection of entities with no curation layer.
Stale entities accumulate. Related entities aren't merged.

**Proposed:**
- Extend `grim rest` with a "curation pass" that:
  - Scans entities for staleness (last updated > N days, no references)
  - Flags entities for review (not auto-delete — flag for next human session)
  - Suggests merges for similar/overlapping entities
  - Produces a curation report: N flagged, M suggested merges
- `grim rest --curate` runs only the curation pass
- Optional: gentle decay scoring (entities lose relevance over time unless referenced)

**Priority:** Low. Nice to have but not urgent. The KB is still small enough that
stale entities don't cause real problems. But it's the right pattern to have
before the KB grows to hundreds of entities.

**Phase number:** TBD

---

## FR-5: Feedback Loop — Research Result Evaluation

**Anthropic's pattern:** User replies route back into the event inbox to resume paused
sessions. User corrections feed into memory.

**Grimoire's current state:** Swandive posts research results. User can reply in Discord
but there's no structured way to evaluate, dismiss, or act on a result.
No feedback-driven behavior change.

**Gap:** No feedback channel from user to research quality. Swandive has no way to know
if a research result was useful, wrong, or needs follow-up.

**Proposed:**
- Swandive embeds include reaction buttons: 👍 useful, 👎 wrong, 🔄 follow-up, ❌ ignore
- Each reaction creates a structured message in the commons (or a new `grim research feedback` store)
- Research queue gains a `feedback` field on entries
- Long-term: swandive's diving strategy adapts based on feedback patterns (e.g., if a topic
  consistently gets 👎, reduce diving on similar topics)
- Immediate: feedback appears in `grim research queue list` as metadata

**Priority:** Medium. This is the hardest to implement (Discord button interactions require
event handlers) but also the most valuable for making swandive genuinely useful.
The immediate value is metadata on queue items; the adaptive behavior is a later enhancement.

**Phase number:** TBD

---

## Implementation Order

The phases are interdependent:

1. **FR-2 (Batching)** — no new infrastructure, just extends `research-queue.js`. Lowest risk.
2. **FR-3 (Timers)** — new `lib/timers.js`, new systemd timer. Medium risk.
3. **FR-5 (Feedback)** — Discord interaction handlers. Medium-high risk (requires Discord bot changes).
4. **FR-1 (Outbox)** — new delivery primitive. Low priority, can wait.
5. **FR-4 (Dreaming)** — curation pass on KB. Lowest priority, nice-to-have.

## Notes

- All five are **low-to-medium complexity** but add meaningful new infrastructure
- Grimoire already implements the *concepts* (inbox, timers, memory) — these add *specific
  capabilities* the article describes that we lack
- The article's core thesis ("agents need inbox + timers + memory") is already true for Grimoire
- These FRs are about **capability depth** within those primitives, not about adopting the primitives themselves
