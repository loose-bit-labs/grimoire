'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { ensureMailHook } = require('../lib/qwen-hook')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qwen-hook-'))
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'))

test('creates the settings file with the hook, once', () => {
  const f = path.join(dir, 'new', 'settings.json')
  assert.equal(ensureMailHook(f), 'added')
  assert.equal(ensureMailHook(f), 'present')
  assert.equal(read(f).hooks.UserPromptSubmit.length, 1)
})

test('keeps existing settings and hooks', () => {
  const f = path.join(dir, 'mine.json')
  const mine = { hooks: [{ type: 'command', command: 'echo mine' }] }
  fs.writeFileSync(f, JSON.stringify({ ui: { theme: 'x' }, hooks: { Stop: [mine], UserPromptSubmit: [mine] } }))
  assert.equal(ensureMailHook(f), 'added')
  const s = read(f)
  assert.equal(s.ui.theme, 'x')
  assert.deepEqual(s.hooks.Stop, [mine])
  assert.deepEqual(s.hooks.UserPromptSubmit[0], mine)
  assert.equal(s.hooks.UserPromptSubmit.length, 2)
})

test('leaves a file it cannot parse alone', () => {
  const f = path.join(dir, 'bad.json')
  fs.writeFileSync(f, '{ // comment\n}')
  assert.throws(() => ensureMailHook(f))
  assert.equal(fs.readFileSync(f, 'utf8'), '{ // comment\n}')
})
