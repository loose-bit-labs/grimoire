'use strict'

/**
 * test/feedback.test.js — phase 105: research result feedback store
 *
 * WHY these invariants matter: research results need user feedback to be
 * useful. Without feedback, the queue can't tell if results are good or
 * bad, and swandive can't adapt its diving strategy.
 */

const { describe, it } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const F = require('../lib/feedback')
const rq = require('../lib/research-queue')

const mktmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'grim-fb-'))

// ── Entry shape ──────────────────────────────────────────────────────────────

describe('add entry shape', () => {
  it('creates feedback with correct shape', async () => {
    const root = mktmp()
    // Create a research entry to link to
    await rq.submit(root, { drop: 'https://example.com/topic' })
    const entries = rq.list(root)
    const entryId = entries[0].id

    const { id } = await F.add(root, { entryId, reaction: 'thumbsup', comment: 'good find' })
    const f = F.list(root)[0]
    assert.strictEqual(f.entryId, entryId)
    assert.strictEqual(f.reaction, 'thumbsup')
    assert.strictEqual(f.comment, 'good find')
    assert.ok(f.id && f.createdAt)
  })

  it('rejects unknown reaction', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/x' })
    const entries = rq.list(root)
    await assert.rejects(
      F.add(root, { entryId: entries[0].id, reaction: 'lols' }),
      /reaction must be one of/
    )
  })

  it('rejects missing entryId', async () => {
    const root = mktmp()
    await assert.rejects(F.add(root, { entryId: '', reaction: 'thumbsup' }), /entryId.*required/)
  })
})

// ── Duplicate reaction ──────────────────────────────────────────────────────

describe('duplicate reaction idempotent', () => {
  it('same reaction + entryId returns existing id', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/x' })
    const entries = rq.list(root)
    const entryId = entries[0].id

    const a = await F.add(root, { entryId, reaction: 'thumbsup' })
    const b = await F.add(root, { entryId, reaction: 'thumbsup' })

    assert.strictEqual(b.id, a.id)
    assert.strictEqual(b.duplicate, true)
    assert.strictEqual(a.duplicate, false)
    assert.strictEqual(F.list(root).length, 1)
  })

  it('different reactions on same entryId allowed', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/x' })
    const entries = rq.list(root)
    const entryId = entries[0].id

    await F.add(root, { entryId, reaction: 'thumbsup' })
    await F.add(root, { entryId, reaction: 'followup' })

    assert.strictEqual(F.list(root).length, 2)
  })
})

// ── List ──────────────────────────────────────────────────────────────────────

describe('list', () => {
  it('returns feedback for a specific entryId', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/a' })
    await rq.submit(root, { drop: 'https://example.com/b' })
    const entries = rq.list(root)

    await F.add(root, { entryId: entries[0].id, reaction: 'thumbsup' })
    await F.add(root, { entryId: entries[1].id, reaction: 'thumbsdown' })

    const fb = F.list(root, { entryId: entries[0].id })
    assert.strictEqual(fb.length, 1)
    assert.strictEqual(fb[0].reaction, 'thumbsup')
  })

  it('empty returns empty array', async () => {
    const root = mktmp()
    const fb = F.list(root, { entryId: 'nonexistent' })
    assert.deepStrictEqual(fb, [])
  })
})

// ── Count ─────────────────────────────────────────────────────────────────────

describe('count', () => {
  it('correct aggregation', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/x' })
    await rq.submit(root, { drop: 'https://example.com/y' })
    const entries = rq.list(root)

    await F.add(root, { entryId: entries[0].id, reaction: 'thumbsup' })
    await F.add(root, { entryId: entries[0].id, reaction: 'followup' })
    await F.add(root, { entryId: entries[1].id, reaction: 'thumbsdown' })

    const c0 = F.count(root, entries[0].id)
    assert.deepStrictEqual(c0, { thumbsup: 1, thumbsdown: 0, followup: 1, ignore: 0 })

    const c1 = F.count(root, entries[1].id)
    assert.deepStrictEqual(c1, { thumbsup: 0, thumbsdown: 1, followup: 0, ignore: 0 })
  })

  it('zeros for entry with no feedback', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/x' })
    const entries = rq.list(root)
    const c = F.count(root, entries[0].id)
    assert.deepStrictEqual(c, { thumbsup: 0, thumbsdown: 0, followup: 0, ignore: 0 })
  })
})

// ── Research-queue list with feedback ────────────────────────────────────────

describe('research-queue list with feedbackCount', () => {
  it('returns feedbackCount populated from feedback store', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/x' })
    await rq.submit(root, { drop: 'https://example.com/y' })
    const entries = rq.list(root)

    // duplicate thumbsup is idempotent — only one counts
    await F.add(root, { entryId: entries[0].id, reaction: 'thumbsup' })
    await F.add(root, { entryId: entries[0].id, reaction: 'thumbsdown' })
    await F.add(root, { entryId: entries[0].id, reaction: 'followup' })

    const queued = rq.list(root)
    const entry = queued.find(e => e.id === entries[0].id)
    assert.deepStrictEqual(entry.feedbackCount, { thumbsup: 1, thumbsdown: 1, followup: 1, ignore: 0 })

    const entry2 = queued.find(e => e.id === entries[1].id)
    assert.deepStrictEqual(entry2.feedbackCount, { thumbsup: 0, thumbsdown: 0, followup: 0, ignore: 0 })
  })
})

// ── Durability ────────────────────────────────────────────────────────────────

describe('durability', () => {
  it('feedback survives process restart (fresh process reads from disk)', async () => {
    const root = mktmp()
    await rq.submit(root, { drop: 'https://example.com/x' })
    const entries = rq.list(root)

    await F.add(root, { entryId: entries[0].id, reaction: 'thumbsup' })

    const out = require('node:child_process').execFileSync(
      process.execPath, ['-e',
      `const F=require(${JSON.stringify(require.resolve('../lib/feedback'))});` +
      `const c=F.count(${JSON.stringify(root)}, '${entries[0].id}');` +
      `console.log(JSON.stringify(c))`,
    ], { encoding: 'utf8' }).trim()

    const c = JSON.parse(out)
    assert.strictEqual(c.thumbsup, 1)
  })
})
