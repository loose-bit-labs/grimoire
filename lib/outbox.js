'use strict'

/**
 * lib/outbox.js — Durable message queue (FR-1, phase 104)
 *
 * Separate the agent's output from its thinking. Messages can be delivered
 * silently, with a delay, or deferred. Key insight: "It's better for the
 * agent to start quiet and then earn more of the user's attention over time."
 *
 * Uses the same discipline as research-queue + timers:
 *   - atomic temp+rename writes (a crash mid-write never leaves a torn file)
 *   - per-root single-writer mutate(): a chained promise queue
 *
 * Entry shape:
 *   { id, to, msg, state, createdAt, deliveredAt, deliverBy, attempt }
 *
 * States:
 *   pending → delivering (scan claims) → delivered (scanner marks done)
 *   pending → silent (user marks; scan ignores silent entries)
 *
 * deliverBy: absolute ISO 8601 timestamp for delayed delivery.
 *   null = deliver immediately (now).
 *   If deliverBy > now, scan skips the entry.
 *
 * attempt: delivery attempt count. Incremented on each re-claim
 *   (useful for backoff policies).
 */

const fs        = require('node:fs')
const path      = require('node:path')
const { randomBytes } = require('node:crypto')

const OUTBOX_DIRNAME = 'outbox'
const OUTBOX_FILE    = 'messages.json'
// A claim this old means the deliverer died or could not reach the destination.
const CLAIM_TTL_MS = 10 * 60e3
const MAX_ATTEMPTS = 5
const STATES = new Set(['pending', 'delivering', 'delivered', 'silent'])

function paths(root) {
  const dir = path.join(root, OUTBOX_DIRNAME)
  return {
    dir,
    file: path.join(dir, OUTBOX_FILE),
  }
}

function _readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function _atomicWrite(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2))
  fs.renameSync(tmp, file)   // atomic on same filesystem
}

function loadMessages(root) {
  return _readJson(paths(root).file, { messages: [] }).messages || []
}

// per-root serialization: a chained promise queue keyed by the store dir
const _queues = new Map()
function mutate(root, fn) {
  const key = paths(root).dir
  const prev = _queues.get(key) || Promise.resolve()
  const run = prev.then(async () => {
    const messages = loadMessages(root)
    const { messages: next, result } = await fn(messages)
    _atomicWrite(paths(root).file, { messages: next })
    return result
  })
  _queues.set(key, run.catch(() => {}))
  return run
}

function newMessage({ to, msg, deliverBy = null }) {
  if (!to || typeof to !== 'string') throw new Error('outbox: `to` (destination) is required')
  if (!msg || typeof msg !== 'string') throw new Error('outbox: `msg` is required')
  const now = new Date().toISOString()
  if (deliverBy !== null) {
    const dt = Date.parse(deliverBy)
    if (isNaN(dt)) throw new Error(`outbox: invalid deliverBy "${deliverBy}"`)
  }
  return {
    id:          randomBytes(6).toString('hex'),
    to,
    msg,
    state:       'pending',
    createdAt:   now,
    deliveredAt: null,
    deliverBy,   // null = now; ISO 8601 for delayed delivery
    attempt:     0,
  }
}

// Add a message. Returns { id }.
async function add(root, { to, msg, deliverBy = null }) {
  return mutate(root, messages => {
    const entry = newMessage({ to, msg, deliverBy })
    messages.push(entry)
    return { messages, result: { id: entry.id } }
  })
}

// List messages, optionally filtered by state.
function list(root, { state } = {}) {
  if (state !== undefined && !STATES.has(state)) {
    throw new Error(`outbox: unknown state '${state}'`)
  }
  const messages = loadMessages(root)
  return state !== undefined ? messages.filter(e => e.state === state) : messages
}

// Cancel a pending message by id. Returns true if found and cancelled.
async function cancel(root, id) {
  return mutate(root, messages => {
    const entry = messages.find(e => e.id === id)
    if (!entry) return { messages, result: false }
    if (entry.state !== 'pending') return { messages, result: false }
    entry.state = 'silent'  // cancel = mark silent (can't destroy, just hide)
    return { messages, result: true }
  })
}

function isDue(e, now = Date.now()) {
  if (e.state === 'pending') return e.deliverBy === null || Date.parse(e.deliverBy) <= now
  return e.state === 'delivering' && e.attempt < MAX_ATTEMPTS &&
    now - (Date.parse(e.claimedAt) || 0) >= CLAIM_TTL_MS
}

// Scan for pending messages whose `deliverBy ≤ now` (or null deliverBy),
// stamp as "delivering", and return them. The scan step claims messages;
// a separate executor delivers them and marks done.
// A message in "delivering" is re-claimed only once its claim is CLAIM_TTL_MS
// old, up to MAX_ATTEMPTS. Silent messages are never claimed.
// Only the process that really delivers may call this: a claim hides the
// message from everyone else.
async function scan(root, max = 5) {
  return mutate(root, messages => {
    const now = Date.now()
    const due = messages.filter(e => isDue(e, now))
    if (!due.length) return { messages, result: [] }
    // Chronological order (oldest first)
    due.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    // Claim up to max, incrementing attempt on re-claims
    let claimed = 0
    for (const entry of due) {
      if (claimed >= max) break
      entry.state = 'delivering'
      entry.attempt++
      entry.claimedAt = new Date(now).toISOString()
      claimed++
    }
    return { messages, result: due.slice(0, max).map(e => ({ ...e })) }
  })
}

// Mark a "delivering" message as delivered.
async function complete(root, id) {
  return mutate(root, messages => {
    const entry = messages.find(e => e.id === id)
    if (!entry) throw new Error(`outbox: no message ${id}`)
    if (entry.state !== 'delivering') throw new Error(`outbox: message ${id} is ${entry.state}, not delivering`)
    entry.state = 'delivered'
    entry.deliveredAt = new Date().toISOString()
    return { messages, result: { ...entry } }
  })
}

module.exports = { paths, loadMessages, mutate, add, list, cancel, isDue, scan, complete }
