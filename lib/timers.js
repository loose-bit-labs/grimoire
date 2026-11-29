'use strict'

/**
 * lib/timers.js — Durable agent-set timer store (FR-3, phase 103)
 *
 * The agent has no way to schedule future work for itself. All timers are
 * human-set (systemd, cron). This store owns the state on disk under
 * <GRIMOIRE_ROOT>/timers/ so the agent can create timers that actually fire
 * later, even if the current session dies.
 *
 * Uses the same discipline as research-queue:
 *   - atomic temp+rename writes (a crash mid-write never leaves a torn file)
 *   - per-root single-writer mutate(): a chained promise queue, so concurrent
 *     adds + the scan worker never lose an update
 *
 * Entry shape:
 *   { id, when, action, params, status, createdAt, firedAt, result }
 *
 * Actions (v1):
 *   "command"  → params.command (string): shell command to run
 *   "research" → params.drop    (string): URL or term to enqueue in research queue
 *
 * Status transitions:
 *   pending → firing  (scan claims it)
 *   firing  → done    (action executes, or error)
 *   pending → cancelled (user cancels before fire)
 */

const fs        = require('node:fs')
const path      = require('node:path')
const { randomBytes } = require('node:crypto')

const TIMER_DIRNAME = 'timers'
const TIMER_FILE    = 'timers.json'
const ACTIONS = new Set(['command', 'research'])
const STATUSES = new Set(['pending', 'firing', 'done', 'cancelled'])

function paths(root) {
  const dir = path.join(root, TIMER_DIRNAME)
  return {
    dir,
    file: path.join(dir, TIMER_FILE),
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

function loadTimers(root) {
  return _readJson(paths(root).file, { timers: [] }).timers || []
}

// per-root serialization: a chained promise queue keyed by the store dir
const _queues = new Map()
function mutate(root, fn) {
  const key = paths(root).dir
  const prev = _queues.get(key) || Promise.resolve()
  const run = prev.then(async () => {
    const timers = loadTimers(root)
    const { timers: next, result } = await fn(timers)
    _atomicWrite(paths(root).file, { timers: next })
    return result
  })
  _queues.set(key, run.catch(() => {}))
  return run
}

function newTimer({ when, action, params }) {
  if (!when || typeof when !== 'string') throw new Error('timers: `when` (ISO timestamp) is required')
  if (!action || !ACTIONS.has(action)) throw new Error(`timers: action must be one of ${[...ACTIONS].join(', ')}`)
  if (typeof params !== 'object' || params === null) throw new Error('timers: params must be an object')
  const now = new Date().toISOString()
  // Validate the `when` is a parseable timestamp
  const whenTime = Date.parse(when)
  if (isNaN(whenTime)) throw new Error(`timers: invalid timestamp "${when}"`)
  return {
    id:        randomBytes(6).toString('hex'),
    when,
    action,
    params,
    status:    'pending',
    createdAt: now,
    firedAt:   null,
    result:    null,
  }
}

// Add a timer. Returns { id }.
async function add(root, { when, action, params }) {
  return mutate(root, timers => {
    const entry = newTimer({ when, action, params })
    timers.push(entry)
    return { timers, result: { id: entry.id } }
  })
}

// List timers, optionally filtered by status.
function list(root, { status } = {}) {
  if (status !== undefined && !STATUSES.has(status)) {
    throw new Error(`timers: unknown status '${status}'`)
  }
  const timers = loadTimers(root)
  return status !== undefined ? timers.filter(e => e.status === status) : timers
}

// Cancel a pending timer by id. Returns true if found and cancelled.
async function cancel(root, id) {
  return mutate(root, timers => {
    const entry = timers.find(e => e.id === id)
    if (!entry) return { timers, result: false }
    if (entry.status !== 'pending') return { timers, result: false }
    entry.status = 'cancelled'
    return { timers, result: true }
  })
}

// Scan for due timers — find all pending timers whose `when ≤ now`, stamp as
// "firing", and return them. The scan step claims the timers; a separate
// executor runs the action and marks done. This two-phase approach (scan +
// execute) ensures the timer store doesn't block on slow actions.
// A timer already in "firing" status is NOT re-claimed (crash-safe: if the
// scanner died mid-execution, the next scan re-claims it for at-least-once).
async function scan(root) {
  return mutate(root, timers => {
    const now = Date.now()
    const due = timers.filter(e =>
      e.status === 'pending' && Date.parse(e.when) <= now
    )
    if (!due.length) return { timers, result: [] }
    // Chronological order (oldest first)
    due.sort((a, b) => a.when.localeCompare(b.when))
    for (const entry of due) {
      entry.status = 'firing'
    }
    return { timers, result: due.map(e => ({ ...e })) }
  })
}

// Mark a "firing" timer as done. Called by the executor after action runs.
async function complete(root, id, { result = null }) {
  return mutate(root, timers => {
    const entry = timers.find(e => e.id === id)
    if (!entry) throw new Error(`timers: no timer ${id}`)
    if (entry.status !== 'firing') throw new Error(`timers: timer ${id} is ${entry.status}, not firing`)
    entry.status = 'done'
    entry.firedAt = new Date().toISOString()
    entry.result = String(result).slice(0, 1024)  // cap result at 1KB
    return { timers, result: { ...entry } }
  })
}

// Mark a "firing" timer as errored.
async function error(root, id, { message = 'unknown error' }) {
  return mutate(root, timers => {
    const entry = timers.find(e => e.id === id)
    if (!entry) throw new Error(`timers: no timer ${id}`)
    if (entry.status !== 'firing') throw new Error(`timers: timer ${id} is ${entry.status}, not firing`)
    entry.status = 'done'
    entry.firedAt = new Date().toISOString()
    entry.result = `ERROR: ${String(message).slice(0, 1024)}`
    return { timers, result: { ...entry } }
  })
}

module.exports = { paths, loadTimers, mutate, add, list, cancel, scan, complete, error }
