# Bounty Surface Monitor — Design Spec

**Date:** 2026-11-20 · **Authority:** hierophant + user · **Repo:** grimoire · **Status:** design, pre-plan

## 1. Purpose

The Bounty Surface Monitor scans an attack surface (domain tree) over time, detects **meaningful changes** — new subdomains, new tech stacks, new ports, configuration shifts — and presents the user with a **structured opportunity brief**: scored findings, each with a suggested action and time estimate, plus a "do something else" escape hatch.

This is not a flat report. It is a **choice menu** that preserves user agency at every turn.

## 2. Core decisions (locked)

1. **Propose, don't command.** The monitor never says "you should do X." It says "here are options, ranked and scored; pick one, or pick your own." Every brief ends with "do something else."

2. **Brief format is structured choices, not a flat report.** Each finding gets:
   - Priority tier (`[HIGH]`, `[MEDIUM]`, `[LOW]`)
   - Score (`0.0–10.0`)
   - What was found
   - Tech context
   - KB context (prior related findings)
   - Suggested action
   - Time estimate

3. **"Do something else" is always an option.** The brief always ends with an escape hatch that lets the user type any URL/target and immediately research it. This turns the interaction into a choice menu, not a read-only report.

4. **Discord-native delivery.** The brief is delivered as an interactive Discord message (embed + buttons), not as raw text. The "do something else" option is a button that triggers inline input mode.

5. **Scanner/research/KB stays separate.** This spec covers only the **UX/interaction layer**. The scanner, research engine, and KB are existing systems that feed data into the monitor — they are not changed by this spec.

## 3. The opportunity brief format

After scanning and researching, the bounty monitor produces an **opportunity brief** structured as:

```
[ATTACHMENT: embed]
Title: "Bounty Surface Monitor — Scan Complete"
Description: "Found 3 meaningful changes on your surfaces."

[EMBED FIELD GROUP: individual findings]

Finding 1
  Tier: [HIGH]
  Target: newbountyscope.example.com/api/v2/graphql
  Found: GraphQL endpoint on new subdomain with API v2 versioning
  Tech: Node.js + Express, no rate limiting headers detected
  KB context: Found 3 prior auth bypasses in similar GraphQL endpoints
  Score: 8.2/10
  Suggested action: Dive deeper — GraphQL introspection + auth checks
  Time: ~15 min research effort

Finding 2
  Tier: [MEDIUM]
  Target: shop.example.com changed CMS from v3 to v4
  Tech: WordPress 6.4 → 6.5, two new plugins detected
  KB context: WordPress 6.5 has known CVEs (not patched in this version)
  Score: 5.7/10
  Suggested action: CVE scan + plugin enumeration
  Time: ~30 min research effort

Finding 3
  Tier: [LOW]
  Target: example.com added port 3000 (Node.js debug interface)
  Score: 2.1/10
  Suggested action: Low priority — maybe skip
  Time: ~5 min

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
💡 DO SOMETHING ELSE
Choose your own target — I'll research it instead
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

### Field rules

- **Tier** is derived from the score: `[HIGH]` for score >= 7.0, `[MEDIUM]` for 4.0–6.9, `[LOW]` for < 4.0.
- **Score** is a 0.0–10.0 number combining: surface novelty, tech risk indicators, KB overlap with prior findings.
- **Suggested action** is a single imperative sentence. Never a paragraph. Always actionable.
- **Time** is a rough estimate: ~5 min for surface-level check, ~15 min for deeper research, ~30+ min for multi-step investigation.
- **KB context** is only included if the KB has related prior findings. If no KB context, omit the line entirely.
- **Findings below score 2.0** are omitted from the brief (noise filter). They may be logged in KB but never shown to the user.

### Thresholds

- **Minimum findings to send brief:** 1 (if at least 1 finding scores >= 2.0, send brief; if all findings are < 2.0, skip the brief and log to KB silently).
- **Maximum findings shown:** 5. If more than 5 findings qualify, show the top 5 by score and add a note: "... and N more logged to KB."
- **No findings at all:** brief is NOT sent. The scan cycle completes silently.

## 4. "Do something else" pattern

### The escape hatch

Every brief ends with the "do something else" option. This is the critical user-agency element.

**How it works:**

1. The brief is delivered as a Discord message with reply buttons: `[Dive #1] [Dive #2] [Dive #3] [Do something else ->]`
2. Clicking `[Dive #1]` (or any numbered dive button) starts a swandive dive on that specific target.
3. Clicking `[Do something else ->]` does NOT start a dive immediately. Instead, it sends a follow-up message to the user: `"What target should I research? (paste a URL or domain)"` — this puts the interaction into inline input mode for that channel/session.
4. When the user types a URL or domain in response, the system immediately initiates a swandive dive on that target (the same flow as when a user drops a URL in swandive).

### Interaction flow

```
User: drops example.com in swandive
System: [runs scan cycle, researches it, returns findings]

Later: bounty monitor finishes its periodic scan cycle
System: [sends opportunity brief with buttons]
        [Dive #1] [Dive #2] [Dive #3] [Do something else ->]

User clicks [Dive #1]:
System: starts a swandive dive on newbountyscope.example.com/api/v2/graphql
        (same flow as user-dropped URL)

User clicks [Do something else ->]:
System: "What target should I research? (paste a URL or domain)"
User types: "test.example.com"
System: starts a swandive dive on test.example.com
```

### Why two levels for "do something else"

Clicking a dive button is a **commit** — the system starts researching immediately. Clicking "do something else" is an **invitation to choose** — it asks the user what they want instead. This separation preserves the "propose, don't command" principle: the system offers its own choices, but if the user wants something different, the flow pauses and asks.

## 5. Discord interaction model

### Message structure

The brief is delivered as a **Discord embed message** with **action buttons** (ReplyButton component, not SlashCommandButton — it appears inline under the message and returns the user to the same channel).

**Buttons:**
- Up to 5 numbered buttons: `[1] Dive here`, `[2] Dive here`, etc. (each maps to the top finding's target URL)
- `[Do something else]` — always present, always as the last button
- Button count cap: 5 buttons max per Discord's limit. If more than 4 findings, the 5th button becomes `[Do something else]` (last finding hidden) or the brief text includes all findings but buttons only cover top 4.

**Fallback if buttons fail:** If the Discord client doesn't support reply buttons (web UI limitations, etc.), the brief is sent as plain text with a clear instruction: `Reply with the number of the finding you want to dive into, or type a URL to research something else.`

### Channel delivery

- **Same channel as trigger.** The brief is sent to the same Discord channel where the scan was triggered (or if periodic, the default bounty channel).
- **Default bounty channel:** a configurable channel in the monitor's config (typically the channel where swandive drops are most active). Resolved via `lib/env.js` → `lbl-config.json` (same resolution as swandive).
- **Per-channel preference:** the brief respects any per-channel channel overrides if the user has configured them (future feature, not in v1).

### Timing

- **Every scan cycle:** a brief is produced after each scan cycle completes. Whether it's delivered depends on the threshold rules (§3.2).
- **Scan cycle trigger:** the scan cycle runs on a configurable interval (systemd timer or loop). Default: every 4 hours. Configurable via deploy config.
- **Cooldown:** if a brief was already delivered within the last 2 hours, skip this cycle's delivery (don't spam). This is separate from the scan itself — the scan still runs and updates KB, but no brief is sent.
- **Only on meaningful findings:** if fewer than 1 finding scores >= 2.0, no brief is sent.

### Brief delivery rules

| Condition | Action |
|-----------|--------|
| 0 qualifying findings | Silent scan complete. KB updated. No message. |
| 1-5 qualifying findings | Send brief with buttons. |
| 6+ qualifying findings | Send brief with top 5 findings + "... and N more logged to KB." |
| Brief sent < 2 hours ago | Skip delivery. Scan data still logged. |

## 6. "Do something else" triggers a swandive dive

When the user triggers a "do something else" dive, the flow is:

1. **Input capture:** The system captures the user's text response in the channel context.
2. **URL parsing:** Parse the input as a URL or domain. If it's a bare domain, prepend `https://`. If it contains a path, use it.
3. **URL dedup:** Check if this URL was recently scanned (within 24 hours). If so, skip and tell the user: `"Already scanned this yesterday — no meaningful changes expected. Want me to dig deeper on one of the earlier findings instead?"`
4. **Swandive dive:** Initiate a full research cycle on the target — same flow as when the user drops a URL in swandive. This means:
   - Crawl the URL
   - Extract entities (GLiNER + Rebel)
   - Vectorize and update KB
   - Return findings to the user
5. **Return to brief state:** After the dive completes, the system returns to the "what else?" state, offering to dive into another finding from the original brief, or suggesting another "do something else."

### Context retention

The brief's context (all original findings, scores, and suggested actions) is retained in the session state during a "do something else" dive. After the dive completes, the user can:
- Return to the brief: `"Back to the bounty brief"` — shows the original findings again
- Continue "do something else": the system asks for the next target
- End the cycle: `"Done scanning"` — closes the session

## 7. Integration with existing systems

### Scanner (unchanged)
The scanner continues to scan surfaces (subdomains, ports, tech fingerprinting). It produces change records that feed into the brief producer.

### Research engine (unchanged)
The research engine continues to research URLs and extract entities. The brief's "Dive N" buttons trigger the same research pipeline.

### KB (unchanged)
Findings and scan results are logged to KB regardless of whether a brief is sent. Silent scans (no qualifying findings) still update KB.

### Swandive (unchanged code, shared flow)
The "do something else" dive uses the existing swandive research pipeline — no new code there, just a new trigger mechanism.

## 8. Scoring model (design note, not implementation)

The score (0.0–10.0) combines:
- **Surface novelty (0–4):** How new/unexpected is this finding? New subdomain = high, version bump = low.
- **Tech risk indicators (0–3):** Does the tech stack suggest attack surface? GraphQL without rate limits = high, static HTML = low.
- **KB overlap (0–3):** How relevant is this to prior findings? If KB has 3 prior auth bypasses on GraphQL endpoints, this finding gets higher score.

This is a **design-level scoring model** — exact weights and thresholds are implementation details that belong in the plan, not the spec.

## 9. Out of scope / do NOT

- No changes to scanner, research engine, or KB schema (covered by other specs).
- No "do something else" on non-Discord platforms (v1 is Discord-only).
- No multi-language briefs (v1 is English-only).
- No automated research (the user must choose; the system never acts without input).
- No "auto-dive" — even high-score findings require user click to start research.
- No brief editing or reshaping — the brief is generated and delivered as-is.

## 10. v1 scope / cut line

**In:**
- Brief producer (transforms scan findings → formatted opportunity brief)
- Discord delivery (embed + reply buttons)
- "Do something else" interaction flow (button → prompt → swandive dive)
- Threshold logic (min findings, max findings, cooldown, silent mode)
- Score calculation (novelty + tech risk + KB overlap)

**Fast-follow (not v1):**
- Non-Discord delivery (Slack, terminal)
- Auto-dive on critical findings (score >= 9.0)
- Multi-language support
- Per-user brief preferences
- Brief history (previous briefs, can revisit)
- "Mark as done" / "skip this" buttons on findings

## 11. Failure modes

| Failure | Recovery |
|---------|----------|
| Discord bot unavailable | Brief logged to KB. User notified in next session. |
| Button interaction timeout (3 min) | Button becomes inert. User can still type a URL manually. |
| "Do something else" input is not a URL | Ask for clarification: `"I don't recognize that as a URL. Try pasting a full URL or domain."` |
| URL is unreachable | Swandive dive reports "unreachable" — brief remains available for other findings. |
| Brief cooldown active | Scan data still logged. User can trigger ad-hoc scan on any finding. |
