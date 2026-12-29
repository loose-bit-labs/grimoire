'use strict'
const { test } = require('node:test')
const assert = require('node:assert')
const W = require('../lib/watchdog')

const MIN = 60e3
const run = (seq, state = {}) => {
  let out
  for (const [t, facts] of seq) {
    out = W.evaluate({ units: [], logs: [], ...facts }, state, t)
    state = out.state
  }
  return out
}
const unit = (restarts, active = 'active') => ({ units: [{ name: 'x', active, restarts }] })
const log = (newErrors, sizeMb = 1) => ({ logs: [{ name: 'x.log', newErrors, sizeMb }] })

test('a large restart count from before the first check is not news', () => {
  assert.deepStrictEqual(run([[0, unit(900000)]]).issues, {})
})
test('slow crashing is caught: one restart per check', () => {
  const { issues } = run([[0, unit(5)], [5 * MIN, unit(6)], [10 * MIN, unit(7)], [15 * MIN, unit(8)]])
  assert.match(issues['unit:x'], /3 restarts/)
})
test('restarts older than an hour are forgotten', () => {
  assert.deepStrictEqual(run([[0, unit(0)], [5 * MIN, unit(9)], [70 * MIN, unit(9)]]).issues, {})
})
test('a reset counter counts from zero', () => {
  assert.strictEqual(W.delta(100, 2), 2)
})
test('failed unit is reported at once', () => {
  assert.match(run([[0, unit(0, 'failed')]]).issues['unit:x'], /failed/)
})
test('a service that stays up but errors every 30s is caught', () => {
  const { issues } = run([0, 5, 10, 15].map(m => [m * MIN, log(10)]))
  assert.match(issues['errors:x.log'], /40 errors/)
})
test('runaway log size', () => {
  assert.ok(run([[0, log(0, 600)]]).issues['size:x.log'])
})
test('report: once, then daily, then cleared', () => {
  const issues = { a: 'a broke' }
  const first = W.report(issues, {}, 0)
  assert.match(first.message, /🔴 a broke/)
  const quiet = W.report(issues, first.open, 5 * MIN)
  assert.strictEqual(quiet.message, null)
  assert.match(W.report(issues, quiet.open, 24 * 60 * MIN).message, /still broken/)
  assert.match(W.report({}, quiet.open, 10 * MIN).message, /cleared: a broke/)
})
