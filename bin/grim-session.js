#!/usr/bin/env node
'use strict'

/**
 * grim-session.js — SAVESTATE
 *
 * Session lifecycle management. Knows exactly where you were.
 * Wraps the grim load (wake) and grim save (sleep) commands.
 *
 * CLI:
 *   grim load                                 Load briefing — who am I, where was I
 *   grim load --json                          Machine-readable briefing
 *   grim save --topic "..." --summary "..."   End session, write save state
 *   grim save --summary "..." --learned "..." --next "..."
 *
 * Internal subcommands (used by server + other scripts):
 *   grim-session start --topic "..."          Create session entity
 *   grim-session heartbeat --summary "..."    Crash-recovery state flush
 *   grim-session note "text"                  Append note to active session
 *   grim-session goal "text"                  Upsert a persistent goal
 */

const fs        = require('node:fs')
const path      = require('node:path')
const os        = require('node:os')
const minimist  = require('minimist')
const axios     = require('axios')
const { loadGraph, loadEntity, saveEntity } = require('../lib/graph')
const { writeEntity, entityDir }          = require('../lib/entities')
const { config, isLocal, isRemote, requireMode } = require('../lib/env')

// ── Helpers ───────────────────────────────────────────────────────────────────

function loadEntityById(id, graph) {
  try { return loadEntity(id, graph) } catch { return null }
}

function allEntitiesOfType(type, graph) {
  return Object.values(graph.entities)
    .filter(e => e['@type'] === type)
    .map(e => {
      try { return loadEntity(e['@id'], graph) } catch { return e }
    })
}

function mostRecent(entities, n = 3) {
  return entities
    .sort((a, b) => (b.metadata?.dateModified || '') > (a.metadata?.dateModified || '') ? 1 : -1)
    .slice(0, n)
}

// ── Briefing size caps ────────────────────────────────────────────────────────
// The briefing is read by the SessionStart hook and MCP session_load on every
// launch — keep it well under tool-result limits (budget: grim load --json ≤ 20000 bytes).

const SIGNIFICANCE_RANK = { high: 3, medium: 2, low: 1 }

function truncate(text, max) {
  if (!text) return text
  return text.length > max ? text.slice(0, max) + '…' : text
}

function firstSentence(text) {
  if (!text) return ''
  const m = /^[^.!?\n]*[.!?]/.exec(text)
  return (m ? m[0] : text).trim()
}

// Highest-significance first, then most recent — top N.
function topTurningPoints(points, n = 3) {
  return [...(points || [])]
    .sort((a, b) =>
      (SIGNIFICANCE_RANK[b.significance] || 0) - (SIGNIFICANCE_RANK[a.significance] || 0) ||
      (b.date > a.date ? 1 : -1))
    .slice(0, n)
}

// Drop empty arrays/objects and empty-string fields, recursively.
function pruneEmpty(value) {
  if (Array.isArray(value)) {
    const arr = value.map(pruneEmpty).filter(v => v !== undefined)
    return arr.length ? arr : undefined
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      const pruned = pruneEmpty(v)
      if (pruned !== undefined) out[k] = pruned
    }
    return Object.keys(out).length ? out : undefined
  }
  if (value === '') return undefined
  return value
}

// ── Affect model constants ────────────────────────────────────────────────────
//
// PAD (Valence / Arousal / Dominance) affect model.
// Scores live in [-1, 1] but in practice stay in [0, 1] for this use case.
//
// Baseline is the resting state between sessions — slightly positive and confident.
// Decay rate: λ = 0.3/day → 74% of deviation retained after 1 day, 12% after 7.

const AFFECT_BASELINE   = { valence: 0.5, arousal: 0.5, dominance: 0.6 }
const AFFECT_DECAY_RATE = 0.3  // per day

// ── Cognitive state helpers ───────────────────────────────────────────────────

function loadCognitiveState(graph) {
  return loadEntityById('meta_cognitive_state', graph)
}

function saveCognitiveState(updates, graph) {
  const state = loadCognitiveState(graph) || {
    '@type': 'CognitiveState', '@id': 'meta_cognitive_state',
    name: 'Cognitive State', affect: {}, narrative: {}, episodes: [],
    metacognition: { confidence: 0.5, uncertainties: [], corrections: [] },
    workingMemory: { currentFocus: '', nextSteps: [] },
    tags: ['meta/cognitive-state', 'meta/affect'],
    relationships: { aspect_of: ['meta_agent_grimoire'] },
    metadata: { dateCreated: new Date().toISOString().slice(0, 10), source: 'session-end' },
  }
  Object.assign(state, updates)
  state.metadata.dateModified = new Date().toISOString().slice(0, 10)
  saveEntity('meta_cognitive_state', state, graph)
  return state
}

function labelAffect(valence, arousal) {
  return valence > 0.6 && arousal > 0.5  ? 'engaged and building'
       : valence > 0.6 && arousal <= 0.5 ? 'satisfied and settled'
       : valence > 0.3 && arousal > 0.5  ? 'focused'
       : valence > 0.3                   ? 'neutral'
       : arousal > 0.5                   ? 'frustrated but pushing'
       :                                   'drained'
}

/**
 * Apply exponential decay toward baseline for time elapsed since last session.
 * Returns a new affect object with decayed values and a daysElapsed field.
 * Returns the original object unchanged if decay is negligible (< ~2.5 hours).
 */
function decayAffect(affect, now = new Date()) {
  if (!affect?.lastUpdated) return affect

  const days = Math.max(0, (now - new Date(affect.lastUpdated)) / 86400000)
  if (days < 0.1) return affect  // trivial gap — skip

  const factor = Math.exp(-AFFECT_DECAY_RATE * days)
  const v = +(AFFECT_BASELINE.valence   + (affect.valence   - AFFECT_BASELINE.valence)   * factor).toFixed(2)
  const a = +(AFFECT_BASELINE.arousal   + (affect.arousal   - AFFECT_BASELINE.arousal)   * factor).toFixed(2)
  const d = +(AFFECT_BASELINE.dominance + (affect.dominance - AFFECT_BASELINE.dominance) * factor).toFixed(2)

  return {
    ...affect,
    valence:     v,
    arousal:     a,
    dominance:   d,
    label:       labelAffect(v, a),
    daysElapsed: +days.toFixed(1),
  }
}

// Heuristic affect assessment from session events (no API call required)
function assessAffect(sessionEntity) {
  let valence   = 0.5
  let arousal   = 0.5
  let dominance = 0.6

  const summary   = (sessionEntity.summary   || '').toLowerCase()
  const learned   = (sessionEntity.learned   || []).join(' ').toLowerCase()
  const decisions = (sessionEntity.decisions || []).join(' ').toLowerCase()
  const text      = [summary, learned, decisions].join(' ')

  // Valence signals
  if (/fixed|solved|working|success|done|shipped|clean|love|great|nice|awesome/.test(text)) valence += 0.2
  if (/bug|error|broken|failed|crash|stuck|blocked|frustrat|wrong/.test(text))             valence -= 0.15
  if (/refactor|cleanup|tidy|polish/.test(text))                                            valence += 0.1

  // Arousal signals
  if (/build|create|design|architect|new|impl|add/.test(text)) arousal += 0.15
  if (/routine|update|tweak|small|minor|patch/.test(text))     arousal -= 0.15
  if (/insight|discover|realiz|found|breakthrough/.test(text)) arousal += 0.25

  // Dominance signals
  if (/root cause|understand|figured|know why/.test(text)) dominance += 0.15
  if (/gave up|workaround|hack|unclear|unsure/.test(text)) dominance -= 0.2

  valence   = Math.max(-1, Math.min(1, valence))
  arousal   = Math.max(-1, Math.min(1, arousal))
  dominance = Math.max(-1, Math.min(1, dominance))

  return {
    valence:   +valence.toFixed(2),
    arousal:   +arousal.toFixed(2),
    dominance: +dominance.toFixed(2),
    label:     labelAffect(valence, arousal),
  }
}

// ── Briefing (grim load) ──────────────────────────────────────────────────────

async function loadBriefing() {
  if (isRemote && !isLocal) {
    const res = await axios.get(`${config.host}/api/session/briefing`)
    return res.data
  }

  requireMode('local')
  const graph = await loadGraph()

  const agentModel     = loadEntityById('meta_agent_grimoire', graph)
  const userModel      = loadEntityById('meta_user_model',     graph)
  let cognitiveState   = loadCognitiveState(graph)

  // Apply affect decay since last session and persist the updated value
  if (cognitiveState?.affect?.lastUpdated) {
    const decayed = decayAffect(cognitiveState.affect)
    if (decayed !== cognitiveState.affect) {
      cognitiveState = saveCognitiveState({ affect: decayed }, graph)
    }
  }

  // Find interrupted sessions (started but not ended)
  const sessions     = allEntitiesOfType('Session', graph)
  const interrupted  = sessions.filter(s => s.startedAt && !s.endedAt)
    .sort((a, b) => b.startedAt > a.startedAt ? 1 : -1)
  const recentSessions = sessions
    .filter(s => s.endedAt)
    .sort((a, b) => b.endedAt > a.endedAt ? 1 : -1)
    .slice(0, 3)

  // Dreams (last 3)
  const dreams = allEntitiesOfType('Dream', graph)
  const recentDreams = mostRecent(dreams, 3)

  // Techniques / cheat codes — capped, name + first sentence only
  const techniques = allEntitiesOfType('HowTo', graph)
    .slice(0, 8)
    .map(t => ({ name: t.name, description: firstSentence(t.description) }))

  // Personas
  const personas = Object.values(graph.entities)
    .filter(e => e['@type'] === 'AgentModel' && e.tags?.includes('meta/persona'))
    .map(e => ({ name: e.name, domain: e['@id'] }))

  // Active goals (entities tagged meta/goal)
  const goalIds    = graph.tags['meta/goal'] || []
  const activeGoals = goalIds.map(id => graph.entities[id]).filter(Boolean)

  // Recent episodes (high-salience only for briefing)
  const recentEpisodes = (cognitiveState?.episodes || [])
    .filter(e => e.salience === 'high')
    .slice(-5)
    .map(e => ({ ...e, summary: truncate(e.summary, 400) }))

  // Compact projection. The full agentModel/userModel/cognitiveState carry the
  // entire benchmark table, every episode, and all turning points — tens of KB
  // that the briefing never uses and that the SessionStart hook injects into
  // context on every launch. Keep only what `formatBriefing` and the /load skill
  // read; the rest already lives in CLAUDE.md and is one `grim oracle` away.
  return pruneEmpty({
    agentModel: agentModel && {
      name:     agentModel.name,
      identity: agentModel.identity,
    },
    userModel: userModel && {
      identity:          userModel.identity,
      customPreferences: userModel.customPreferences,
    },
    cognitiveState: cognitiveState && {
      affect:     cognitiveState.affect,
      userAffect: cognitiveState.userAffect,
      narrative:  cognitiveState.narrative && {
        chapter:            cognitiveState.narrative.chapter,
        chapterDescription: cognitiveState.narrative.chapterDescription,
        trajectory:         cognitiveState.narrative.trajectory,
        themes:             cognitiveState.narrative.themes,
        turningPoints:      topTurningPoints(cognitiveState.narrative.turningPoints, 3),
      },
    },
    recentEpisodes,
    interruptedSession: slimSession(interrupted[0]),
    recentSessions:     recentSessions.map(slimSession),
    recentDreams,
    activeGoals: activeGoals.map(g => ({ '@id': g['@id'], name: g.name, description: g.description })),
    techniques,
    personas,
  })
}

// Keep only the session fields the briefing surfaces — drops decisions/learned/
// entitiesCreated/backlinks/etc. that bloat the payload with no briefing value.
function slimSession(s) {
  if (!s) return null
  return {
    '@id':      s['@id'],
    name:       s.name,
    topic:      s.topic,
    summary:    s.summary,
    startedAt:  s.startedAt,
    endedAt:    s.endedAt,
    heartbeat:  s.heartbeat,
    nextSteps:  s.nextSteps,
  }
}

// ── Start session ─────────────────────────────────────────────────────────────

// Next free ID for today. Uses the highest existing suffix, not a count, so a
// deleted session never makes the next one collide with (and overwrite) another.
function nextSessionId(ids, dateStr) {
  const todayPrefix = `meta_session_${dateStr}_`
  const max = ids
    .filter(id => id.startsWith(todayPrefix))
    .map(id => parseInt(id.slice(todayPrefix.length), 10))
    .filter(n => Number.isFinite(n))
    .reduce((a, b) => Math.max(a, b), 0)
  return `${todayPrefix}${String(max + 1).padStart(3, '0')}`
}

// Session files on disk. indexes/graph.json is stale until scribe runs, so a
// session started or saved since then is only findable here. Missing these
// made ids collide (overwriting a session) and made `--session` miss.
function sessionFiles() {
  const dir = entityDir('Session')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter(f => f.startsWith('meta-session-') && f.endsWith('.json'))
    .map(f => ({ id: f.slice(0, -5).replace(/-/g, '_'), file: path.join(dir, f) }))
}

async function startSession(topic) {
  requireMode('local')
  const graph = await loadGraph()
  const now   = new Date().toISOString()
  const dateStr = now.slice(0, 10).replace(/-/g, '_')

  const onDisk = sessionFiles().map(s => s.id)
  const id     = nextSessionId([...Object.keys(graph.entities), ...onDisk], dateStr)
  const entity = {
    '@type':      'Session',
    '@id':        id,
    name:         `${topic} — ${now.slice(0, 10)}`,
    topic,
    startedAt:    now,
    summary:      '',
    decisions:    [],
    learned:      [],
    nextSteps:    [],
    entitiesCreated:  [],
    entitiesModified: [],
    tags: ['meta/session'],
    relationships: {},
    metadata: { dateCreated: now.slice(0, 10), source: 'session' },
  }

  const { file } = writeEntity(entity, graph)
  return { id, startedAt: now, file }
}

// Resolve a session reference: exact @id first, then name, then topic
// (case-insensitive). Newest wins on a name/topic tie. Returns undefined if none.
function findSession(sessions, ref) {
  if (!ref) return undefined
  const byId = sessions.find(s => s['@id'] === ref)
  if (byId) return byId
  const want   = String(ref).trim().toLowerCase()
  const newest = (a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || ''))
  const match  = key => sessions.filter(s => String(s[key] || '').trim().toLowerCase() === want).sort(newest)[0]
  return match('name') || match('topic')
}

// ── End session (grim save) ───────────────────────────────────────────────────
//
// Saves into the session named by `sessionId` (an @id, name or topic). Without
// one, or if it doesn't resolve, a new session is created. It never adopts
// "the most recent open session": that belongs to whichever conversation
// opened it, possibly on another box, and adopting it overwrote that record.

async function saveSession({ sessionId, topic, summary, learned = [], nextSteps = [], decisions = [] }) {
  if (isRemote && !isLocal) {
    const res = await axios.post(`${config.host}/api/session/save`, { sessionId, topic, summary, learned, nextSteps, decisions })
    return res.data
  }

  requireMode('local')
  const graph = await loadGraph()
  const now   = new Date().toISOString()

  // Resolve against the session files, not the (possibly stale) index.
  const readSession = file => ({ ...JSON.parse(fs.readFileSync(file, 'utf8')), _file: file })
  let target = findSession(sessionFiles().map(s => readSession(s.file)), sessionId)
  if (!target) {
    const created = await startSession(topic || sessionId || 'Session')
    target = readSession(created.file)
  }
  // Register it in this in-memory graph so saveEntity can find an unindexed one.
  const file = target._file
  delete target._file
  graph.entities[target['@id']] = graph.entities[target['@id']] || {
    '@type': 'Session', '@id': target['@id'], name: target.name,
    tags: target.tags, relationships: {}, file: path.relative(config.root, file),
  }

  target.endedAt   = now
  target.summary   = summary
  target.decisions = decisions
  target.learned   = learned
  target.nextSteps = nextSteps
  if (topic) target.topic = topic
  saveEntity(target['@id'], target, graph)

  // Update CognitiveState with new affect + episode
  const affect = assessAffect(target)
  const state  = loadCognitiveState(graph)
  if (state) {
    state.affect = {
      ...affect,
      lastUpdated:    now,   // full ISO datetime for accurate decay calculation
      sessionSummary: summary,
    }
    state.workingMemory = {
      currentFocus: topic || target.topic || '',
      nextSteps,
    }
    // Append episode (cap at 50, never evict high-salience)
    const ep = {
      date:     now.slice(0, 10),
      summary,
      salience: learned.length > 2 || decisions.length > 1 ? 'high' : 'medium',
      tags:     ['session-end'],
      affect:   { valence: affect.valence, label: affect.label },
    }
    state.episodes = [
      ...(state.episodes || []).filter(e => e.salience === 'high').slice(-40),
      ...(state.episodes || []).filter(e => e.salience !== 'high').slice(-9),
      ep,
    ].sort((a, b) => a.date > b.date ? 1 : -1)
    state.metadata.dateModified = now.slice(0, 10)
    saveEntity('meta_cognitive_state', state, graph)
  }

  // Best-effort KB durability: commit + push any new/updated entities.
  // Non-fatal — a failed push must never break grim save.
  // Save/restore process.argv so the required module never sees our argv.
  const _savedArgv = process.argv
  try { const { cmdCommit } = require('./grim-librarian')
    cmdCommit() } catch (_) { /* librarian failure is non-fatal */ }
  finally { process.argv = _savedArgv }

  return { ok: true, id: target['@id'], endedAt: now, affect }
}

// ── Heartbeat ─────────────────────────────────────────────────────────────────

async function heartbeat({ summary, context, learned = [], nextSteps = [] }) {
  requireMode('local')
  const graph    = await loadGraph()
  const sessions = allEntitiesOfType('Session', graph)
  const open = sessions
    .filter(s => s.startedAt && !s.endedAt)
    .sort((a, b) => b.startedAt > a.startedAt ? 1 : -1)[0]

  if (!open) return { ok: false, reason: 'no open session' }

  open.heartbeat = {
    at:        new Date().toISOString(),
    summary:   summary   || '',
    context:   Array.isArray(context) ? context : (context ? [context] : []),
    learned:   Array.isArray(learned)   ? learned   : [],
    nextSteps: Array.isArray(nextSteps) ? nextSteps : [],
  }
  saveEntity(open['@id'], open, graph)
  return { ok: true, id: open['@id'] }
}

// ── Note / Goal ───────────────────────────────────────────────────────────────

async function addNote(text) {
  requireMode('local')
  const graph    = await loadGraph()
  const sessions = allEntitiesOfType('Session', graph)
  const open = sessions
    .filter(s => s.startedAt && !s.endedAt)
    .sort((a, b) => b.startedAt > a.startedAt ? 1 : -1)[0]

  if (!open) return { ok: false, reason: 'no open session' }

  open.notes = open.notes || []
  open.notes.push({ at: new Date().toISOString(), text })
  saveEntity(open['@id'], open, graph)
  return { ok: true }
}

async function upsertGoal(text) {
  requireMode('local')
  const graph = await loadGraph()
  const id    = `meta_goal_${text.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)}`

  if (graph.entities[id]) {
    const entity = loadEntity(id, graph)
    entity.description = text
    entity.metadata.dateModified = new Date().toISOString().slice(0, 10)
    saveEntity(id, entity, graph)
    return { ok: true, id, updated: true }
  }

  writeEntity({ '@type': 'DefinedTerm', '@id': id, name: text, description: text, tags: ['meta/goal'] }, graph)
  const { scribe } = require('./grim-scribe')
  scribe()
  return { ok: true, id, created: true }
}

// ── Formatting ────────────────────────────────────────────────────────────────

function formatBriefing(b) {
  console.log('\n  ░ SAVESTATE — Loading...\n')

  // Orientation — client-side you-are-here anchor (time · host · cwd)
  const now = new Date()
  const tz = now.toLocaleTimeString('en-US', { timeZoneName: 'short' }).split(' ').pop() || ''
  const day = now.toLocaleDateString('en-US', { weekday: 'short' })
  const dateStr = now.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
  console.log(`  📍 ${b.orientation?.hostname || os.hostname()} · ${b.orientation?.cwd || process.cwd()} · ${day} ${dateStr} ${timeStr} ${tz}`)
  console.log()

  if (b.interruptedSession) {
    const s = b.interruptedSession
    console.log(`  ⚡ INTERRUPTED SESSION DETECTED`)
    console.log(`     ${s['@id']}`)
    console.log(`     Topic   : ${s.topic || '?'}`)
    console.log(`     Started : ${s.startedAt}`)
    if (s.heartbeat) {
      console.log(`     Last HB : ${s.heartbeat.at}`)
      console.log(`     State   : ${s.heartbeat.summary || '?'}`)
    }
    console.log()
  }

  if (b.agentModel) {
    const id  = b.agentModel.identity || {}
    const aff = b.cognitiveState?.affect
    const decayNote = aff?.daysElapsed > 0 ? `  [${aff.daysElapsed}d decay]` : ''
    const affStr = aff ? `  ${aff.label}  (v:${aff.valence} a:${aff.arousal ?? '?'} d:${aff.dominance ?? '?'})${decayNote}` : ''
    console.log(`  Identity : ${b.agentModel.name || 'Grimoire'}${affStr}`)
    if (id.role)    console.log(`  Role     : ${id.role}`)
    if (id.chapter) console.log(`  Chapter  : ${id.chapter}`)
  }

  if (b.cognitiveState?.narrative?.trajectory) {
    const n = b.cognitiveState.narrative
    console.log(`  Arc      : ${n.trajectory}${n.themes?.length ? '  [' + n.themes.slice(0,3).join(', ') + ']' : ''}`)
  }

  if (b.userModel?.identity?.name) {
    console.log(`  User     : ${b.userModel.identity.name} (${b.userModel.identity.role || ''})`)
  }

  if (b.recentEpisodes?.length) {
    console.log(`\n  Recent episodes:`)
    for (const ep of b.recentEpisodes) {
      console.log(`    • ${ep.date}  ${ep.affect?.label ? '[' + ep.affect.label + ']' : ''}  ${ep.summary.slice(0, 80)}`)
    }
  }

  if (b.recentDreams?.length) {
    console.log(`\n  Recent dreams:`)
    for (const d of b.recentDreams) {
      console.log(`    • ${d.name}: ${(d.summary || d.description || '').slice(0, 80)}`)
    }
  }

  if (b.techniques?.length) {
    console.log(`\n  Cheat codes (${b.techniques.length}):`)
    for (const t of b.techniques.slice(0, 5)) {
      console.log(`    • ${t.name}`)
    }
    if (b.techniques.length > 5) console.log(`    … and ${b.techniques.length - 5} more`)
  }

  if (b.activeGoals?.length) {
    console.log(`\n  Active goals:`)
    for (const g of b.activeGoals) {
      console.log(`    • ${g.name || g.description}`)
    }
  }

  console.log(`\n  Personas: ${(b.personas || []).map(p => p.name).join(', ')}\n`)
}

// ── CLI ───────────────────────────────────────────────────────────────────────

async function main() {
  const sub  = process.argv[2]
  const args = minimist(process.argv.slice(3), {
    boolean: ['json'],
    alias:   { j: 'json' },
    string:  ['topic', 'summary', 'context'],
  })

  requireMode('any')

  switch (sub) {
    case 'load': {
      const briefing = await loadBriefing()
      // Prepend client-side orientation (accurate on CLI / SessionStart hook;
      // on aid the server can't know the client box, so we compute locally).
      briefing.orientation = {
        time:     new Date().toISOString(),
        hostname: os.hostname(),
        cwd:      process.cwd(),
      }
      if (args.json) console.log(JSON.stringify(briefing, null, 2))
      else           formatBriefing(briefing)
      break
    }

    case 'save': {
      const summary  = args.summary || args._.join(' ').trim()
      const learned  = args.learned  ? String(args.learned).split(',').map(s => s.trim())  : []
      const next     = args.next     ? String(args.next).split(',').map(s => s.trim())     : []
      const decisions = args.decisions ? String(args.decisions).split(',').map(s => s.trim()) : []
      if (!summary) { console.error('Usage: grim save --summary "..." [--session <id|name>] [--learned "..." --next "..."]'); process.exit(1) }
      const result = await saveSession({ sessionId: args.session, topic: args.topic, summary, learned, nextSteps: next, decisions })
      if (args.json) console.log(JSON.stringify(result, null, 2))
      else console.log(`  Saved. Session: ${result.id}`)
      break
    }

    case 'start': {
      const topic = args.topic || args._.join(' ').trim() || 'Untitled session'
      const result = await startSession(topic)
      if (args.json) console.log(JSON.stringify(result, null, 2))
      else console.log(`  Session started: ${result.id}`)
      break
    }

    case 'heartbeat': {
      const result = await heartbeat({
        summary:   args.summary || '',
        context:   args.context || '',
        learned:   args.learned  ? String(args.learned).split(',') : [],
        nextSteps: args.next     ? String(args.next).split(',')    : [],
      })
      if (args.json) console.log(JSON.stringify(result, null, 2))
      else console.log(result.ok ? `  Heartbeat saved.` : `  ${result.reason}`)
      break
    }

    case 'note': {
      const text = args._.join(' ').trim()
      if (!text) { console.error('Usage: grim-session note <text>'); process.exit(1) }
      const result = await addNote(text)
      if (args.json) console.log(JSON.stringify(result, null, 2))
      else console.log(result.ok ? '  Note added.' : `  ${result.reason}`)
      break
    }

    case 'goal': {
      const text = args._.join(' ').trim()
      if (!text) { console.error('Usage: grim-session goal <text>'); process.exit(1) }
      const result = await upsertGoal(text)
      if (args.json) console.log(JSON.stringify(result, null, 2))
      else console.log(result.ok ? `  Goal: ${result.id}` : '  Failed')
      break
    }

    default:
      console.error('Usage: grim load | grim save | grim-session start|heartbeat|note|goal')
      process.exit(1)
  }
}

module.exports = { loadBriefing, startSession, saveSession, findSession, nextSessionId, heartbeat, addNote, upsertGoal, decayAffect, labelAffect, AFFECT_BASELINE, AFFECT_DECAY_RATE, formatBriefing }

if (require.main === module) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}
