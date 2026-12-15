'use strict'
const { test } = require('node:test')
const assert   = require('node:assert/strict')
const { decayAffect, labelAffect, AFFECT_BASELINE, AFFECT_DECAY_RATE } = require('../bin/grim-session')

// ── labelAffect ───────────────────────────────────────────────────────────────

test('labelAffect: high valence + high arousal → engaged and building', () => {
  assert.equal(labelAffect(0.8, 0.7), 'engaged and building')
})

test('labelAffect: high valence + low arousal → satisfied and settled', () => {
  assert.equal(labelAffect(0.8, 0.3), 'satisfied and settled')
})

test('labelAffect: mid valence + high arousal → focused', () => {
  assert.equal(labelAffect(0.5, 0.7), 'focused')
})

test('labelAffect: mid valence + low arousal → neutral', () => {
  assert.equal(labelAffect(0.5, 0.3), 'neutral')
})

test('labelAffect: low valence + high arousal → frustrated but pushing', () => {
  assert.equal(labelAffect(0.1, 0.7), 'frustrated but pushing')
})

test('labelAffect: low valence + low arousal → drained', () => {
  assert.equal(labelAffect(0.1, 0.2), 'drained')
})

// ── decayAffect ───────────────────────────────────────────────────────────────

function makeAffect(v, a, d, daysAgo) {
  const date = new Date(Date.now() - daysAgo * 86400000)
  return { valence: v, arousal: a, dominance: d, label: labelAffect(v, a), lastUpdated: date.toISOString() }
}

test('decayAffect: returns unchanged affect when no lastUpdated', () => {
  const affect = { valence: 0.9, arousal: 0.8, dominance: 0.7 }
  assert.equal(decayAffect(affect), affect)
})

test('decayAffect: returns unchanged affect for trivial gap (< 0.1 days)', () => {
  // Use full ISO datetime so elapsed time is genuinely ~0 seconds
  const affect = { valence: 0.9, arousal: 0.8, dominance: 0.7, lastUpdated: new Date().toISOString() }
  const result = decayAffect(affect, new Date())
  assert.equal(result, affect)
})

test('decayAffect: moves values toward baseline after 1 day', () => {
  const affect = makeAffect(0.9, 0.8, 0.9, 1)
  const result = decayAffect(affect)
  // Values should be closer to baseline than original
  assert.ok(result.valence   < affect.valence,   'valence should decrease toward baseline')
  assert.ok(result.valence   > AFFECT_BASELINE.valence, 'valence should not overshoot baseline')
  assert.ok(result.arousal   < affect.arousal,   'arousal should decrease toward baseline')
  assert.ok(result.dominance < affect.dominance, 'dominance should decrease toward baseline')
})

test('decayAffect: decays negative affect toward baseline too', () => {
  const affect = makeAffect(0.1, 0.2, 0.3, 1)
  const result = decayAffect(affect)
  // Negative affect (below baseline) should increase toward baseline
  assert.ok(result.valence   > affect.valence,   'low valence should increase toward baseline')
  assert.ok(result.arousal   > affect.arousal,   'low arousal should increase toward baseline')
  assert.ok(result.valence   < AFFECT_BASELINE.valence, 'should not overshoot baseline')
})

test('decayAffect: near-baseline after 7 days (< 12% deviation retained)', () => {
  const affect = makeAffect(0.9, 0.9, 0.9, 7)
  const result = decayAffect(affect)
  const expectedFactor = Math.exp(-AFFECT_DECAY_RATE * 7)  // ~0.12
  const expectedValence = AFFECT_BASELINE.valence + (0.9 - AFFECT_BASELINE.valence) * expectedFactor
  assert.ok(Math.abs(result.valence - expectedValence) < 0.02)
})

test('decayAffect: exactly at baseline stays at baseline', () => {
  const affect = makeAffect(
    AFFECT_BASELINE.valence,
    AFFECT_BASELINE.arousal,
    AFFECT_BASELINE.dominance,
    5
  )
  const result = decayAffect(affect)
  assert.equal(result.valence,   AFFECT_BASELINE.valence)
  assert.equal(result.arousal,   AFFECT_BASELINE.arousal)
  assert.equal(result.dominance, AFFECT_BASELINE.dominance)
})

test('decayAffect: includes daysElapsed in result', () => {
  const affect = makeAffect(0.8, 0.7, 0.8, 3)
  const result = decayAffect(affect)
  assert.ok(result.daysElapsed > 0, 'daysElapsed should be positive')
  assert.ok(result.daysElapsed < 4, 'daysElapsed should be ~3 days')
})

test('decayAffect: recalculates label after decay', () => {
  // Start engaged, decay enough to drop into neutral territory
  const affect = makeAffect(0.65, 0.55, 0.7, 14)
  const result = decayAffect(affect)
  // After 14 days, ~1.5% of deviation remains — should be near baseline = neutral
  assert.equal(result.label, labelAffect(result.valence, result.arousal))
})

test('decayAffect: preserves lastUpdated (does not advance to now)', () => {
  const affect = makeAffect(0.8, 0.7, 0.8, 3)
  const result = decayAffect(affect)
  assert.equal(result.lastUpdated, affect.lastUpdated)
})

// ── findSession / nextSessionId (save must target by id/name, never hijack) ──

const { findSession, nextSessionId } = require('../bin/grim-session')

test('findSession: matches @id, then name, then topic (case-insensitive)', () => {
  const s = [
    { '@id': 'meta_session_2026_11_22_001', name: 'DeepBCI 3 — 2026-11-22', topic: 'DeepBCI 3', startedAt: '2026-11-22T02:00:00Z' },
    { '@id': 'meta_session_2026_11_22_002', name: 'Trackball — 2026-11-22', topic: 'Trackball', startedAt: '2026-11-22T15:00:00Z' },
  ]
  assert.equal(findSession(s, 'meta_session_2026_11_22_002')['@id'], 'meta_session_2026_11_22_002')
  assert.equal(findSession(s, 'deepbci 3 — 2026-11-22')['@id'], 'meta_session_2026_11_22_001')
  assert.equal(findSession(s, 'TRACKBALL')['@id'], 'meta_session_2026_11_22_002')
})

test('findSession: no ref or no match returns undefined (no open-session fallback)', () => {
  const s = [{ '@id': 'meta_session_2026_11_22_001', topic: 'open one', startedAt: '2026-11-22T02:00:00Z' }]
  assert.equal(findSession(s, undefined), undefined)
  assert.equal(findSession(s, 'something else'), undefined)
})

test('findSession: newest wins on a topic tie', () => {
  const s = [
    { '@id': 'a', topic: 'x', startedAt: '2026-11-20T00:00:00Z' },
    { '@id': 'b', topic: 'x', startedAt: '2026-11-22T00:00:00Z' },
  ]
  assert.equal(findSession(s, 'x')['@id'], 'b')
})

test('nextSessionId: uses max suffix, so a gap never reuses an existing id', () => {
  const ids = ['meta_session_2026_11_22_001', 'meta_session_2026_11_22_003', 'meta_session_2026_11_21_009', 'other']
  assert.equal(nextSessionId(ids, '2026_11_22'), 'meta_session_2026_11_22_004')
  assert.equal(nextSessionId([], '2026_11_22'), 'meta_session_2026_11_22_001')
})

// ── saveSession against a stale index ─────────────────────────────────────────
// The real KB's indexes/graph.json only changes when scribe runs, so a session
// started since then is on disk but not in the index. Save must still: (a) never
// reuse an existing id (that overwrote another conversation's session), and
// (b) find the session named by --session. Runs in a child so GRIMOIRE_ROOT is
// set before lib/env loads.
test('saveSession: stale index never overwrites a session and still finds --session', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
  const { execFileSync } = require('node:child_process')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grim-session-'))
  fs.mkdirSync(path.join(root, 'indexes'))
  fs.writeFileSync(path.join(root, 'indexes', 'graph.json'), JSON.stringify({ entities: {}, edges: [] }))
  const script = `
    const s = require(${JSON.stringify(path.join(__dirname, '..', 'bin', 'grim-session.js'))})
    ;(async () => {
      const a  = await s.startSession('open elsewhere')
      const b  = await s.saveSession({ summary: 'first' })
      const c  = await s.saveSession({ summary: 'second' })
      const d  = await s.saveSession({ sessionId: a.id, summary: 'mine' })
      process.stdout.write(JSON.stringify([a.id, b.id, c.id, d.id]))
    })().catch(e => { console.error(e); process.exit(1) })`
  try {
    const out = execFileSync(process.execPath, ['-e', script], { env: { ...process.env, GRIMOIRE_ROOT: root }, encoding: 'utf8' })
    const [a, b, c, d] = JSON.parse(out.slice(out.indexOf('[')))
    assert.equal(new Set([a, b, c]).size, 3, 'id-less saves must each get a fresh session')
    assert.equal(d, a, '--session must resolve an unindexed session')
    const read = id => JSON.parse(fs.readFileSync(path.join(root, 'entities', 'meta', id.replace(/_/g, '-') + '.json'), 'utf8'))
    assert.equal(read(a).summary, 'mine')
    assert.equal(read(b).summary, 'first', 'second save must not overwrite the first')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
