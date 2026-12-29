'use strict'
// lib/commons.js — mail must survive idle sessions and restarts.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commons-test-'))
const STATE = path.join(dir, 'not', 'there', 'yet', 'commons.json')
process.env.GRIMOIRE_COMMONS_STATE = STATE
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

const LIB = require.resolve('../lib/commons')
function fresh () { delete require.cache[LIB]; return require(LIB) }
const id = name => ({ name })
const MIN = 60 * 1000

function at (t, ms, fn) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + ms })
  try { return fn() } finally { t.mock.timers.reset() }
}

test('a long quiet turn does not drop a session or its mail', t => {
  const c = fresh()
  c.register('s1', id('bob'), 'box')
  c.postMessage('s2', 'hello', 'bob')
  at(t, 45 * MIN, () => c.sweep())
  assert.equal(c.snapshot()[0].status, 'away')
  assert.equal(c.getNews('s1').mail[0].body, 'hello')
})

test('unread mail outlives a dropped session, and its receipt follows it', t => {
  const c = fresh()
  c.register('s1', id('bob'), 'box')
  const m = c.postMessage('s2', 'hello', 'bob')
  assert.deepEqual([m.delivered, m.parked], [1, false])
  at(t, 5 * 60 * MIN, () => c.sweep())
  assert.equal(c.snapshot().length, 0)
  assert.equal(c.peek('bob').length, 1)
  assert.equal(c.delivered('s2', 'bob')[0].read, false)
  assert.equal(c.getNews('s1', id('bob'), 'box').mail[0].body, 'hello')
  assert.equal(c.delivered('s2', 'bob')[0].read, true)
  assert.equal(c.getNews('s1', id('bob'), 'box').mail.length, 0)
})

test('mail to someone not here yet is held, then arrives once and is receipted', () => {
  const c = fresh()
  assert.equal(c.postMessage('s2', 'early', 'carol').parked, true)
  assert.equal(c.getNews('s3', id('carol'), 'box').mail.length, 1)
  assert.equal(c.getNews('s3', id('carol'), 'box').mail.length, 0)
  assert.equal(c.delivered('s2', 'carol')[0].read, true)
})

test('mail to an absent session id arrives once', () => {
  const c = fresh()
  c.postMessage('s2', 'by id', 's9')
  assert.equal(c.getNews('s9').mail.length, 1)
  assert.equal(c.getNews('s9', id('x'), 'box').mail.length, 0)
})

test('a dropped twin does not hand its mail to the live one', t => {
  const c = fresh()
  c.register('old', id('bob'), 'box')
  c.postMessage('s2', 'hi', 'old')
  at(t, 5 * 60 * MIN, () => {
    c.register('new', id('bob'), 'box')
    c.sweep()
    assert.equal(c.getNews('new').mail.length, 0)
    assert.equal(c.getNews('old').mail.length, 1)
  })
})

test('news carries tavern chat once: not your own, not other people\'s mail', () => {
  const c = fresh()
  c.postMessage('s2', 'to all', null)
  c.postMessage('s1', 'mine', null)
  c.postMessage('s2', 'private', 'dave')
  assert.deepEqual(c.getNews('s1').chat.map(m => m.body), ['to all'])
  assert.equal(c.getNews('s1').chat.length, 0)
  c.postMessage('s2', 'more', null)
  assert.deepEqual(c.getNews('s1').chat.map(m => m.body), ['more'])
})

test('a returning session gets the latest chat and a count of the rest', () => {
  const c = fresh()
  c.getNews('s1')
  for (let i = 1; i <= 25; i++) c.postMessage('s2', `m${i}`, null)
  const n = c.getNews('s1')
  assert.equal(n.chat.length, 20)
  assert.equal(n.chat.at(-1).body, 'm25')
  assert.equal(n.skipped, 5)
})

test('reading an answer to Q1 does not mark message 1 as read', () => {
  const c = fresh()
  c.register('s1', id('bob'), 'box')
  const q = c.askQuestion('s1', 'why?', 'bob')
  c.answerQuestion(q.id, 's2', 'because', 'amy')
  assert.match(c.getNews('s1').mail[0].body, /because/)
  c.postMessage('s2', 'first message', 'bob')
  assert.equal(c.delivered('s2', 'bob')[0].read, false)
})

test('mail, cursors and receipts survive a restart; the state dir is created', () => {
  const a = fresh()
  a.register('s1', id('bob'), 'box')
  a.postMessage('s2', 'seen', null)
  a.getNews('s1')
  a.postMessage('s2', 'unread', 'bob')
  a.saveState()
  const b = fresh()
  b.loadState()
  const n = b.getNews('s1')
  assert.deepEqual([n.mail.map(m => m.body), n.chat.length], [['unread'], 0])
  assert.equal(b.delivered('s2', 'bob')[0].read, true)
  assert.equal(b.postMessage('s2', 'next', null).id, 3)
})

test('a corrupt state file is set aside, not fatal', t => {
  fs.writeFileSync(STATE, '{nope')
  const err = t.mock.method(console, 'error', () => {})
  const c = fresh()
  c.loadState()
  assert.equal(err.mock.callCount(), 1)
  assert.ok(fs.existsSync(STATE + '.bad'))
})

test('a failing save is reported once', t => {
  const err = t.mock.method(console, 'error', () => {})
  process.env.GRIMOIRE_COMMONS_STATE = path.join('/dev/null', 'x', 'commons.json')
  const c = fresh()
  c.saveState(); c.saveState()
  process.env.GRIMOIRE_COMMONS_STATE = STATE
  assert.equal(err.mock.callCount(), 1)
})
