'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert')
const fs   = require('node:fs')
const os   = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { DatabaseSync } = require('node:sqlite')
const { Backup } = require('../bin/grim-backup')

describe('grim backup', () => {
  let tmp, dir, source, live
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grim-backup-test-'))
    dir = path.join(tmp, 'out')
    source = path.join(tmp, 'live.db')
    live = new DatabaseSync(source)
    live.exec("PRAGMA journal_mode=WAL; CREATE TABLE m (t TEXT); INSERT INTO m VALUES ('hello')")
  })
  afterEach(() => { live.close(); fs.rmSync(tmp, { recursive: true, force: true }) })

  it('copies a database that is open, including rows still in the WAL', () => {
    assert.deepStrictEqual(new Backup({ databases: { npc: source }, dir }).run('2026-01-02'), [])
    const restored = path.join(tmp, 'restored.db')
    fs.writeFileSync(restored, zlib.gunzipSync(fs.readFileSync(path.join(dir, 'npc-2026-01-02.db.gz'))))
    const db = new DatabaseSync(restored)
    assert.strictEqual(db.prepare('SELECT t FROM m').get().t, 'hello')
    db.close()
    assert.deepStrictEqual(fs.readdirSync(dir), ['npc-2026-01-02.db.gz'], 'no temp files left')
  })

  it('reports a missing database and still backs up the others', () => {
    const missing = path.join(tmp, 'nope.db')
    const failures = new Backup({ databases: { gone: missing, npc: source }, dir }).run('2026-01-02')
    assert.strictEqual(failures.length, 1)
    assert.match(failures[0], /^gone:/)
    assert.ok(!fs.existsSync(missing), 'must not create the missing database')
    assert.ok(fs.existsSync(path.join(dir, 'npc-2026-01-02.db.gz')))
  })

  it('prunes only its own old copies', () => {
    const b = new Backup({ databases: { npc: source }, dir, keep: 2 })
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'npc-other-2020-01-01.db.gz'), '')
    for (const d of ['2026-01-01', '2026-01-02', '2026-01-03']) b.run(d)
    assert.deepStrictEqual(fs.readdirSync(dir).sort(),
      ['npc-2026-01-02.db.gz', 'npc-2026-01-03.db.gz', 'npc-other-2020-01-01.db.gz'])
  })
})
