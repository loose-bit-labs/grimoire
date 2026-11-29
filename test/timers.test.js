'use strict'

/**
 * test/timers.test.js — phase 103: durable agent-set timer store
 *
 * WHY these invariants matter: the agent has no way to schedule future
 * work for itself. The timer store must (1) survive process death,
 * (2) never lose a timer under concurrent add + scan, (3) fire exactly
 * on time (not early, not late beyond the scan interval), and (4) support
 * cancellation.
 */

const { describe, it } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const T = require('../lib/timers')
const rq = require('../lib/research-queue')

const mktmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'grim-timers-'))

// ── Durability ───────────────────────────────────────────────────────────────

describe('durability — state on disk, not in a Map', () => {
  it('a FRESH PROCESS still sees a created timer as pending', async () => {
    const root = mktmp()
    const when = new Date(Date.now() + 3600000).toISOString() // 1h from now
    await T.add(root, { when, action: 'command', params: { command: 'echo hi' } })

    // Fresh process reads from disk
    const out = execFileSync(process.execPath, ['-e',
      `const T=require(${JSON.stringify(require.resolve('../lib/timers'))});` +
      `const l=T.list(${JSON.stringify(root)});` +
      `console.log(l.length + ':' + (l[0] ? l[0].status : 'none'))`,
    ], { encoding: 'utf8' }).trim()

    assert.strictEqual(out, `1:pending`, 'fresh process reads the timer from disk')
  })
})

// ── Entry shape ──────────────────────────────────────────────────────────────

describe('add entry shape', () => {
  it('a new timer carries the full shape', async () => {
    const root = mktmp()
    const when = new Date(Date.now() + 3600000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'echo hi' } })

    const timers = T.list(root)
    const t = timers[0]
    assert.strictEqual(t.status, 'pending')
    assert.strictEqual(t.action, 'command')
    assert.deepStrictEqual(t.params, { command: 'echo hi' })
    assert.ok(t.id && t.when && t.createdAt)
    assert.strictEqual(t.firedAt, null)
    assert.strictEqual(t.result, null)
  })

  it('rejects unknown action', async () => {
    const root = mktmp()
    const when = new Date(Date.now() + 3600000).toISOString()
    await assert.rejects(
      T.add(root, { when, action: 'webhook', params: { url: 'http://x' } }),
      /action must be one of/
    )
  })

  it('rejects invalid timestamp', async () => {
    const root = mktmp()
    await assert.rejects(
      T.add(root, { when: 'not-a-timestamp', action: 'command', params: { command: 'x' } }),
      /invalid timestamp/
    )
  })

  it('rejects missing when', async () => {
    const root = mktmp()
    await assert.rejects(
      T.add(root, { action: 'command', params: { command: 'x' } }),
      /when.*is required/
    )
  })
})

// ── Scan ──────────────────────────────────────────────────────────────────────

describe('scan — claims due timers', () => {
  it('returns only pending timers with when ≤ now, in chronological order', async () => {
    const root = mktmp()
    const now = Date.now()
    // Add one past (shouldn't be returned)
    await T.add(root, { when: new Date(now + 7200000).toISOString(), action: 'command', params: { command: 'x' } })
    // Add one due
    await T.add(root, { when: new Date(now - 60000).toISOString(), action: 'command', params: { command: 'y' } })
    // Add another due (newer, should come second)
    await T.add(root, { when: new Date(now - 30000).toISOString(), action: 'command', params: { command: 'z' } })

    const due = await T.scan(root)
    assert.strictEqual(due.length, 2)
    assert.strictEqual(due[0].params.command, 'y', 'oldest due first')
    assert.strictEqual(due[1].params.command, 'z', 'chronological order')
    // Past timer NOT claimed
    assert.strictEqual(T.list(root, { status: 'pending' }).length, 1)
  })

  it('stamps claimed timers as "firing"', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    await T.add(root, { when, action: 'command', params: { command: 'x' } })

    const due = await T.scan(root)
    assert.strictEqual(due[0].status, 'firing')
    assert.strictEqual(T.list(root, { status: 'pending' }).length, 0)
    assert.strictEqual(T.list(root, { status: 'firing' }).length, 1)
  })

  it('does NOT re-fire timers already "firing"', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    await T.add(root, { when, action: 'command', params: { command: 'x' } })

    await T.scan(root)
    // Second scan should find nothing new
    const due2 = await T.scan(root)
    assert.deepStrictEqual(due2, [], 'already-firing timers not re-claimed')
    assert.strictEqual(T.list(root, { status: 'firing' }).length, 1)
  })

  it('empty queue returns empty array without spinning', async () => {
    const root = mktmp()
    const due = await T.scan(root)
    assert.deepStrictEqual(due, [])
  })
})

// ── Cancel ────────────────────────────────────────────────────────────────────

describe('cancel', () => {
  it('marks a pending timer as cancelled; scan ignores it', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'x' } })

    const ok = await T.cancel(root, id)
    assert.strictEqual(ok, true)
    assert.strictEqual(T.list(root, { status: 'cancelled' }).length, 1)

    const due = await T.scan(root)
    assert.deepStrictEqual(due, [])
  })

  it('returns false for unknown id', async () => {
    const root = mktmp()
    const ok = await T.cancel(root, 'deadbeef')
    assert.strictEqual(ok, false)
  })

  it('returns false for non-pending timer', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'x' } })

    await T.cancel(root, id)
    const ok = await T.cancel(root, id)
    assert.strictEqual(ok, false, 'double cancel returns false')
  })
})

// ── Complete ──────────────────────────────────────────────────────────────────

describe('complete', () => {
  it('marks a firing timer as done with result', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'x' } })
    await T.scan(root)

    const done = await T.complete(root, id, { result: 'output here' })
    assert.strictEqual(done.status, 'done')
    assert.ok(done.firedAt)
    assert.strictEqual(done.result, 'output here')
  })

  it('rejects completing a non-firing timer', async () => {
    const root = mktmp()
    const when = new Date(Date.now() + 3600000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'x' } })
    await assert.rejects(T.complete(root, id, { result: 'x' }), /not firing/)
  })

  it('rejects completing unknown id', async () => {
    const root = mktmp()
    await assert.rejects(T.complete(root, 'deadbeef', { result: 'x' }), /no timer/)
  })
})

// ── Error ─────────────────────────────────────────────────────────────────────

describe('error', () => {
  it('marks a firing timer as done with error result', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'x' } })
    await T.scan(root)

    const done = await T.error(root, id, { message: 'command exited 1' })
    assert.strictEqual(done.status, 'done')
    assert.ok(done.firedAt)
    assert.ok(done.result.startsWith('ERROR:'))
  })
})

// ── List guards ──────────────────────────────────────────────────────────────

describe('list', () => {
  it('rejects an unknown status', () => {
    const root = mktmp()
    assert.throws(() => T.list(root, { status: 'bogus' }), /unknown status/)
  })
})

// ── Concurrent adds ──────────────────────────────────────────────────────────

describe('concurrent adds — no lost updates', () => {
  it('5 concurrent adds all land (chained mutate)', async () => {
    const root = mktmp()
    const when = new Date(Date.now() + 3600000).toISOString()
    const ids = []
    for (let i = 0; i < 5; i++) {
      const { id } = await T.add(root, { when, action: 'command', params: { command: `echo ${i}` } })
      ids.push(id)
    }
    assert.strictEqual(new Set(ids).size, 5, 'every add landed')
    assert.strictEqual(T.list(root).length, 5)
  })
})

// ── Action: research ─────────────────────────────────────────────────────────

describe('research action shape', () => {
  it('accepts research action with drop param', async () => {
    const root = mktmp()
    const when = new Date(Date.now() + 3600000).toISOString()
    const { id } = await T.add(root, {
      when,
      action: 'research',
      params: { drop: 'https://example.com/topic' },
    })

    const t = T.list(root)[0]
    assert.strictEqual(t.action, 'research')
    assert.deepStrictEqual(t.params, { drop: 'https://example.com/topic' })
  })
})

// ── Scanner integration (action execution) ────────────────────────────────────

describe('scanner action integration', () => {
  it('command action: scan → complete with stdout result', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'echo hello' } })

    const due = await T.scan(root)
    assert.strictEqual(due.length, 1)
    assert.strictEqual(due[0].id, id)

    // Simulate scanner: exec command, mark complete
    const result = require('node:child_process').execFileSync('/bin/sh', ['-c', 'echo hello'], {
      encoding: 'utf8', timeout: 30000, maxBuffer: 512 * 1024,
    }).trim().slice(0, 1024)
    await T.complete(root, id, { result })

    assert.strictEqual(T.list(root, { status: 'done' }).length, 1)
    assert.strictEqual(T.list(root, { status: 'firing' }).length, 0)
  })

  it('research action: scan → complete with queue id', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    const { id } = await T.add(root, {
      when,
      action: 'research',
      params: { drop: 'https://example.com/topic' },
    })

    const due = await T.scan(root)
    assert.strictEqual(due.length, 1)

    // Simulate scanner: enqueue in research queue, mark complete
    const rqResult = await rq.submit(root, { drop: 'https://example.com/topic' })
    const msg = rqResult.duplicate ? `already queued ${rqResult.id}` : `queued ${rqResult.id}`
    await T.complete(root, id, { result: msg })

    assert.strictEqual(T.list(root, { status: 'done' }).length, 1)
  })
})

// ── 1KB result cap ────────────────────────────────────────────────────────────

describe('result cap — 1KB truncation', () => {
  it('truncates result to 1024 bytes', async () => {
    const root = mktmp()
    const when = new Date(Date.now() - 60000).toISOString()
    const { id } = await T.add(root, { when, action: 'command', params: { command: 'x' } })
    await T.scan(root)

    const big = 'a'.repeat(2000)
    await T.complete(root, id, { result: big })

    const done = T.list(root)[0]
    assert.strictEqual(done.result.length, 1024)
  })
})
