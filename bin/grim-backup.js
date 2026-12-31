#!/usr/bin/env node
'use strict'

/**
 * grim-backup.js — nightly copies of the SQLite databases git does not cover
 *
 * Takes a consistent copy of each database while it is in use, checks it,
 * compresses it, and optionally copies the folder to another machine.
 *
 * Usage:
 *   grim backup    back up everything in the config
 *
 * Config: ~/.config/grimoire/backup.json
 *   { "databases": { "<label>": "<path>", … },
 *     "dir": "<folder, ideally on another disk>",
 *     "remote": "<rsync target, e.g. host:path>",   (optional)
 *     "keep": 30 }                                  (days kept in dir)
 *
 * Old copies are pruned from dir only. The remote is never pruned, so losing
 * the local folder cannot delete the remote history.
 *
 * Restore: stop whatever uses the database, move the old .db, -wal and -shm
 * files away, then `gunzip -c <label>-<date>.db.gz > <path>`.
 *
 * Exit codes: 0 — all copied   1 — anything failed (the rest is still attempted)
 */

const fs   = require('node:fs')
const os   = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { execFileSync } = require('node:child_process')

const HOME   = os.homedir()
const CONFIG = path.join(HOME, '.config', 'grimoire', 'backup.json')
const expand = p => p.replace(/^~(?=\/|$)/, HOME)

class Backup {
  constructor({ databases, dir, remote, keep = 30 } = {}) {
    if (!databases || !Object.keys(databases).length || !dir) throw new Error(`set databases and dir in ${CONFIG}`)
    if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be a whole number of days, 1 or more')
    this.databases = databases
    this.dir = expand(dir)
    this.remote = remote
    this.keep = keep
  }

  /** Copy one database to <label>-<date>.db.gz. Returns the file written. */
  copy(label, source, date) {
    const { DatabaseSync } = require('node:sqlite')
    const tmp = path.join(this.dir, `.${label}.tmp.db`)
    const out = path.join(this.dir, `${label}-${date}.db.gz`)
    fs.rmSync(tmp, { force: true })
    try {
      const db = new DatabaseSync(expand(source), { readOnly: true, timeout: 10000 })
      try { db.prepare('VACUUM INTO ?').run(tmp) } finally { db.close() }

      const copy = new DatabaseSync(tmp, { readOnly: true })
      try {
        const { integrity_check: result } = copy.prepare('PRAGMA integrity_check').get()
        if (result !== 'ok') throw new Error(`integrity check: ${result}`)
      } finally { copy.close() }

      fs.writeFileSync(`${out}.tmp`, zlib.gzipSync(fs.readFileSync(tmp)), { mode: 0o600 })
      fs.renameSync(`${out}.tmp`, out)
      return out
    } finally { fs.rmSync(tmp, { force: true }) }
  }

  /** Keep the newest copies of one label. */
  prune(label) {
    const mine = fs.readdirSync(this.dir)
      .filter(f => f.startsWith(`${label}-`) && /^\d{4}-\d\d-\d\d\.db\.gz$/.test(f.slice(label.length + 1)))
      .sort()
    for (const f of mine.slice(0, -this.keep)) fs.rmSync(path.join(this.dir, f))
  }

  send() {
    execFileSync('rsync', ['-a', '--chmod=D700,F600', '--include=*.db.gz', '--exclude=*',
      '-e', 'ssh -o BatchMode=yes -o ConnectTimeout=15', `${this.dir}/`, `${this.remote}/`],
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000 })
  }

  /** Returns the list of failures; empty means everything was backed up. */
  run(date = new Date().toLocaleDateString('sv')) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const failures = []
    const attempt = (what, fn) => {
      try { fn() } catch (e) { failures.push(`${what}: ${e.stderr?.toString().trim() || e.message}`) }
    }
    for (const [label, source] of Object.entries(this.databases)) {
      attempt(label, () => {
        const out = this.copy(label, source, date)
        console.log(`grim backup: ${path.basename(out)} (${Math.ceil(fs.statSync(out).size / 1024)} KB)`)
        this.prune(label)
      })
    }
    if (this.remote) attempt('remote copy', () => { this.send(); console.log('grim backup: copied to remote') })
    return failures
  }
}

function _main() {
  if (process.argv.includes('--help')) return console.log(`grim backup   (config: ${CONFIG})`)
  const failures = new Backup(JSON.parse(fs.readFileSync(CONFIG, 'utf8'))).run()
  for (const f of failures) console.error(`grim backup: FAILED ${f}`)
  if (failures.length) process.exit(1)
}

if (require.main === module) {
  try { _main() } catch (e) { console.error(`grim backup: ${e.message}`); process.exit(1) }
}

module.exports = { Backup }
