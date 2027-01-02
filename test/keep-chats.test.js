'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { keepChats, DAYS } = require('../lib/keep-chats')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-chats-'))
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'))
const write = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f }

test('creates a missing settings file, once', () => {
  const f = path.join(dir, 'new', 'settings.json')
  assert.equal(keepChats(f), 'set')
  assert.equal(keepChats(f), 'kept')
  assert.deepEqual(read(f), { cleanupPeriodDays: DAYS })
})

test('raises a shorter time and keeps other settings', () => {
  const claude = write('claude.json', JSON.stringify({ model: 'x', cleanupPeriodDays: 30 }))
  assert.equal(keepChats(claude), 'set')
  assert.deepEqual(read(claude), { model: 'x', cleanupPeriodDays: DAYS })
  const qwen = write('qwen.json', JSON.stringify({ ui: { a: 1 }, general: { vimMode: true } }))
  assert.equal(keepChats(qwen, 'general'), 'set')
  assert.deepEqual(read(qwen), { ui: { a: 1 }, general: { vimMode: true, cleanupPeriodDays: DAYS } })
})

test('leaves a longer time alone', () => {
  const f = write('long.json', JSON.stringify({ cleanupPeriodDays: DAYS + 1 }))
  assert.equal(keepChats(f), 'kept')
  assert.equal(read(f).cleanupPeriodDays, DAYS + 1)
})

test('leaves a file it cannot parse alone', () => {
  const f = write('bad.json', '{ // comment\n}')
  assert.throws(() => keepChats(f))
  assert.equal(fs.readFileSync(f, 'utf8'), '{ // comment\n}')
})
