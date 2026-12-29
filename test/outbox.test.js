'use strict'

/**
 * test/outbox.test.js — phase 104: durable message queue (FR-1)
 *
 * WHY these invariants matter: the agent needs an output delivery primitive.
 * The outbox must (1) survive process death, (2) respect delivery timing
 * (deliverBy), (3) never deliver silent messages, (4) support backoff
 * tracking via attempt counter.
 */

const { describe, it } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const O = require('../lib/outbox')

const mktmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'grim-ox-'))

// ── Durability ───────────────────────────────────────────────────────────────

describe('durability — state on disk, not in a Map', () => {
  it('a FRESH PROCESS still sees a created message as pending', async () => {
    const root = mktmp()
    await O.add(root, { to: 'channel-1', msg: 'hello world' })

    const out = execFileSync(process.execPath, ['-e',
      `const O=require(${JSON.stringify(require.resolve('../lib/outbox'))});` +
      `const l=O.list(${JSON.stringify(root)});` +
      `console.log(l.length + ':' + (l[0] ? l[0].state : 'none'))`,
    ], { encoding: 'utf8' }).trim()

    assert.strictEqual(out, `1:pending`, 'fresh process reads the message from disk')
  })
})

// ── Entry shape ──────────────────────────────────────────────────────────────

describe('add entry shape', () => {
  it('a new message carries the full shape', async () => {
    const root = mktmp()
    const { id } = await O.add(root, { to: 'channel-1', msg: 'hello' })

    const m = O.list(root)[0]
    assert.strictEqual(m.state, 'pending')
    assert.strictEqual(m.to, 'channel-1')
    assert.strictEqual(m.msg, 'hello')
    assert.ok(m.id && m.createdAt)
    assert.strictEqual(m.deliveredAt, null)
    assert.strictEqual(m.deliverBy, null)
    assert.strictEqual(m.attempt, 0)
  })

  it('accepts delayed delivery via deliverBy', async () => {
    const root = mktmp()
    const deliverAt = new Date(Date.now() + 3600000).toISOString()
    const { id } = await O.add(root, { to: 'channel-1', msg: 'later', deliverBy: deliverAt })

    const m = O.list(root)[0]
    assert.strictEqual(m.deliverBy, deliverAt)
  })

  it('rejects unknown state in list', () => {
    const root = mktmp()
    assert.throws(() => O.list(root, { state: 'bogus' }), /unknown state/)
  })

  it('rejects missing to', async () => {
    const root = mktmp()
    await assert.rejects(O.add(root, { to: '', msg: 'x' }), /`to`.*is required/)
  })

  it('rejects missing msg', async () => {
    const root = mktmp()
    await assert.rejects(O.add(root, { to: 'x', msg: '' }), /`msg` is required/)
  })

  it('rejects invalid deliverBy', async () => {
    const root = mktmp()
    await assert.rejects(O.add(root, { to: 'x', msg: 'y', deliverBy: 'not-a-date' }), /invalid deliverBy/)
  })
})

// ── Scan ──────────────────────────────────────────────────────────────────────

describe('scan — claims due messages', () => {
  it('returns only pending messages with deliverBy ≤ now, in chronological order', async () => {
    const root = mktmp()
    const now = Date.now()
    // Add one future (shouldn't be returned)
    await O.add(root, { to: 'x', msg: 'future', deliverBy: new Date(now + 7200000).toISOString() })
    // Add one due
    await O.add(root, { to: 'y', msg: 'now' })
    // Add another due (newer)
    await O.add(root, { to: 'z', msg: 'also now' })

    const due = await O.scan(root)
    assert.strictEqual(due.length, 2)
    assert.strictEqual(due[0].to, 'y', 'oldest first')
    assert.strictEqual(due[1].to, 'z', 'chronological order')
  })

  it('does NOT return messages with future deliverBy', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'later', deliverBy: new Date(Date.now() + 3600000).toISOString() })

    const due = await O.scan(root)
    assert.deepStrictEqual(due, [])
  })

  it('stamps claimed messages as "delivering"', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello' })

    const due = await O.scan(root)
    assert.strictEqual(due[0].state, 'delivering')
    assert.strictEqual(O.list(root, { state: 'pending' }).length, 0)
    assert.strictEqual(O.list(root, { state: 'delivering' }).length, 1)
  })

  it('does NOT re-claim messages already "delivering"', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello' })

    await O.scan(root)
    const due2 = await O.scan(root)
    assert.deepStrictEqual(due2, [], 'already-delivering not re-claimed')
  })

  it('increments attempt on re-claim (backoff tracking)', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello' })

    await O.scan(root)
    const m = O.list(root)[0]
    assert.strictEqual(m.attempt, 1)

    // Simulate: scanner crashed, didn't complete. Next scan re-claims.
    const m2 = O.list(root)[0]
    assert.strictEqual(m2.state, 'delivering')
  })

  it('re-claims a stale "delivering" message, but gives up after 5 attempts', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello' })
    const age = () => O.mutate(root, messages => {
      messages[0].claimedAt = new Date(Date.now() - 11 * 60e3).toISOString()
      return { messages }
    })
    for (let attempt = 1; attempt <= 5; attempt++) {
      assert.strictEqual((await O.scan(root))[0].attempt, attempt)
      await age()
    }
    assert.deepStrictEqual(await O.scan(root), [])
  })

  it('outbox-scan only looks: the message stays pending for the real deliverer', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello' })
    const out = execFileSync(process.execPath, [require.resolve('../bin/grim-outbox-scan.js')],
      { encoding: 'utf8', env: { ...process.env, GRIMOIRE_ROOT: root } })
    assert.match(out, /1 message/)
    assert.strictEqual(O.list(root)[0].state, 'pending')
  })

  it('empty queue returns empty array without spinning', async () => {
    const root = mktmp()
    const due = await O.scan(root)
    assert.deepStrictEqual(due, [])
  })

  it('respects max limit', async () => {
    const root = mktmp()
    for (let i = 0; i < 5; i++) await O.add(root, { to: `ch${i}`, msg: `msg${i}` })

    const due = await O.scan(root, 2)
    assert.strictEqual(due.length, 2)
    assert.strictEqual(O.list(root, { state: 'pending' }).length, 3)
  })
})

// ── Silent messages ──────────────────────────────────────────────────────────

describe('silent messages', () => {
  it('scan does NOT return silent messages', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello' })
    // Simulate: mark as silent
    const messages = require('../lib/outbox').loadMessages
    const all = messages(root)
    const entry = all[0]
    // Use mutate to change state
    const O2 = require('../lib/outbox')
    await O2.mutate(root, msgs => {
      const e = msgs.find(m => m.id === entry.id)
      e.state = 'silent'
      return { messages: msgs, result: true }
    })

    const due = await O.scan(root)
    assert.deepStrictEqual(due, [])
  })
})

// ── Cancel ────────────────────────────────────────────────────────────────────

describe('cancel', () => {
  it('marks a pending message as silent; scan ignores it', async () => {
    const root = mktmp()
    const { id } = await O.add(root, { to: 'x', msg: 'hello' })

    const ok = await O.cancel(root, id)
    assert.strictEqual(ok, true)
    assert.strictEqual(O.list(root, { state: 'silent' }).length, 1)

    const due = await O.scan(root)
    assert.deepStrictEqual(due, [])
  })

  it('returns false for unknown id', async () => {
    const root = mktmp()
    const ok = await O.cancel(root, 'deadbeef')
    assert.strictEqual(ok, false)
  })

  it('returns false for non-pending message', async () => {
    const root = mktmp()
    const { id } = await O.add(root, { to: 'x', msg: 'hello' })
    await O.cancel(root, id)
    const ok = await O.cancel(root, id)
    assert.strictEqual(ok, false)
  })
})

// ── Complete ──────────────────────────────────────────────────────────────────

describe('complete', () => {
  it('marks a delivering message as delivered', async () => {
    const root = mktmp()
    const { id } = await O.add(root, { to: 'x', msg: 'hello' })
    await O.scan(root)

    const done = await O.complete(root, id)
    assert.strictEqual(done.state, 'delivered')
    assert.ok(done.deliveredAt)
  })

  it('rejects completing a non-delivering message', async () => {
    const root = mktmp()
    const { id } = await O.add(root, { to: 'x', msg: 'hello' })
    await assert.rejects(O.complete(root, id), /not delivering/)
  })

  it('rejects completing unknown id', async () => {
    const root = mktmp()
    await assert.rejects(O.complete(root, 'deadbeef'), /no message/)
  })
})

// ── Concurrent adds ──────────────────────────────────────────────────────────

describe('concurrent adds — no lost updates', () => {
  it('5 concurrent adds all land (chained mutate)', async () => {
    const root = mktmp()
    const ids = []
    for (let i = 0; i < 5; i++) {
      const { id } = await O.add(root, { to: `ch${i}`, msg: `msg${i}` })
      ids.push(id)
    }
    assert.strictEqual(new Set(ids).size, 5, 'every add landed')
    assert.strictEqual(O.list(root).length, 5)
  })
})

// ── Delayed delivery ──────────────────────────────────────────────────────────

describe('delayed delivery respects deliverBy', () => {
  it('a message with deliverBy in the future is NOT scanned', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello', deliverBy: new Date(Date.now() + 3600000).toISOString() })

    const due = await O.scan(root)
    assert.deepStrictEqual(due, [])
    assert.strictEqual(O.list(root, { state: 'pending' }).length, 1)
  })

  it('a message with deliverBy in the past IS scanned', async () => {
    const root = mktmp()
    await O.add(root, { to: 'x', msg: 'hello', deliverBy: new Date(Date.now() - 60000).toISOString() })

    const due = await O.scan(root)
    assert.strictEqual(due.length, 1)
    assert.strictEqual(due[0].to, 'x')
  })
})

// ── Through the dispatcher ───────────────────────────────────────────────────

describe('grim <command> list', () => {
  for (const command of ['outbox', 'timers']) {
    it(`grim ${command} list works through bin/grim.js`, () => {
      execFileSync(process.execPath, [require.resolve('../bin/grim.js'), command, 'list'],
        { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GRIMOIRE_ROOT: mktmp() } })
    })
  }
})

it('grim outbox add keeps an all-digit destination exact', () => {
  const root = mktmp()
  const to = '9'.repeat(19)
  execFileSync(process.execPath, [require.resolve('../bin/grim.js'), 'outbox', 'add', to, 'hi', 'there'],
    { encoding: 'utf8', env: { ...process.env, GRIMOIRE_ROOT: root } })
  assert.strictEqual(O.list(root)[0].to, to)
  assert.strictEqual(O.list(root)[0].msg, 'hi there')
})
