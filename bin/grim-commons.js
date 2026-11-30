#!/usr/bin/env node
'use strict'

/**
 * grim-commons — inter-session presence + chat (The Commons, phases 79–80).
 *
 * Usage:
 *   grim commons who                      # live presence, grouped by kingdom
 *   grim commons say <msg> [--to <sess>] [--room <r>]
 *   grim commons listen [--room <r>]      # SSE stream (the tavern feed)
 *   grim commons hail                     # register/heartbeat presence
 *   grim commons news                     # check for unread addressed messages
 *   grim commons --help
 *
 * Resolves session identity from $CLAUDE_CODE_SESSION_ID / $CLAUDE_CODE_ROLE / $CLAUDE_CODE_USER.
 * Resolves the server endpoint from lbl-config (like all other clients).
 */

const http = require('node:http')
const https = require('node:https')
const os   = require('node:os')
const url  = require('node:url')

// ── Endpoint resolution (same pattern as grimoire-client) ─────────────────

function resolveEndpoint () {
  if (process.env.GRIMOIRE_ENDPOINT) return process.env.GRIMOIRE_ENDPOINT
  try {
    const lbl = require(require('os').homedir() + '/.config/lbl-config.json')
    if (lbl.endpoints?.grimoire) return lbl.endpoints.grimoire
  } catch { /* fallback */ }
  return 'http://aid:3663'
}

const BASE = resolveEndpoint()

function getJSON (path, cb) {
  const u = new URL(path, BASE)
  const mod = u.protocol === 'https:' ? https : http
  mod.get(u.toString(), (res) => {
    let data = ''
    res.on('data', c => { data += c })
    res.on('end', () => {
      try { cb(null, JSON.parse(data)) }
      catch (e) { cb(e, null) }
    })
  }).on('error', cb).setTimeout(10000, () => { cb(new Error('timeout')); this.destroy() })
}

function postJSON (path, body, cb) {
  const u = new URL(path, BASE)
  const payload = JSON.stringify(body)
  const mod = u.protocol === 'https:' ? https : http
  const req = mod.request(u.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
  }, (res) => {
    let data = ''
    res.on('data', c => { data += c })
    res.on('end', () => {
      try { cb(null, JSON.parse(data)) }
      catch (e) { cb(e, null) }
    })
  })
  req.on('error', cb)
  req.setTimeout(10000, () => { req.destroy(); cb(new Error('timeout')) })
  req.write(payload)
  req.end()
}

function delJSON (path, body, cb) {
  const u = new URL(path, BASE)
  const payload = JSON.stringify(body || {})
  const mod = u.protocol === 'https:' ? https : http
  const req = mod.request(u.toString(), {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
  }, (res) => {
    let data = ''
    res.on('data', c => { data += c })
    res.on('end', () => {
      try { cb(null, JSON.parse(data)) }
      catch (e) { cb(e, null) }
    })
  })
  req.on('error', cb)
  req.setTimeout(10000, () => { req.destroy(); cb(new Error('timeout')) })
  req.write(payload)
  req.end()
}

// ── Session identity ──────────────────────────────────────────────────────

function sessionId () {
  return process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SID || `${os.hostname()}-${process.pid}`
}

function sessionIdentity () {
  return {
    role: process.env.CLAUDE_CODE_ROLE || process.env.GRIMOIRE_ROLE || 'session',
    name: process.env.CLAUDE_CODE_USER || process.env.GRIMOIRE_NAME || 'session',
  }
}

function sessionHost () {
  return process.env.GRIMOIRE_HOST || os.hostname() || 'unknown'
}

// ── Commands ──────────────────────────────────────────────────────────────

function printHelp () {
  console.log(`grim commons — inter-session presence + chat (The Commons)

Usage:
  grim commons who                      Live presence, grouped by kingdom
  grim commons say <msg> [--to <sess>] [--room <r>]
  grim commons listen [--room <r>]      SSE stream (tavern feed)
  grim commons hail                     Register/heartbeat presence
  grim commons news                     Check unread addressed messages
  grim commons --help`)
}

async function cmdWho () {
  getJSON('/api/presence', (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const list = data.presence || []
    // Group by host
    const byHost = {}
    for (const p of list) {
      if (!byHost[p.host]) byHost[p.host] = []
      byHost[p.host].push(p)
    }
    const hosts = Object.keys(byHost).sort()
    if (hosts.length === 0) {
      console.log('  (no one here)')
      return
    }
    for (const h of hosts) {
      console.log(`\n${h}`)
      for (const p of byHost[h]) {
        const status = p.status === 'here' ? '🟢' : '🟡'
        const age = p.status === 'here' ? '' : ` (${Math.round((Date.now() - p.last_seen) / 1000)}s since heartbeat)`
        console.log(`  ${status} ${p.identity.name} [${p.identity.role}]${age}`)
      }
    }
  })
}

function cmdSay (msg, to, room) {
  postJSON('/api/commons', {
    from: sessionId(),
    body: msg,
    to,
    room: room || 'tavern',
  }, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    console.log(`  sent${to ? ` → ${to}` : ' (broadcast)'} to ${data.message.room}`)
  })
}

function cmdListen (room) {
  const u = new URL('/api/commons/stream', BASE)
  const mod = u.protocol === 'https:' ? https : http
  const req = mod.get(u.toString(), (res) => {
    let buf = ''
    res.on('data', chunk => {
      buf += chunk
      // Parse SSE events
      while (buf.includes('\n\n')) {
        const block = buf.substring(0, buf.indexOf('\n\n'))
        buf = buf.substring(buf.indexOf('\n\n') + 2)
        // Parse event + data
        const lines = block.split('\n')
        let event = null, data = null
        for (const line of lines) {
          if (line.startsWith('event: ')) event = line.slice(7)
          if (line.startsWith('data: ')) data = line.slice(6)
        }
        if (event && data) {
          try {
            const obj = JSON.parse(data)
            if (room && event === 'commons:message' && obj.room !== room) continue
            const ts = new Date().toISOString().slice(11, 19)
            if (event.startsWith('presence:')) {
              const pEvent = event.split(':')[1]
              console.log(`[${ts}] PRESENCE ${pEvent}: ${obj.identity.name} [${obj.identity.role}] @ ${obj.host}`)
            } else {
              console.log(`[${ts}] ${obj.from}: ${obj.body.slice(0, 120)}`)
            }
          } catch { /* skip unparseable */ }
        }
      }
    })
    res.on('error', e => { console.error(e.message) })
  })
  req.on('error', e => { console.error(e.message); process.exit(1) })
  req.setTimeout(0)  // no timeout — this runs until Ctrl+C
}

function cmdHail () {
  postJSON('/api/presence', {
    session_id: sessionId(),
    identity: sessionIdentity(),
    host: sessionHost(),
  }, (err) => {
    if (err) { console.error(err.message); process.exit(1); return }
    console.log(`  hailed: ${sessionIdentity().name} [${sessionIdentity().role}] @ ${sessionHost()}`)
    // Keep alive — send heartbeats every 60s
    setInterval(() => {
      postJSON('/api/presence', {
        session_id: sessionId(),
        heartbeat: true,
      }, (e) => {
        if (e) console.error(`heartbeat failed: ${e.message}`)
      })
    }, 60000)
  })
}

function cmdNews () {
  getJSON(`/api/commons/doorbell?session_id=${encodeURIComponent(sessionId())}`, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const msgs = data.doorbell || []
    if (msgs.length === 0) {
      console.log('  (no unread messages)')
      return
    }
    const ts = new Date().toISOString().slice(11, 19)
    console.log(`\n  📬 ${msgs.length} unread message(s):\n`)
    for (const m of msgs) {
      console.log(`  [${ts}] from ${m.from}: ${m.body.slice(0, 200)}`)
    }
    console.log()
    // Clear the doorbell
    delJSON('/api/commons/doorbell', { session_id: sessionId() })
  })
}

// ── Main ──────────────────────────────────────────────────────────────────

const args = process.argv.slice(2)
const cmd = (args[0] || '').replace(/^-+/, '')

if (cmd === 'help' || cmd === '--help' || cmd === '-h' || !cmd) {
  printHelp()
  process.exit(0)
}

switch (cmd) {
  case 'who':
    cmdWho()
    break
  case 'say': {
    const rest = args.slice(1)
    const toM = rest.find(a => a.startsWith('--to='))
    const roomM = rest.find(a => a.startsWith('--room='))
    const to = toM ? toM.slice(5) : null
    const room = roomM ? roomM.slice(7) : 'tavern'
    // Find the first non-flag argument as the message
    const msgParts = rest.filter(a => !a.startsWith('--'))
    if (msgParts.length === 0) { console.error('Usage: grim commons say <msg> [--to <sess>] [--room <r>]'); process.exit(1) }
    cmdSay(msgParts.join(' '), to, room)
    break
  }
  case 'listen': {
    const room = args.find(a => a.startsWith('--room='))
    cmdListen(room ? room.slice(7) : 'tavern')
    break
  }
  case 'hail':
    cmdHail()
    break
  case 'news':
    cmdNews()
    break
  default:
    console.error(`Unknown command: ${cmd}`)
    printHelp()
    process.exit(1)
}
