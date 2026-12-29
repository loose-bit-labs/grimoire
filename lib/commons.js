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
const os = require('node:os')
const path = require('node:path')

// ── Config ────────────────────────────────────────────────────────────────

// Sessions only heartbeat when their user sends a prompt, so one long agent turn is silence.
const PRESENCE_TTL_MS = 10 * 60 * 1000    // silent this long → away
const AWAY_GRACE_MS   = 110 * 60 * 1000   // …and this much longer → dropped (unread mail is kept)
const MAIL_KEEP_MS    = 7 * 24 * 60 * 60 * 1000   // unread mail, receipts and read cursors
const MAILBOX_MAX     = 50                // unread messages per mailbox
const RING_MAX        = 500               // messages per room, ring-buffer cap
const CLAIM_TTL_MS    = 30 * 60 * 1000   // claims lapse after 30 min unless re-claimed
const PERSIST_INTERVAL = 30 * 1000         // persist to disk every 30s

// ── State ─────────────────────────────────────────────────────────────────

const presence  = new Map()   // session_id → { session_id, identity {role, name}, host, status, last_seen, ttl }
const messages  = new Map()   // room → [ { id, from, to?, room, body, at } ]
const questions = new Map()   // id → { id, from, name, body, at, status: 'open'|'closed', answers: [{from,name,body,at}] }
const claims    = new Map()   // path → { path, holder (session_id), name, note, at, expires }
const receipts  = new Map()   // `${msg id}:${to}` → { id, from, to (session_id, or handle while parked), to_name, at, read_at|null }
const handleBox = new Map()   // handle or session_id → [ mail ]  (nobody live to take it yet)
const dreams    = []          // [ { id, from, name, text, at, taken } ]  (work filed for the overnight pass)
const cursors   = new Map()   // session_id → { msg: last message id seen, question: last question id seen, at }
const doorbell  = new Map()   // session_id → [ mail ]  (unseen addressed messages: { id|null, from, name, body, at })
const sseClients = []         // active SSE writer streams (for fan-out)

let nextMsgId = 0
let nextQId = 0
let nextDreamId = 0

// ── Persistence ───────────────────────────────────────────────────────────

// Outside the KB on purpose: this is ephemeral, and the librarian commits what's in the KB.
function persistPath () {
  return process.env.GRIMOIRE_COMMONS_STATE ||
    path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'grimoire', 'commons.json')
}

let saveFailed = false   // report a broken save once, not every 30s

function saveState () {
  const file = persistPath()
  try {
    const data = {
      presence:  [...presence.values()],
      messages:  Object.fromEntries(messages),
      nextMsgId,
      questions: [...questions.values()],
      nextQId,
      dreams, nextDreamId,
      claims:    [...claims.values()],
      handleBox: Object.fromEntries(handleBox),
      doorbell:  Object.fromEntries(doorbell),
      cursors:   Object.fromEntries(cursors),
      receipts:  Object.fromEntries(receipts),
      ts: new Date().toISOString(),
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)  // atomic
    saveFailed = false
  } catch (e) {
    if (!saveFailed) console.error(`commons: cannot save state to ${file}: ${e.message} — messages will not survive a restart`)
    saveFailed = true
  }
}

function loadState () {
  const file = persistPath()
  let data
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return   // first run
    console.error(`commons: cannot load state from ${file}: ${e.message} — starting empty`)
    try { fs.renameSync(file, file + '.bad') } catch { /* unreadable either way */ }
    return
  }
  for (const p of data.presence || []) presence.set(p.session_id, p)
  for (const [room, msgs] of Object.entries(data.messages || {})) messages.set(room, msgs.slice(-RING_MAX))
  nextMsgId = data.nextMsgId || 0
  for (const q of data.questions || []) questions.set(q.id, q)
  nextQId = data.nextQId || 0
  dreams.push(...(data.dreams || []))
  nextDreamId = data.nextDreamId || 0
  for (const c of data.claims || []) claims.set(c.path, c)
  for (const [name, map] of Object.entries({ handleBox, doorbell, cursors, receipts })) {
    for (const [k, v] of Object.entries(data[name] || {})) map.set(k, v)
  }
  sweep()   // expire whatever went stale while the server was down
}

// ── Persistence loop ──────────────────────────────────────────────────────

let persistTimer = null

function startPersist () {
  if (persistTimer) return
  loadState()
  persistTimer = setInterval(() => { sweep(); saveState() }, PERSIST_INTERVAL)
  persistTimer.unref()
}

function stopPersist () {
  if (!persistTimer) return
  saveState()  // final save
  clearInterval(persistTimer)
  persistTimer = null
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

  collectParked(session_id, entry.identity.name)
  collectParked(session_id, session_id)
}

// Mail that arrived while nobody was home goes to the first session to turn up for it
function collectParked (session_id, key) {
  for (const m of handleBox.get(key) || []) {
    deliver(doorbell, session_id, m)
    moveReceipt(m.id, key, session_id)
  }
  handleBox.delete(key)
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
  // Unread mail waits for whoever next joins under that handle, unless a live twin owns the
  // handle — then it waits for this session itself.
  const name = entry.identity.name
  const key = [...presence.values()].some(p => p.identity.name === name) ? session_id : name
  for (const m of doorbell.get(session_id) || []) {
    deliver(handleBox, key, m)
    moveReceipt(m.id, session_id, key)
  }
  doorbell.delete(session_id)
  return true
}

function snapshot () {
  return [...presence.values()]
}

function sweep () {
  sweepClaims()
  const now = Date.now()
  for (const box of [handleBox, doorbell]) {
    for (const [k, mail] of box) {
      const fresh = mail.filter(m => now - m.at < MAIL_KEEP_MS)
      if (fresh.length) box.set(k, fresh); else box.delete(k)
    }
  }
  for (const map of [receipts, cursors]) for (const [k, v] of map) if (now - v.at >= MAIL_KEEP_MS) map.delete(k)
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
    if (r.from === from && (matches.has(r.to) || r.to_name === to)) out.push({ id: r.id, to: r.to, at: r.at, read: r.read_at !== null, read_at: r.read_at })
  }
  return out.slice(-20)
}


function postMessage (from, body, to, room = 'tavern', crew, name) {
  const id = ++nextMsgId
  const msg = { id, from, name, body, room, at: Date.now() }
  if (to) msg.to = to
  if (crew) msg.crew = crew

  // Append to room ring-buffer
  if (!messages.has(room)) messages.set(room, [])
  const roomMsgs = messages.get(room)
  roomMsgs.push(msg)
  if (roomMsgs.length > RING_MAX) {
    roomMsgs.splice(0, roomMsgs.length - RING_MAX)
  }

  // If addressed, deliver to every matching instance's own doorbell
  let reach = null
  if (to || crew) {
    const mail = { id, from, name, body, at: msg.at }
    const sids = resolveRecipients(to, crew, from)
    for (const sid of sids) {
      deliver(doorbell, sid, mail)
      receipts.set(`${id}:${sid}`, { id, from, to: sid, to_name: presence.get(sid).identity.name, at: msg.at, read_at: null })
    }
    const parked = !!to && !crew && !sids.length
    if (parked) {
      deliver(handleBox, to, mail)
      receipts.set(`${id}:${to}`, { id, from, to, to_name: to, at: msg.at, read_at: null })
    }
    reach = { delivered: sids.length, parked }
  }

  // Broadcast via SSE
  broadcastSSE('commons:message', msg)

  return reach ? { ...msg, ...reach } : msg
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
const CHAT_ROOM = 'tavern'
const FIRST_NEWS_WINDOW_MS = 24 * 60 * 60 * 1000   // a new session sees the last day's posts…
const FIRST_NEWS_MAX = 5                            // …capped, so it isn't flooded
const NEWS_MAX = 20                                 // cap for a session that has been away

function deliver (box, key, mail) {
  if (!box.has(key)) box.set(key, [])
  const list = box.get(key)
  list.push(mail)
  if (list.length > MAILBOX_MAX) list.splice(0, list.length - MAILBOX_MAX)
}

function moveReceipt (id, from, to) {
  const r = receipts.get(`${id}:${from}`)
  if (!r || from === to) return
  receipts.delete(`${id}:${from}`)
  receipts.set(`${id}:${to}`, { ...r, to })
}

// System mail (answers, claim requests) — no message id, so it can't touch a real message's receipt
function pushDoorbell (to, from, body, name) {
  deliver(presence.has(to) ? doorbell : handleBox, to, { id: null, from, name, body, at: Date.now() })
}

function postNotice (from, body, name) {
  return postMessage(from, body, null, NOTICE_ROOM, null, name)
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
  if (q.from !== from) pushDoorbell(q.from, from, `answer to Q${q.id} ("${q.body.slice(0, 60)}"): ${body}`, name)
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

// One call, one consistent read: directed mail (cleared), new notices, new room chat and new
// open questions from others. Cursors advance, so each item is announced once per session.
// With an identity it also counts as a hail, so mail parked for the handle arrives.
function getNews (session_id, identity, host) {
  if (identity) register(session_id, identity, host)
  else collectParked(session_id, session_id)
  const cur = cursors.get(session_id)
  const now = Date.now()

  const unseen = (room) => {
    const fresh = (messages.get(room) || []).filter(m => m.from !== session_id && !m.to && !m.crew &&
      (cur ? m.id > cur.msg : now - m.at < FIRST_NEWS_WINDOW_MS))
    const shown = fresh.slice(-(cur ? NEWS_MAX : FIRST_NEWS_MAX))
    return { shown, skipped: fresh.length - shown.length }
  }
  const notices = unseen(NOTICE_ROOM)
  const chat = unseen(CHAT_ROOM)
  const qs = listQuestions('open').filter(q => q.from !== session_id && q.id > (cur ? cur.question : 0))

  cursors.set(session_id, { msg: nextMsgId, question: nextQId, at: now })
  return { mail: clearDoorbell(session_id), notices: notices.shown, chat: chat.shown, skipped: notices.skipped + chat.skipped, questions: qs }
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
    pushDoorbell(held.holder, session_id, `wants ${p} — you hold the claim${note ? ' (' + note + ')' : ''}`, name)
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
  // Config
  PRESENCE_TTL_MS, AWAY_GRACE_MS, RING_MAX,
}
