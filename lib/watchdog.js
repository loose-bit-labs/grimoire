'use strict'

/**
 * lib/watchdog.js — decides what is broken and what to say about it.
 *
 * Pure logic, no IO: bin/grim-watchdog.js gathers the facts and sends the result.
 * Counts are kept over a rolling hour so slow trouble (one crash every few
 * minutes, one error every 30s) is caught as well as a tight loop.
 */

const HOUR = 3600e3

const DEFAULTS = {
  restartsPerHour: 3,
  errorsPerHour:   30,
  maxLogMb:        500,
  remindHours:     24,
}

/** Append a sample and drop those older than an hour. */
function addSample(samples = [], t, n) {
  const kept = samples.filter(s => t - s.t < HOUR)
  if (n > 0) kept.push({ t, n })
  return kept
}

const total = samples => samples.reduce((sum, s) => sum + s.n, 0)

/** Growth of a counter. A smaller value means it was reset, so all of it is new. */
function delta(previous, current) {
  if (previous === undefined) return 0
  return current >= previous ? current - previous : current
}

/**
 * units: [{ name, active, restarts }]   logs: [{ name, sizeMb, newErrors }]
 * Returns { issues: { key: text }, state } where state carries the counters.
 */
function evaluate({ units, logs }, state = {}, now = Date.now(), options = {}) {
  const o = { ...DEFAULTS, ...options }
  const issues = {}
  const next = { units: {}, logs: {}, open: state.open || {} }

  for (const u of units) {
    const old = state.units?.[u.name] || {}
    const samples = addSample(old.samples, now, delta(old.restarts, u.restarts))
    next.units[u.name] = { restarts: u.restarts, samples }
    if (u.active === 'failed') {
      issues[`unit:${u.name}`] = `${u.name} has failed and is not running`
    } else if (total(samples) >= o.restartsPerHour) {
      issues[`unit:${u.name}`] = `${u.name} keeps crashing: ${total(samples)} restarts in the last hour`
    }
  }

  for (const l of logs) {
    const samples = addSample(state.logs?.[l.name]?.samples, now, l.newErrors)
    next.logs[l.name] = { samples }
    if (total(samples) >= o.errorsPerHour) {
      issues[`errors:${l.name}`] = `${l.name}: ${total(samples)} errors logged in the last hour`
    }
    if (l.sizeMb >= o.maxLogMb) {
      issues[`size:${l.name}`] = `${l.name} has grown to ${Math.round(l.sizeMb)} MB`
    }
  }
  return { issues, state: next }
}

/** Compare with what was already reported. message is null when there is nothing to say. */
function report(issues, open = {}, now = Date.now(), options = {}) {
  const { remindHours } = { ...DEFAULTS, ...options }
  const nextOpen = {}
  const lines = []
  for (const [key, text] of Object.entries(issues)) {
    const known = open[key]
    const due = !known || now - known.sentAt >= remindHours * HOUR
    if (due) lines.push(`${known ? '🔁 still broken: ' : '🔴 '}${text}`)
    nextOpen[key] = { text, since: known?.since ?? now, sentAt: due ? now : known.sentAt }
  }
  for (const [key, known] of Object.entries(open)) {
    if (!(key in issues)) lines.push(`🟢 cleared: ${known.text}`)
  }
  return { open: nextOpen, message: lines.length ? lines.join('\n') : null }
}

module.exports = { DEFAULTS, addSample, delta, evaluate, report }
