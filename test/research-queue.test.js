'use strict'

/**
 * test/research-queue.test.js — phase 84: durable pending → researched queue
 *
 * WHY these invariants matter: dives used to live in in-memory Maps tied to a
 * front-end's process lifetime — the 2026-08-11 outage lost every request
 * with no trace. The queue must (1) survive process death, (2) always end
 * terminal (nothing stuck pending after a drain), (3) lose no update under
 * concurrent submit + worker, (4) dedup re-submits of a still-pending drop.
 */

const { describe, it } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const RQ = require('../lib/research-queue')
const rig = require('../bin/grim-research.js')

const mktmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'grim-rq-'))

// ── Durability ───────────────────────────────────────────────────────────────

describe('durability — state on disk, not in a Map', () => {
  it('a FRESH PROCESS still sees a submitted entry as pending', async () => {
    const root = mktmp()
    const { id } = await RQ.submit(root, { drop: 'https://example.com/durable' })

    // Simulate the writer process exiting: run list in a child node process
    // that shares nothing but the file — no in-memory Map can carry the entry.
    const out = execFileSync(process.execPath, ['-e',
      `const RQ=require(${JSON.stringify(require.resolve('../lib/research-queue'))});` +
      `const l=RQ.list(${JSON.stringify(root)},{status:'pending'});` +
      `console.log(l.length + ':' + (l[0] ? l[0].id : 'none'))`,
    ], { encoding: 'utf8' }).trim()

    assert.strictEqual(out, `1:${id}`, 'the fresh process reads the entry from disk')
  })
})

// ── Entry shape ──────────────────────────────────────────────────────────────

describe('submit entry shape', () => {
  it('a pending entry carries the full shape and an opaque replyTarget', async () => {
    const root = mktmp()
    const rt = { kind: 'discord-dm', channelId: 'c1', userId: 'u1' }
    const { entry } = await RQ.submit(root, { drop: 'https://example.com/shape', replyTarget: rt })

    assert.strictEqual(entry.status, 'pending')
    assert.strictEqual(entry.drop, 'https://example.com/shape')
    assert.deepStrictEqual(entry.replyTarget, rt, 'the queue stores it, never interprets it')
    assert.ok(entry.id && entry.submittedAt)
    assert.strictEqual(entry.startedAt, null)
    assert.strictEqual(entry.finishedAt, null)
    assert.strictEqual(entry.result, null)
    assert.strictEqual(entry.error, null)
  })
})

// ── Terminal always ──────────────────────────────────────────────────────────

describe('terminal always — never stuck pending', () => {
  it('success → researched with result + finishedAt, pending drained', async () => {
    const root = mktmp()
    const { id } = await RQ.submit(root, { drop: 'https://example.com/ok' })
    const claimed = await RQ.claimNext(root)
    assert.strictEqual(claimed.id, id)
    assert.ok(claimed.startedAt, 'claim stamps startedAt')

    const result = { digest: 'd', entityId: 'ent_1', acquisitionFailed: false, deduped: false }
    const done = await RQ.complete(root, id, { result })
    assert.strictEqual(done.status, 'researched')
    assert.ok(done.finishedAt)
    assert.deepStrictEqual(done.result, result)
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 0)
  })

  it('throw → failed with the error, pending drained', async () => {
    const root = mktmp()
    const { id } = await RQ.submit(root, { drop: 'https://example.com/boom' })
    await RQ.claimNext(root)

    const done = await RQ.fail(root, id, { error: 'model is on vacation' })
    assert.strictEqual(done.status, 'failed')
    assert.strictEqual(done.error, 'model is on vacation')
    assert.ok(done.finishedAt)
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 0)
  })

  it('refuses to rewrite a terminal entry (complete after complete rejects)', async () => {
    const root = mktmp()
    const { id } = await RQ.submit(root, { drop: 'https://example.com/once' })
    await RQ.claimNext(root)
    await RQ.complete(root, id, { result: null })
    await assert.rejects(RQ.complete(root, id, { result: null }), /not pending/)
  })

  it('rejects completing an unknown id', async () => {
    const root = mktmp()
    await assert.rejects(RQ.complete(root, 'deadbeef0000', { result: null }), /no entry/)
  })
})

// ── Worker (drainQueue) ──────────────────────────────────────────────────────

describe('drainQueue — the worker is always terminal', () => {
  it('good drop → researched + result; throwing drop → failed + error; nothing left pending', async () => {
    const root = mktmp()
    await RQ.submit(root, { drop: 'https://example.com/good' })
    await RQ.submit(root, { drop: 'https://example.com/bad' })

    const calls = []
    const research = async (drop, opts) => {
      calls.push({ drop, opts })
      if (drop.endsWith('/bad')) throw new Error('model is on vacation')
      return { digest: 'fine', entityId: 'ent_1', acquisitionFailed: false, deduped: false }
    }
    const n = await rig.drainQueue(root, { research })

    assert.strictEqual(n, 2)
    const researched = RQ.list(root, { status: 'researched' })
    const failed = RQ.list(root, { status: 'failed' })
    assert.strictEqual(researched.length, 1)
    assert.strictEqual(researched[0].result.digest, 'fine')
    assert.strictEqual(researched[0].result.entityId, 'ent_1')
    assert.strictEqual(failed.length, 1)
    assert.strictEqual(failed[0].error, 'model is on vacation')
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 0, 'never stuck pending after a drain')
    // the worker runs dives with no wall clock (phase 68's timeout: 0)
    for (const c of calls) assert.strictEqual(c.opts.timeout, 0)
  })

  it('drain --once processes exactly one entry, leaves the rest pending', async () => {
    const root = mktmp()
    for (let i = 0; i < 3; i++) await RQ.submit(root, { drop: `https://example.com/x${i}` })

    const n = await rig.drainQueue(root, { once: true, research: async () => ({ digest: 'd' }) })

    assert.strictEqual(n, 1)
    assert.strictEqual(RQ.list(root, { status: 'researched' }).length, 1)
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 2)
  })

  it('an empty queue drains to zero without spinning', async () => {
    const root = mktmp()
    assert.strictEqual(await rig.drainQueue(root, { research: async () => ({ digest: 'd' }) }), 0)
  })
})

// ── Serial + no lost update ──────────────────────────────────────────────────

describe('serial + no lost update', () => {
  it('5 concurrent submits all land (chained mutate, bounty-store pattern)', async () => {
    const root = mktmp()
    const urls = [...Array(5)].map((_, i) => `https://example.com/c${i}`)

    const results = await Promise.all(urls.map(u => RQ.submit(root, { drop: u })))

    assert.strictEqual(new Set(results.map(r => r.id)).size, 5, 'every submit landed, none lost')
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 5)
  })

  it('oldest pending first; FIFO advances as entries go terminal', async () => {
    const root = mktmp()
    for (let i = 0; i < 3; i++) await RQ.submit(root, { drop: `https://example.com/f${i}` })

    const first = await RQ.claimNext(root)
    assert.ok(first.startedAt, 'claim stamps startedAt')
    assert.strictEqual(first.drop, 'https://example.com/f0', 'oldest submitted is claimed first')
    // A claim is not terminal: with no terminal in between, the next claim
    // re-claims the same in-flight entry (at-least-once after a crash)
    assert.strictEqual((await RQ.claimNext(root)).id, first.id)
    await RQ.complete(root, first.id, { result: null })

    const f1 = await RQ.claimNext(root)
    assert.strictEqual(f1.drop, 'https://example.com/f1', 'FIFO advances once the older entry is terminal')
    await RQ.fail(root, f1.id, { error: 'nope' })

    const f2 = await RQ.claimNext(root)
    assert.strictEqual(f2.drop, 'https://example.com/f2')
    await RQ.complete(root, f2.id, { result: null })

    assert.strictEqual(await RQ.claimNext(root), null, 'empty once all entries are terminal')
  })
})

// ── Dedup ────────────────────────────────────────────────────────────────────

describe('dedup', () => {
  it('the same URL twice while pending → one entry, same id', async () => {
    const root = mktmp()
    const a = await RQ.submit(root, { drop: 'https://example.com/dup' })
    const b = await RQ.submit(root, { drop: 'https://example.com/dup' })

    assert.strictEqual(b.id, a.id)
    assert.strictEqual(b.duplicate, true)
    assert.strictEqual(a.duplicate, false)
    assert.strictEqual(RQ.list(root).length, 1, 'no double entry')
  })

  it('a researched entry outside the dedup window can be re-requested', async () => {
    const root = mktmp()
    const { id } = await RQ.submit(root, { drop: 'https://example.com/again' })
    await RQ.claimNext(root)
    await RQ.complete(root, id, { result: null })

    // Age the entry past DEDUP_WINDOW_MS — a re-request is legitimate now.
    const file = RQ.paths(root).file
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    data.entries[0].submittedAt = new Date(Date.now() - (RQ.DEDUP_WINDOW_MS + 60000)).toISOString()
    fs.writeFileSync(file, JSON.stringify(data, null, 2))

    const again = await RQ.submit(root, { drop: 'https://example.com/again' })
    assert.strictEqual(again.duplicate, false)
    assert.strictEqual(RQ.list(root).length, 2)
  })
})

// ── list guards ──────────────────────────────────────────────────────────────

describe('list', () => {
  it('rejects an unknown status instead of filtering on it silently', () => {
    const root = mktmp()
    assert.throws(() => RQ.list(root, { status: 'bogus' }), /unknown status/)
  })
})

// ── drainQueueBatch ───────────────────────────────────────────────────────────

describe('drainQueueBatch — combined batch drain', () => {
  it('processes multiple entries in one batch', async () => {
    const root = mktmp()
    for (let i = 0; i < 3; i++) await RQ.submit(root, { drop: `https://example.com/batch${i}` })

    const r = await rig.drainQueueBatch(root, { research: async () => ({ digest: 'combined', entityId: `ent_${Date.now()}` }) })

    assert.strictEqual(r.processed, 3, 'all entries processed')
    assert.strictEqual(RQ.list(root, { status: 'researched' }).length, 3)
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 0)
  })

  it('handles mixed success/failure in a batch', async () => {
    const root = mktmp()
    await RQ.submit(root, { drop: 'https://example.com/good' })
    await RQ.submit(root, { drop: 'https://example.com/bad' })
    await RQ.submit(root, { drop: 'https://example.com/ok' })

    const calls = []
    const research = async (drop, opts) => {
      calls.push({ drop, opts })
      if (drop.endsWith('/bad')) throw new Error('model is on vacation')
      return { digest: `ok for ${drop}`, entityId: `ent_${Date.now()}` }
    }

    const r = await rig.drainQueueBatch(root, { research })

    assert.strictEqual(r.processed, 3)
    assert.strictEqual(RQ.list(root, { status: 'researched' }).length, 2)
    assert.strictEqual(RQ.list(root, { status: 'failed' }).length, 1)
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 0)
    for (const c of calls) assert.strictEqual(c.opts.timeout, 0)
  })

  it('an empty batch returns zero without spinning', async () => {
    const root = mktmp()
    const r = await rig.drainQueueBatch(root, { research: async () => ({ digest: 'd' }) })
    assert.strictEqual(r.processed, 0)
  })
})

describe('claimBatch — multiple entries in one claim', () => {
  it('claims up to max pending entries', async () => {
    const root = mktmp()
    for (let i = 0; i < 4; i++) await RQ.submit(root, { drop: `https://example.com/b${i}` })

    const batch = await RQ.claimBatch(root, 3)

    assert.strictEqual(batch.length, 3, 'claims up to max')
    for (const entry of batch) assert.ok(entry.startedAt, 'every entry stamped startedAt')
  })

  it('oldest-first ordering preserved', async () => {
    const root = mktmp()
    for (let i = 0; i < 5; i++) await RQ.submit(root, { drop: `https://example.com/ord${i}` })

    const batch = await RQ.claimBatch(root, 3)

    assert.strictEqual(batch[0].drop, 'https://example.com/ord0')
    assert.strictEqual(batch[1].drop, 'https://example.com/ord1')
    assert.strictEqual(batch[2].drop, 'https://example.com/ord2')
  })

  it('empty queue returns empty array', async () => {
    const root = mktmp()
    const batch = await RQ.claimBatch(root, 5)
    assert.deepStrictEqual(batch, [])
  })

  it('skips the entire batch if the oldest entry is past the window', async () => {
    const root = mktmp()
    await RQ.submit(root, { drop: 'https://example.com/oldest' })
    // Patch the oldest entry to be 5 minutes ago (past 120s window)
    const file = RQ.paths(root).file
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    data.entries[0].submittedAt = new Date(Date.now() - 300000).toISOString()
    fs.writeFileSync(file, JSON.stringify(data, null, 2))

    // No batch possible — anchor is too old
    const batch = await RQ.claimBatch(root, 5)
    assert.deepStrictEqual(batch, [])
    // The entry is still pending (single-entry drain can pick it up)
    assert.strictEqual(RQ.list(root, { status: 'pending' }).length, 1)
  })

  it('batches entries that share a recent window', async () => {
    const root = mktmp()
    await RQ.submit(root, { drop: 'https://example.com/w0' })
    // Make the oldest entry 90 seconds old (within 120s window)
    const file = RQ.paths(root).file
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    data.entries[0].submittedAt = new Date(Date.now() - 90000).toISOString()
    fs.writeFileSync(file, JSON.stringify(data, null, 2))
    // Submit 2 more entries now
    await RQ.submit(root, { drop: 'https://example.com/w1' })
    await RQ.submit(root, { drop: 'https://example.com/w2' })

    // All 3 within the 120s window → batch of 3
    const batch = await RQ.claimBatch(root, 5)
    assert.strictEqual(batch.length, 3)
    assert.strictEqual(batch[0].drop, 'https://example.com/w0')
  })
})

// ── Status view (`grim research` default) ────────────────────────────────────
//
// WHY: `grim research` used to print usage and `queue list` dumped one flat
// line per entry. A stalled drain or a backlog went unnoticed for weeks. The
// status view must surface what's stuck first (in flight, waiting + age)
// before what came out, and say why a dive failed.

describe('formatQueueStatus — the default `grim research` view', () => {
  const now = Date.parse('2026-12-28T12:00:00Z')
  const iso = h => new Date(now - h * 3600e3).toISOString()
  const entries = [
    { id: 'aaaaaaaaaaaa', drop: 'https://example.com/old-wait', status: 'pending', submittedAt: iso(5) },
    { id: 'bbbbbbbbbbbb', drop: 'https://example.com/running',  status: 'pending', submittedAt: iso(1), startedAt: iso(0.1) },
    { id: 'cccccccccccc', drop: 'https://example.com/done',     status: 'researched', submittedAt: iso(30), startedAt: iso(2.1), finishedAt: iso(2),
      result: { digest: 'a fine cut', entityId: 'system_done', acquisitionFailed: false } },
    { id: 'dddddddddddd', drop: 'https://example.com/broke',    status: 'failed', submittedAt: iso(50), startedAt: iso(48.2), finishedAt: iso(48),
      error: 'clone timed out' },
    { id: 'eeeeeeeeeeee', drop: 'https://example.com/cold',     status: 'researched', submittedAt: iso(200), startedAt: iso(199), finishedAt: iso(199),
      result: { digest: null, entityId: null, acquisitionFailed: true } },
  ]

  it('summarises counts, separating in-flight from waiting and cold from researched', () => {
    const out = rig.formatQueueStatus(entries, { now })
    assert.match(out, /5 total · 2 pending \(1 in flight\) · 2 researched \(1 cold\) · 1 failed/)
    assert.match(out, /last dive 2h ago · 1 in 24h · 2 in 7d/)
  })

  it('flags a waiting entry older than an hour — the drain may be down', () => {
    const out = rig.formatQueueStatus(entries, { now })
    assert.match(out, /oldest pending: 5h\s+⚠ is the drain timer running\?/)
  })

  it('lists pending (in-flight first) before processed, and shows entity / error per result', () => {
    const out = rig.formatQueueStatus(entries, { now })
    assert.ok(out.indexOf('⏳ pending (2') < out.indexOf('⚙ bbbbbbbbbbbb'))
    assert.ok(out.indexOf('⚙ bbbbbbbbbbbb') < out.indexOf('· aaaaaaaaaaaa'))
    assert.ok(out.indexOf('· aaaaaaaaaaaa') < out.indexOf('processed'))
    assert.match(out, /→ system_done\s+a fine cut/)
    assert.match(out, /error: clone timed out/)
    assert.match(out, /❄ eeeeeeeeeeee/)
  })

  it('caps processed rows at `recent` and says how to see the rest', () => {
    const out = rig.formatQueueStatus(entries, { now, recent: 1 })
    assert.match(out, /processed \(1 of 3, newest first\)/)
    assert.match(out, /… 2 more/)
    assert.doesNotMatch(out, /example\.com\/broke/)
  })

  it('pending always shows, even when nothing is pending', () => {
    const out = rig.formatQueueStatus(entries.filter(e => e.status !== 'pending'), { now })
    assert.match(out, /⏳ pending \(0\)\n  \(none — the drain is caught up\)/)
  })

  it('an empty queue says how to add one', () => {
    assert.match(rig.formatQueueStatus([], { now }), /queue is empty/)
  })
})

describe('`grim research` with no args prints status, not usage', () => {
  it('exits 0 and prints the summary line', async () => {
    const root = mktmp()
    await RQ.submit(root, { drop: 'https://example.com/cli-status' })
    const out = execFileSync(process.execPath, [path.join(__dirname, '../bin/grim-research.js')],
      { env: { ...process.env, GRIMOIRE_ROOT: root }, encoding: 'utf8' })
    assert.match(out, /research queue — 1 total · 1 pending/)
  })
})
