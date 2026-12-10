#!/usr/bin/env node
'use strict'

/**
 * commons — The Commons inter-session presence + message channel.
 *
 * In-memory store + periodic disk persistence. Two primitives:
 *  1. Presence registry — sessions register, heartbeat, TTL-expire → away → dropped
 *  2. Message channel — POST broadcast or addressed messages, SSE fan-out, doorbell
 *
 * Single-writer (grim-server). No new dependency (file store).
 * Not the KB — ephemeral, ring-buffered, not committed.
 */

const fs = require('node:fs')
const path = require('node:path')

// ── Config ────────────────────────────────────────────────────────────────

const PRESENCE_TTL_MS = 5 * 60 * 1000     // 5 min heartbeat TTL
const AWAY_GRACE_MS   = 2 * 60 * 1000     // 2 min grace after TTL before dropping
const RING_MAX        = 500               // messages per room, ring-buffer cap
const CLAIM_TTL_MS    = 30 * 60 * 1000   // claims lapse after 30 min unless re-claimed
const PERSIST_INTERVAL = 30 * 1000         // persist to disk every 30s

// ── State ─────────────────────────────────────────────────────────────────

const presence  = new Map()   // session_id → { session_id, identity {role, name}, host, status, last_seen, ttl }
const messages  = new Map()   // room → [ { id, from, to?, room, body, at } ]
const questions = new Map()   // id → { id, from, name, body, at, status: 'open'|'closed', answers: [{from,name,body,at}] }
const claims    = new Map()   // path → { path, holder (session_id), name, note, at, expires }
const receipts  = new Map()   // msg id → { id, from, to (session_id), name, at, read_at|null }
const handleBox = new Map()   // handle → [ { id, from, name, body, at } ]  (mail for a handle with no live instance yet)
const dreams    = []          // [ { id, from, name, text, at, taken } ]  (work filed for the overnight pass)
const cursors   = new Map()   // session_id → { notice: lastNoticeId, question: lastQuestionId }
const doorbell  = new Map()   // session_id → [ { id, from, body, at } ]  (unseen addressed messages)
const sseClients = []         // active SSE writer streams (for fan-out)

let nextMsgId = 0
let nextQId = 0
let nextDreamId = 0

// ── Persistence ───────────────────────────────────────────────────────────

function persistPath (root) {
  return path.join(root, 'lib', '.commons-state.json')
}

function saveState (root) {
  try {
    const data = {
      presence:   [...presence.values()],
      messages:   Object.fromEntries(messages),  // Map → plain obj for JSON
      nextMsgId,
      questions: [...questions.values()],
      nextQId,
      dreams, nextDreamId,
      claims: [...claims.values()],
      handleBox: Object.fromEntries(handleBox),
      ts: new Date().toISOString(),
    }
    const tmp = persistPath(root) + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(data))
    fs.renameSync(tmp, persistPath(root))  // atomic
  } catch { /* non-fatal — in-memory is authoritative */ }
}

function loadState (root) {
  try {
    const raw = fs.readFileSync(persistPath(root), 'utf8')
    const data = JSON.parse(raw)
    if (data.presence) {
      for (const p of data.presence) {
        if (Date.now() - new Date(p.last_seen).getTime() < PRESENCE_TTL_MS * 2) {
          presence.set(p.session_id, p)
        }
      }
    }
    if (data.messages) {
      for (const [room, msgs] of Object.entries(data.messages)) {
        // Keep only last RING_MAX messages per room
        messages.set(room, msgs.slice(-RING_MAX))
      }
    }
    nextMsgId = data.nextMsgId || 0
    for (const q of data.questions || []) questions.set(q.id, q)
    nextQId = data.nextQId || 0
    for (const d of data.dreams || []) dreams.push(d)
    nextDreamId = data.nextDreamId || 0
    for (const c of data.claims || []) claims.set(c.path, c)
    for (const [h, box] of Object.entries(data.handleBox || {})) handleBox.set(h, box)
  } catch { /* clean slate — no state file yet */ }
}

// ── Persistence loop ──────────────────────────────────────────────────────

let persistTimer = null

function startPersist (root) {
  if (persistTimer) return
  // Load existing state first
  loadState(root)
  persistTimer = setInterval(() => { sweep(); saveState(root) }, PERSIST_INTERVAL)   // sweep: expire stale presence + claims
}

function stopPersist () {
  if (persistTimer) {
    saveState(root)  // final save
    clearInterval(persistTimer)
    persistTimer = null
  }
}

// ── Presence ──────────────────────────────────────────────────────────────

function register (session_id, identity, host, ttl = PRESENCE_TTL_MS) {
  const now = Date.now()
  const prev = presence.get(session_id)
  const isUpdate = prev && prev.status !== 'gone'

  const entry = {
    session_id,
    identity: { role: identity.role || 'session', name: identity.name || session_id.slice(0, 8) },
    crew: identity.crew || (prev ? prev.crew : '') || '',
    focus: identity.focus !== undefined ? String(identity.focus).slice(0, 200) : (prev ? prev.focus : '') || '',
    host: host || 'unknown',
    status: 'here',
    last_seen: now,
    ttl,
  }

  // If this is an update (not first join), fire update event
  if (isUpdate) {
    firePresence('update', entry)
  } else {
    firePresence('join', entry)
  }

  presence.set(session_id, entry)

  // Mail addressed to this handle while nobody was home: each instance gets its own copy
  const parked = handleBox.get(entry.identity.name)
  if (parked && parked.length) {
    for (const m of parked) pushDoorbell(session_id, m.from, m.body, m.id, m.name)
    handleBox.delete(entry.identity.name)
  }
}

function heartbeat (session_id) {
  const entry = presence.get(session_id)
  if (!entry) return false
  entry.last_seen = Date.now()
  entry.status = 'here'
  firePresence('update', entry)
  return true
}

function dropPresence (session_id) {
  const entry = presence.get(session_id)
  if (!entry) return false
  const prev = entry.status
  presence.delete(session_id)
  if (prev !== 'gone') {
    firePresence('leave', entry)
  }
  // Clear doorbell for this session (they're gone)
  doorbell.delete(session_id)
  return true
}

function snapshot () {
  return [...presence.values()]
}

function sweep () {
  sweepClaims()
  const now = Date.now()
  for (const [id, entry] of presence) {
    if (entry.status === 'gone') continue
    const age = now - entry.last_seen
    if (age > PRESENCE_TTL_MS + AWAY_GRACE_MS) {
      dropPresence(id)
    } else if (age > PRESENCE_TTL_MS && entry.status === 'here') {
      entry.status = 'away'
      firePresence('update', entry)
    }
  }
}

// ── Messages ──────────────────────────────────────────────────────────────

// `to` may be an instance (session_id) or a handle (identity.name — every live instance
// under it gets its own copy, so read-state stays per-instance). `crew` fans out to a group.
function resolveRecipients (to, crew, from) {
  const out = new Set()
  for (const p of presence.values()) {
    if (p.status === 'gone') continue
    if (to && (p.session_id === to || p.identity.name === to)) out.add(p.session_id)
    if (crew && p.crew === crew && p.session_id !== from) out.add(p.session_id)
  }
  return [...out]
}

// Non-destructive: look at someone's unread mail without marking anything read
function peek (who) {
  const ids = new Set()
  for (const p of presence.values()) if (p.session_id === who || p.identity.name === who) ids.add(p.session_id)
  if (!ids.size) ids.add(who)
  const out = []
  for (const sid of ids) for (const m of (doorbell.get(sid) || [])) out.push({ ...m, to: sid })
  for (const m of (handleBox.get(who) || [])) out.push({ ...m, to: who, parked: true })
  return out
}

// Did my messages reach <to> (instance or handle), and have they been read?
function delivered (from, to) {
  const matches = new Set([to])
  for (const p of presence.values()) if (p.identity.name === to) matches.add(p.session_id)
  const out = []
  for (const r of receipts.values()) {
    if (r.from === from && matches.has(r.to)) out.push({ id: r.id, to: r.to, at: r.at, read: r.read_at !== null, read_at: r.read_at })
  }
  return out.slice(-20)
}


function postMessage (from, body, to, room = 'tavern', crew, name) {
  const id = ++nextMsgId
  const msg = { id, from, body, room, at: Date.now() }

  // Append to room ring-buffer
  if (!messages.has(room)) messages.set(room, [])
  const roomMsgs = messages.get(room)
  roomMsgs.push(msg)
  if (roomMsgs.length > RING_MAX) {
    roomMsgs.splice(0, roomMsgs.length - RING_MAX)
  }

  // If addressed, deliver to every matching instance's own doorbell
  if (to || crew) {
    for (const sid of resolveRecipients(to, crew, from)) {
      pushDoorbell(sid, from, body, id, name)
      receipts.set(`${id}:${sid}`, { id, from, to: sid, at: msg.at, read_at: null })
    }
    if (to && !crew && !presence.has(to) && ![...presence.values()].some(p => p.identity.name === to)) {
      // Nobody live under that handle: park it; the next instance to join under it receives it
      pushDoorbell(to, from, body, id, name)   // also works for a not-yet-registered session id
      if (!handleBox.has(to)) handleBox.set(to, [])
      const box = handleBox.get(to)
      box.push({ id, from, name, body, at: msg.at })
      if (box.length > 50) box.splice(0, box.length - 50)
      receipts.set(`${id}:${to}`, { id, from, to, at: msg.at, read_at: null })
    }
  }

  // Broadcast via SSE
  broadcastSSE('commons:message', msg)

  return msg
}

function getHistory (room = 'tavern', since, limit = 50) {
  const msgs = messages.get(room) || []
  let out = msgs
  if (since) {
    out = out.filter(m => m.at > Number(since))
  }
  return out.slice(-limit)
}

function getDoorbell (session_id) {
  return doorbell.get(session_id) || []
}

function clearDoorbell (session_id) {
  const bell = doorbell.get(session_id)
  for (const m of bell || []) {
    const r = receipts.get(`${m.id}:${session_id}`)
    if (r && !r.read_at) r.read_at = Date.now()
  }
  doorbell.delete(session_id)
  return bell || []
}

// ── Notices (broadcast feed with per-session read cursor) ─────────────────

const NOTICE_ROOM = 'notices'
const FIRST_NEWS_WINDOW_MS = 24 * 60 * 60 * 1000   // a new session sees the last day's notices…
const FIRST_NEWS_MAX = 5                            // …capped, so it isn't flooded

function pushDoorbell (to, from, body, id, name) {
  if (!doorbell.has(to)) doorbell.set(to, [])
  const bell = doorbell.get(to)
  bell.push({ id, from, name, body, at: Date.now() })
  if (bell.length > 50) bell.splice(0, bell.length - 50)
}

function postNotice (from, body, name) {
  const msg = postMessage(from, body, null, NOTICE_ROOM)
  if (name) msg.name = name
  return msg
}

// ── Open questions (any session can answer; the asker is notified) ────────

function askQuestion (from, body, name) {
  const id = ++nextQId
  const q = { id, from, name: name || from, body, at: Date.now(), status: 'open', answers: [] }
  questions.set(id, q)
  broadcastSSE('commons:question', q)
  return q
}

function listQuestions (status = 'open') {
  return [...questions.values()].filter(q => status === 'all' || q.status === status)
}

function answerQuestion (id, from, body, name) {
  const q = questions.get(Number(id))
  if (!q) return null
  q.answers.push({ from, name: name || from, body, at: Date.now() })
  if (q.from !== from) pushDoorbell(q.from, from, `answer to Q${q.id} ("${q.body.slice(0, 60)}"): ${body}`, q.id, name)
  broadcastSSE('commons:answer', { id: q.id, answer: q.answers[q.answers.length - 1] })
  return q
}

function closeQuestion (id, by) {
  const q = questions.get(Number(id))
  if (!q) return null
  q.status = 'closed'
  q.closed_by = by
  return q
}

// One call, one consistent read: directed mail (cleared), new notices, new open
// questions from others. Cursors advance, so each item is announced once per session.
function getNews (session_id) {
  const cur = cursors.get(session_id) || {}
  const first = cur.notice === undefined
  const now = Date.now()

  let notices = (messages.get(NOTICE_ROOM) || []).filter(m => m.from !== session_id && (first ? now - m.at < FIRST_NEWS_WINDOW_MS : m.id > cur.notice))
  if (first) notices = notices.slice(-FIRST_NEWS_MAX)
  const lastNotice = (messages.get(NOTICE_ROOM) || []).reduce((mx, m) => Math.max(mx, m.id), cur.notice || 0)

  const qs = listQuestions('open').filter(q => q.from !== session_id && q.id > (cur.question || 0))
  const lastQ = [...questions.values()].reduce((mx, q) => Math.max(mx, q.id), cur.question || 0)

  cursors.set(session_id, { notice: lastNotice, question: lastQ })
  return { mail: clearDoorbell(session_id), notices, questions: qs }
}

// ── Claims (advisory path locks; lapse after 30 min unless refreshed) ─────

function sweepClaims () {
  const now = Date.now()
  for (const [p, c] of claims) if (c.expires <= now) claims.delete(p)
}

// ok:true → yours (new or refreshed). ok:false → held by someone else, who is messaged.
function claim (p, session_id, name, note) {
  sweepClaims()
  const held = claims.get(p)
  const now = Date.now()
  if (held && held.holder !== session_id) {
    pushDoorbell(held.holder, session_id, `wants ${p} — you hold the claim${note ? ' (' + note + ')' : ''}`, 0, name)
    return { ok: false, holder: { session_id: held.holder, name: held.name, note: held.note, expires: held.expires } }
  }
  const c = { path: p, holder: session_id, name: name || session_id, note: note || '', at: held ? held.at : now, expires: now + CLAIM_TTL_MS }
  claims.set(p, c)
  return { ok: true, claim: c }
}

function release (p, session_id) {
  const held = claims.get(p)
  if (!held) return { ok: true, released: false }
  if (held.holder !== session_id) return { ok: false, holder: { session_id: held.holder, name: held.name } }
  claims.delete(p)
  return { ok: true, released: true }
}

function listClaims () {
  sweepClaims()
  return [...claims.values()]
}

// ── Dreams (work filed for the overnight Long Rest) ───────────────────────

function fileDream (from, text, name) {
  const d = { id: ++nextDreamId, from, name: name || from, text, at: Date.now(), taken: false }
  dreams.push(d)
  if (dreams.length > 200) dreams.splice(0, dreams.length - 200)
  return d
}

function listDreams (all) {
  return dreams.filter(d => all || !d.taken)
}

// The Long Rest calls this: returns untaken topics and marks them taken
function takeDreams () {
  const out = dreams.filter(d => !d.taken)
  for (const d of out) d.taken = true
  return out
}

// ── SSE fan-out ───────────────────────────────────────────────────────────

function broadcastSSE (event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of sseClients) {
    try {
      res.write(payload)
    } catch { /* client disconnected */ }
  }
}

function firePresence (event, entry) {
  broadcastSSE(`presence:${event}`, entry)
}

// ── SSE connection ────────────────────────────────────────────────────────

function addSSEClient (res) {
  sseClients.push(res)
  // Send a welcome message with current snapshot
  res.write(`event: commons:ready\ndata: {"status":"connected"}\n\n`)
  return () => {
    const idx = sseClients.indexOf(res)
    if (idx >= 0) sseClients.splice(idx, 1)
  }
}

// ── CLI helpers ───────────────────────────────────────────────────────────

/** Resolve the session ID from env (same pattern as grim mm --session). */
function resolveSessionId () {
  return process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SID || 'unknown-' + process.pid
}

/** Resolve session identity from env. */
function resolveIdentity () {
  return {
    role: process.env.CLAUDE_CODE_ROLE || process.env.GRIMOIRE_ROLE || 'session',
    name: process.env.CLAUDE_CODE_USER || process.env.GRIMOIRE_NAME || 'session',
  }
}

/** Resolve the host (kingdom) — use this box's hostname. */
function resolveHost () {
  return process.env.GRIMOIRE_HOST || require('node:os').hostname() || 'unknown'
}

// ── Exports ───────────────────────────────────────────────────────────────

module.exports = {
  // Presence
  register, heartbeat, dropPresence, snapshot, sweep,
  // Messages
  postMessage, getHistory, getDoorbell, clearDoorbell,
  // Notices / questions / news
  peek, delivered, claim, release, listClaims, fileDream, listDreams, takeDreams,
  postNotice, askQuestion, listQuestions, answerQuestion, closeQuestion, getNews,
  // SSE
  addSSEClient, broadcastSSE,
  // Persistence
  startPersist, stopPersist, saveState, loadState, persistPath,
  // CLI helpers
  resolveSessionId, resolveIdentity, resolveHost,
  // Config
  PRESENCE_TTL_MS, AWAY_GRACE_MS, RING_MAX,
}
