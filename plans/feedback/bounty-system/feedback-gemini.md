# Local AI Agent Architecture Review: grim-bounty-board

An architectural blueprint and system specification for orchestrating local-first LLM coding agents using `grim-bounty-board`, `grim-server :3663`, and KB roadmap integration.

---

## 1. Executive Summary & Selected Architecture

To coordinate autonomous local coding agents (**Mage & Minion** sessions) without external cloud dependencies or heavy database daemons, the following three core architectural choices have been locked in:

1. **System Topology — Native Build (`grim-bounty-board` on KB/roadmap):** Bounties are anchored directly into the Knowledge Base graph and roadmap store. The control plane operates as a lightweight server (`grim-server :3663`) with an SSE doorbell ("news pattern") for event broadcasts.
2. **Task Granularity — Coarse Phase Bounties (Bounty = Phase Brief):** The unit of work is an entire phase brief (`plans/phase-N.md`). Micro-task coordination is handled internally within worker loops rather than exposed as external lock objects.
3. **Fault Tolerance & Recovery — Lease with TTL + Heartbeat:** Claims are leased with automatic expiration (`expires_at`). Active workers issue periodic heartbeats during execution loop ticks. Abandoned or crashed claims passively return to the pool.

---

## 2. High-Level System Architecture Diagram

```
                             ┌───────────────────────────────────┐
                             │    Hierophant / Human Planning    │
                             └─────────────────┬─────────────────┘
                                               │
                                      (Phase Brief Creation)
                                               │
                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ KB Graph & Roadmap Store (Single Source of Truth)                                       │
│                                                                                         │
│  plans/phase-01.md ──┐                                                                  │
│  plans/phase-02.md ──┼──► [ OPEN BOUNTY POOL ]                                           │
│  plans/phase-03.md ──┘                                                                  │
└──────────────────────────────────────────────┬──────────────────────────────────────────┘
                                               │
                                      (Atomic Claim & Lease)
                                               │
                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ grim-server :3663 (Local Control Plane & State Machine)                                 │
│                                                                                         │
│  • Single Server-Side Clock & Lock Manager                                              │
│  • SSE Doorbell ("News" Broadcast for Worker Wakeups)                                   │
│  • TTL Expiration Watcher (5–6 min TTL, 2 min Heartbeat Window)                         │
└──────────────────────┬───────────────────────────────────────────────────┬──────────────┘
                       │                                                   │
               (SSE Event Broadcast)                                 (Heartbeat / Submit)
                       │                                                   │
                       ▼                                                   ▲
┌──────────────────────────────────────────────┐   ┌───────────────────────┴──────────────┐
│ Worker Swarm Node A                          │   │ Worker Swarm Node B                  │
│                                              │   │                                      │
│  ┌────────────────────────────────────────┐  │   │  ┌────────────────────────────────┐  │
│  │ Mage Session (Strategy & Coordination) │  │   │  │ Mage Session (Strategy)           │  │
│  └───────────────────┬────────────────────┘  │   │  └────────────────┬───────────────┘  │
│                      │                       │   │                   │                  │
│                      ▼                       │   │                   ▼                  │
│  ┌────────────────────────────────────────┐  │   │  ┌────────────────────────────────┐  │
│  │ Minion Workers (Execution & Testing)   │  │   │  │ Minion Workers (Execution)      │  │
│  └────────────────────────────────────────┘  │   │  └────────────────────────────────┘  │
└──────────────────────────────────────────────┘   └──────────────────────────────────────┘
```

---

## 3. Core Architectural Pillars

### 3.1 Local-First & Zero-Overhead Integration
* **Single Source of Truth:** Bounties map 1:1 to phase briefs stored as markdown files within the KB graph (`plans/phase-N.md`). There are no external database engines (PostgreSQL/SQLite daemons) or external cloud trackers (GitHub Issues) in the critical path.
* **Lightweight Control Plane (`grim-server :3663`):** Provides a single atomic writer for claims, status updates, and leases.
* **SSE Doorbell Transport:** Serves a Server-Sent Events (SSE) stream. Workers remain dormant until a doorbell ping notifies them of newly available bounties, eliminating polling overhead across parallel execution threads.

### 3.2 Task Granularity Aligned with LLM Capabilities
* **1 Bounty = 1 Phase Brief:** High-capacity agent setups (Mage/Minion orchestrations) operate best given complete architectural context rather than fragmented micro-tasks.
* **Hierophant Authority:** Planning and brief generation remain top-down functions of the Hierophant or human operator.
* **Internal Swarm Execution:** A **Mage** session claims the phase bounty, generates lower-level execution plans for local **Minion** workers, runs verification tests, and submits the finished phase back to the system.

### 3.3 Passive Self-Healing via TTL Leases
* **Lease Mechanics:** Claiming a bounty issues a lease bound to a single server-side clock (`expires_at = NOW() + TTL`).
* **Heartbeat Protocol:** Active workers issue a heartbeat call to `grim-server` during loop ticks or sub-step transitions to renew their active lease.
* **Crash Recovery:** If an agent process crashes, encounters an unhandled exception, or hangs in an infinite loop, the server automatically reclaims the bounty when `expires_at` passes.
* **Stall Mitigation:** Bounties track an incrementing `attempts_count`. After 3 failed or abandoned attempts, the bounty transitions to `STALLED` / `NEEDS-REVIEW` to prevent endless retry loops on broken tasks.

---

## 4. Parameter Tuning Guidelines

| Metric / Parameter | Recommended Value | Description / Rationale |
| :--- | :--- | :--- |
| **Heartbeat Interval** | `2 minutes` | Sent automatically during loop transitions or step completion calls. |
| **Lease TTL** | `5–6 minutes` | Allows up to 2–3 missed heartbeats during heavy LLM generation or long test runs. |
| **Max Retry Limit** | `3 attempts` | Bounties reaching max attempts transition to `STALLED` / `NEEDS-REVIEW`. |
| **Server Port** | `:3663` | Dedicated local control plane daemon (`grim-server`). |

---

## 5. Operational State Machine

```
  ┌───────────┐         claim         ┌───────────┐
  │ UNCLAIMED ├──────────────────────►│  CLAIMED  │
  └─────▲─────┘                       └─────┬─────┘
        │                                   │
        │ lease expired / crash             │ submit
        │ (attempts < 3)                    │
        │                                   ▼
  ┌─────┴─────┐     rejected          ┌───────────┐
  │  RECLAIM  │◄──────────────────────┤   NEEDS   │
  └───────────┘                       │  REVIEW   │
        │                             └─────┬─────┘
        │ attempts >= 3                     │
        ▼                                   │ approved
  ┌───────────┐                             ▼
  │  STALLED  │                       ┌───────────┐
  └───────────┘                       │  CLOSED   │
                                      └───────────┘
```

| State | Transition Event | Trigger / Condition |
| :--- | :--- | :--- |
| `UNCLAIMED` | `grim bounty claim <id>` | Worker claims an open phase brief. |
| `CLAIMED` | `grim bounty heartbeat <id>` | Worker ticks loop and renews lease TTL. |
| `CLAIMED` | `grim bounty submit <id>` | Worker finishes execution and requests review. |
| `CLAIMED` | `Lease Expiration` | Lease expires without heartbeat. Returns to `UNCLAIMED` (`attempts++`). |
| `NEEDS-REVIEW` | `grim bounty review <id> pass` | Reviewer approves output; transitions to `CLOSED`. |
| `NEEDS-REVIEW` | `grim bounty review <id> fail` | Reviewer rejects output; returns to pool or `STALLED`. |

---

## 6. Detailed CLI Specification

### 6.1 `grim bounty list`
Lists all bounties in the KB roadmap along with their current lock states, owners, and lease expiration times.
```bash
grim bounty list [--status <unclaimed|claimed|needs-review>] [--format json]
```

### 6.2 `grim bounty claim`
Atomically claims an unclaimed bounty and issues a lease for the requesting worker node.
```bash
grim bounty claim <bounty_id> --owner <worker_id> [--ttl <seconds>]
```

### 6.3 `grim bounty heartbeat`
Extends the `expires_at` timestamp of an actively claimed lease. Must be invoked periodically by worker threads.
```bash
grim bounty heartbeat <bounty_id> --owner <worker_id>
```

### 6.4 `grim bounty submit`
Transitions a bounty from `CLAIMED` to `NEEDS-REVIEW`, attaching execution output logs and git commit references.
```bash
grim bounty submit <bounty_id> --owner <worker_id> --summary "Completed Phase 01 implementation"
```

### 6.5 `grim bounty review`
Evaluates a submitted bounty. Accepts or rejects the completion state.
```bash
grim bounty review <bounty_id> --verdict <pass|fail> --feedback "Tests pass, clean integration."
```

---

## 7. Next Implementation Steps

1. **`grim-server :3663` Implementation:** Build the lightweight HTTP server handling atomic JSON state persistence, TTL timers, and SSE streaming.
2. **CLI Client Subcommands:** Implement `grim bounty` subcommands interfacing with `:3663`.
3. **Mage Execution Loop Integration:** Wrap worker execution loops with background heartbeat dispatchers.
