Thorough review of the 3 calls - you picked exactly what I was hoping you'd pick: **1 native, 3-as-target / 1-as-v1, 1 lease+heartbeat inside :3663.**

Here's where the analysis held up, where it was risky, and what to watch now that it's live.

### 1. Native grim-bounty-board on KB/roadmap

**What I argued:** Adapters duplicate `roadmap + .mm + KB`, violate local-first, and add SPOF/cloud dep in hot path. Native is ~1 phase of claim/priority logic.

**Review: Correct call, for the right reason.**

You avoided the classic trap: reaching for GitHub/Forgejo for the free Kanban UI and paying for it forever with sync drift. Keeping :3663 as single writer + KB as graph was the forcing function. It also preserved mesh-lite - no new daemon to babysit.

**What I under-weighted:**
*   **UI cost.** I said "build a tiny read-only view over KB" like it's free. It's not. Humans will want that Kanban. If you don't ship `grim bounty board --web` quickly, people will recreate option 2 as a shadow board in GitHub anyway.
*   **Atomic write implementation.** I hand-waved "file lock / sqlite WAL". That's actually the whole hard part. If KB is file-based, lazy reclaim on read is not enough - you need the active sweep inside :3663 to actually write, otherwise a dead claim stays CLAIMED until someone lists.

**What to instrument now:**
*   contention on claim: 409 rate. If it's >1% you need backoff, not just retry.
*   size of KB scan on every list. If board is flat pool, you need an index on `state`.

### 2. What is a bounty vs phases + mage/minion?

**What I argued:** Target = 3 (bounty = ONE work item, phase = tag/parent, kind=phase|task|bug...), but ship v1 as 1 (bounty IS phase). That gives you zero new artifacts today and no migration later.

**Review: This was the most important call.**

If you had picked pure 1, agents can't post. If you had picked pure 2, you'd have two sources of truth: roadmap vs board. 3 with authorship rules fixes both:

*   `kind=phase` only hierophant can create -> authority intact, roadmap stays `list --kind phase --status open`
*   `kind=task|bug|chore` anyone can create -> agents can post, which was the original goal
*   `phase_tag / parent` gives you rollup without a separate epic table

**Where sprawl risk is real:**
My mitigation was "kind + author rules". You need to actually enforce it:

```
phase_tag required unless kind=chore with repo=aid?
priority required
repo required - you said mostly there, make it mandatory
size hint: S/M/L or it will be abused
```

Without that, "any grain, author's choice" becomes 200 micro-bounties that should have been one phase.

**What to watch:**
*   Are mage/minion sessions claiming `phase` or `task`? If 12 workers are all fighting over 3 big phases, you still have coarse parallelism. You want to see phase bounties getting decomposed into task bounties quickly.
*   Does `plans/phase-N.md` stay source of truth for intent, or does bounty body diverge? My model assumed phase brief = bounty body for kind=phase. Enforce link: bounty.body_path -> phase brief.

### 3. Claim held + recovered when worker vanishes

**What I argued:** 2 manual reclaim is phase-69 babysitting and doesn't scale to 12. 1 lease+heartbeat with sweep *inside* :3663, not as separate daemon. 3's watchdog behaviors are just functions inside that sweep.

**Review: Correct, and the only survivable option.**

Self-healing was non-negotiable with autonomous workers. Explicit claim would have rotted. The key insight I pushed - server owns time, worker loop tick piggybacks heartbeat - is what makes it cheap.

**What I got slightly wrong / left vague:**
*   **TTL tuning.** I said 3m beat / 10m TTL. That's right for tasks, wrong for phases. You need per-kind TTL from day one or you'll thrash long phases. 
    *   `task/bug: beat 2m / TTL 8m`
    *   `phase: beat 5m / TTL 30m`
*   **Work loss on reclaim.** I mentioned "push WIP to branch/.mm on tick" but didn't make it a requirement. It has to be: `heartbeat` should include `last_commit_sha` or `mm_checkpoint`. Otherwise reclaim = throw away 9 minutes of work.
*   **Poison handling.** I said attempt++ + note. You need a hard stop: after 3 reclaims -> `needs-human` + don't auto-return to OPEN. Otherwise a flaky bounty ping-pongs forever.

**Final state machine you should actually have:**

```
OPEN -> CLAIMED (lease {owner, expires_at, attempt, last_beat, wip_ref})
CLAIMED --heartbeat--> CLAIMED (expires_at = now+TTL)
CLAIMED --expires--> OPEN (attempt++, note "reclaimed from X") -> if attempt>=3 -> NEEDS_TRIAGE
CLAIMED --submit--> NEEDS_REVIEW
CLAIMED --release (manual + auto on lost lease 409)--> OPEN
```

And SSE must emit all transitions: `bounty:claimed`, `bounty:heartbeat`, `bounty:reclaimed`, `bounty:released`. Agents already listen to doorbell pattern - this makes stall visible.

**Overall system coherence:**

The three picks compose correctly:
1 gives you single writer + local-first store
2 gives you one work item model that can evolve
3 gives you safe concurrency on that store without a new daemon

If you had mixed e.g. 2 + 2 + 2 (GitHub adapter + fine-grained tasks + manual reclaim) you'd be babysitting cloud issues with 12 stuck claims. If you had mixed 3 + 1 + 3 (Forgejo + phase-is-bounty + watchdog daemon) you'd have a new DB, a new service, AND a new watchdog service for coarse tasks.

You chose the minimal SPOF, maximal reuse path. Next hardening is all observability: reclaim rate, 409 rate, time-in-OPEN, poison list, and that tiny web board so humans don't re-invent GitHub issues.
