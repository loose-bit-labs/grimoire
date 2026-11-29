'use strict'

/**
 * lib/feedback.js — Durable research result feedback store (FR-5, phase 105)
 *
 * Users react to research results (👍 useful, 👎 wrong, 🔄 follow-up, ❌ ignore).
 * Feedback is stored durably and surfaced on research queue entries.
 *
 * Uses the same discipline as research-queue:
 *   - atomic temp+rename writes
 *   - per-root single-writer mutate() queue
 *
 * Entry shape:
 *   { id, entryId, reaction, comment, createdAt }
 *
 * Reactions:
 *   thumbsup   — 👍 useful
 *   thumbsdown — 👎 wrong
 *   followup   — 🔄 needs follow-up
 *   ignore     — ❌ irrelevant
 */

const fs        = require('node:fs')
const path      = require('node:path')
const { randomBytes } = require('node:crypto')

const FEEDBACK_DIRNAME = 'feedback'
const FEEDBACK_FILE    = 'entries.json'
const REACTIONS = new Set(['thumbsup', 'thumbsdown', 'followup', 'ignore'])

function paths(root) {
  const dir = path.join(root, FEEDBACK_DIRNAME)
  return {
    dir,
    file: path.join(dir, FEEDBACK_FILE),
  }
}

function _readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function _atomicWrite(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2))
  fs.renameSync(tmp, file)
}

function loadFeedback(root) {
  return _readJson(paths(root).file, { feedback: [] }).feedback || []
}

const _queues = new Map()
function mutate(root, fn) {
  const key = paths(root).dir
  const prev = _queues.get(key) || Promise.resolve()
  const run = prev.then(async () => {
    const feedback = loadFeedback(root)
    const { feedback: next, result } = await fn(feedback)
    _atomicWrite(paths(root).file, { feedback: next })
    return result
  })
  _queues.set(key, run.catch(() => {}))
  return run
}

function newFeedback({ entryId, reaction, comment = null }) {
  if (!entryId || typeof entryId !== 'string') throw new Error('feedback: `entryId` is required')
  if (!reaction || !REACTIONS.has(reaction)) throw new Error(`feedback: reaction must be one of ${[...REACTIONS].join(', ')}`)
  return {
    id:        randomBytes(6).toString('hex'),
    entryId,
    reaction,
    comment,
    createdAt: new Date().toISOString(),
  }
}

// Add feedback. Returns { id }. Rejects duplicate reaction on same entryId.
async function add(root, { entryId, reaction, comment = null }) {
  return mutate(root, feedback => {
    // Check for duplicate reaction on same entryId
    const dup = feedback.find(f => f.entryId === entryId && f.reaction === reaction)
    if (dup) return { feedback, result: { id: dup.id, duplicate: true } }
    const entry = newFeedback({ entryId, reaction, comment })
    feedback.push(entry)
    return { feedback, result: { id: entry.id, duplicate: false } }
  })
}

// List feedback entries, optionally filtered by entryId.
function list(root, { entryId } = {}) {
  const feedback = loadFeedback(root)
  return entryId !== undefined ? feedback.filter(e => e.entryId === entryId) : feedback
}

// Aggregate feedback counts for an entryId.
function count(root, entryId) {
  const feedback = loadFeedback(root)
  const counts = { thumbsup: 0, thumbsdown: 0, followup: 0, ignore: 0 }
  for (const f of feedback) {
    if (f.entryId === entryId) {
      counts[f.reaction]++
    }
  }
  return counts
}

module.exports = { paths, loadFeedback, mutate, add, list, count, REACTIONS }
