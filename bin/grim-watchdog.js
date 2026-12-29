#!/usr/bin/env node
'use strict'

/**
 * grim-watchdog.js — tells a human when a user service or its log goes bad
 *
 * Checks every systemd user service (failed, or restarting repeatedly) and every
 * *.log under ~/data/logs (bursts of pino errors, runaway size). Sends one Discord
 * DM when something breaks, a daily reminder while it stays broken, and one when
 * it clears.
 *
 * It calls Discord directly on purpose: going through the outbox would need
 * swandive to be up, and swandive is one of the things being watched.
 *
 * Usage:
 *   grim watchdog              check and send
 *   grim watchdog --dry-run    print what is wrong; send and save nothing
 *   grim watchdog --test       send a test message
 *
 * Config: ~/.config/grimoire/watchdog.json
 *   { "channelId": "…", "botConfig": "<json file with a token>",
 *     "ignore": ["regex", …], plus any threshold from lib/watchdog.js }
 *
 * Exit codes: 0 — checked (issues or not)   1 — could not check or could not send
 */

const fs   = require('node:fs')
const os   = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const W = require('../lib/watchdog')

const HOME       = os.homedir()
const CONFIG     = path.join(HOME, '.config', 'grimoire', 'watchdog.json')
const STATE      = path.join(HOME, '.local', 'state', 'grimoire', 'watchdog.json')
const LOG_ROOT   = path.join(HOME, 'data', 'logs')
const MAX_READ   = 8 * 1024 * 1024
const ERROR_LINE = /"level":(50|60)\b/g

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw new Error(`${file}: ${e.message}`)
  }
}

class Watchdog {
  constructor(config) {
    this.config = config
    this.ignore = (config.ignore || []).map(s => new RegExp(s))
  }

  units() {
    const out = execFileSync('systemctl', ['--user', 'show', '--type=service', '--all',
      '--property=Id,ActiveState,NRestarts,LoadState', '*.service'], { encoding: 'utf8' })
    return out.trim().split('\n\n')
      .map(block => Object.fromEntries(block.split('\n').map(l => {
        const i = l.indexOf('=')
        return [l.slice(0, i), l.slice(i + 1)]
      })))
      .filter(u => u.Id && u.LoadState === 'loaded' && !this.ignore.some(r => r.test(u.Id)))
      .map(u => ({ name: u.Id.replace(/\.service$/, ''), active: u.ActiveState, restarts: Number(u.NRestarts) || 0 }))
  }

  /** Count errors written since the last check. A log seen for the first time starts at its end. */
  logs(offsets) {
    const next = {}
    const found = []
    const files = fs.existsSync(LOG_ROOT)
      ? fs.readdirSync(LOG_ROOT, { recursive: true }).filter(f => f.endsWith('.log'))
      : []
    for (const name of files) {
      if (this.ignore.some(r => r.test(name))) continue
      const file = path.join(LOG_ROOT, name)
      let size
      try { size = fs.statSync(file).size } catch { continue }
      let from = offsets[name] ?? size
      if (from > size) from = 0 // truncated or rotated
      from = Math.max(from, size - MAX_READ)
      next[name] = size
      found.push({ name, sizeMb: size / 1048576, newErrors: this._errors(file, from, size) })
    }
    return { logs: found, offsets: next }
  }

  _errors(file, from, to) {
    if (to <= from) return 0
    const buffer = Buffer.alloc(to - from)
    const fd = fs.openSync(file, 'r')
    try { fs.readSync(fd, buffer, 0, buffer.length, from) } finally { fs.closeSync(fd) }
    return (buffer.toString('latin1').match(ERROR_LINE) || []).length
  }

  async send(text) {
    const { channelId, botConfig } = this.config
    if (!channelId || !botConfig) throw new Error(`set channelId and botConfig in ${CONFIG}`)
    const { token } = readJson(botConfig.replace(/^~/, HOME), {})
    if (!token) throw new Error(`no token in ${botConfig}`)
    const content = `**watchdog @ ${os.hostname()}**\n${text}`.slice(0, 1990)
    const res = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`Discord answered ${res.status}`)
  }

  async run({ dryRun = false } = {}) {
    const old = readJson(STATE, {})
    const { logs, offsets } = this.logs(old.offsets || {})
    const { issues, state } = W.evaluate({ units: this.units(), logs }, old, Date.now(), this.config)
    const { open, message } = W.report(issues, old.open, Date.now(), this.config)
    console.log(message || `ok — ${Object.keys(open).length} known issue(s), nothing new`)
    if (dryRun) return

    let failure = null
    if (message) await this.send(message).catch(e => { failure = e })
    // An unsent report keeps the old open list, so the next run tries again.
    this._save({ ...state, offsets, open: failure ? (old.open || {}) : open })
    if (failure) throw failure
  }

  _save(state) {
    fs.mkdirSync(path.dirname(STATE), { recursive: true })
    fs.writeFileSync(`${STATE}.tmp`, JSON.stringify(state))
    fs.renameSync(`${STATE}.tmp`, STATE)
  }
}

async function _main() {
  const args = require('minimist')(process.argv.slice(2), { boolean: ['dry-run', 'test', 'help'] })
  if (args.help) return console.log('grim watchdog [--dry-run|--test]   (config: ~/.config/grimoire/watchdog.json)')
  const dog = new Watchdog(readJson(CONFIG, {}))
  if (args.test) return await dog.send('🧪 test message, nothing is wrong')
  await dog.run({ dryRun: args['dry-run'] })
}

_main().catch(e => { console.error(`watchdog: ${e.message}`); process.exit(1) })
