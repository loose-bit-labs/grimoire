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
const PERSIST_INTERVAL = 30 * 1000         // persist to disk every 30s

// ── State ─────────────────────────────────────────────────────────────────

const presence  = new Map()   // session_id → { session_id, identity {role, name}, host, status, last_seen, ttl }
const messages  = new Map()   // room → [ { id, from, to?, room, body, at } ]
const doorbell  = new Map()   // session_id → [ { id, from, body, at } ]  (unseen addressed messages)
const sseClients = []         // active SSE writer streams (for fan-out)

let nextMsgId = 0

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
  } catch { /* clean slate — no state file yet */ }
}

// ── Persistence loop ──────────────────────────────────────────────────────

let persistTimer = null

function startPersist (root) {
  if (persistTimer) return
  // Load existing state first
  loadState(root)
  persistTimer = setInterval(() => saveState(root), PERSIST_INTERVAL)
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

function postMessage (from, body, to, room = 'tavern') {
  const id = ++nextMsgId
  const msg = { id, from, body, room, at: Date.now() }

  // Append to room ring-buffer
  if (!messages.has(room)) messages.set(room, [])
  const roomMsgs = messages.get(room)
  roomMsgs.push(msg)
  if (roomMsgs.length > RING_MAX) {
    roomMsgs.splice(0, roomMsgs.length - RING_MAX)
  }

  // If addressed, push to recipient's doorbell
  if (to) {
    if (!doorbell.has(to)) doorbell.set(to, [])
    const bell = doorbell.get(to)
    bell.push({ id, from, body, at: msg.at })
    // Trim doorbell too
    if (bell.length > 50) bell.splice(0, bell.length - 50)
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
  doorbell.delete(session_id)
  return bell || []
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
  // SSE
  addSSEClient, broadcastSSE,
  // Persistence
  startPersist, stopPersist, saveState, loadState, persistPath,
  // CLI helpers
  resolveSessionId, resolveIdentity, resolveHost,
  // Config
  PRESENCE_TTL_MS, AWAY_GRACE_MS, RING_MAX,
}
