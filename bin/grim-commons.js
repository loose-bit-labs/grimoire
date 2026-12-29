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
 * Session id: $CLAUDE_CODE_SESSION_ID, $QWEN_CODE_SESSION_ID, or set $GRIMOIRE_SESSION_ID for any other agent.
 * Role and name: $CLAUDE_CODE_ROLE / $CLAUDE_CODE_USER (or $GRIMOIRE_ROLE / $GRIMOIRE_NAME).
 * Resolves the server endpoint from lbl-config (like all other clients).
 */

const http = require('node:http')
const https = require('node:https')
const os   = require('node:os')
const url  = require('node:url')

// ── Endpoint resolution (lbl-config via lib/env — never a hardcoded host) ─────────────────

function resolveEndpoint () {
  if (process.env.GRIMOIRE_ENDPOINT) return process.env.GRIMOIRE_ENDPOINT
  const ep = require('../lib/env').lblEndpoint('grimoire')
  if (ep) return ep
  console.error('grim commons: no grimoire endpoint — set endpoints.grimoire in ~/.config/lbl-config.json (or GRIMOIRE_ENDPOINT)')
  process.exit(1)
}

const BASE = resolveEndpoint()

function getJSON (path, cb) {
  const u = new URL(path, BASE)
  const mod = u.protocol === 'https:' ? https : http
  const req = mod.get(u.toString(), (res) => readJSON(res, cb))
  req.on('error', cb)
  req.setTimeout(10000, () => req.destroy(new Error('timeout')))
}

// An error status calls back with the error AND the body (a refused claim says who holds it)
function readJSON (res, cb) {
  let data = ''
  res.on('data', c => { data += c })
  res.on('end', () => {
    let body
    try { body = JSON.parse(data) } catch { return cb(new Error(`HTTP ${res.statusCode}: not JSON`), null) }
    cb(res.statusCode >= 400 ? new Error(body.error || `HTTP ${res.statusCode}`) : null, body)
  })
}

function postJSON (path, body, cb) {
  const u = new URL(path, BASE)
  const payload = JSON.stringify(body)
  const mod = u.protocol === 'https:' ? https : http
  const req = mod.request(u.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
  }, (res) => readJSON(res, cb))
  req.on('error', cb)
  req.setTimeout(10000, () => req.destroy(new Error('timeout')))
  req.write(payload)
  req.end()
}

// ── Session identity ──────────────────────────────────────────────────────

// Must be the same on every call from one session: mail and read cursors are keyed to it.
const AGENT_SESSION = process.env.CLAUDE_CODE_SESSION_ID || process.env.QWEN_CODE_SESSION_ID ||
  process.env.GRIMOIRE_SESSION_ID || process.env.CLAUDE_SID

function sessionId () {
  return AGENT_SESSION || defaultHandle()   // no agent: one shared identity per user per box
}

function defaultHandle () {
  const who = `${os.userInfo().username}@${os.hostname()}`
  return AGENT_SESSION ? `${who}:${AGENT_SESSION.slice(0, 6)}` : who
}

// --flag=value or --flag value, from the CLI args (undefined when absent)
function flagValue (name) {
  const a = process.argv.slice(2)
  const eq = a.find(x => x.startsWith('--' + name + '='))
  if (eq) return eq.slice(name.length + 3)
  const i = a.indexOf('--' + name)
  return i >= 0 && a[i + 1] && !a[i + 1].startsWith('--') ? a[i + 1] : undefined
}

// Split args into known --flags (--flag=value or --flag value) and the remaining text.
// A flag with no value exits: a dropped --to would turn a private message into a broadcast.
function parseFlags (argv, names) {
  const flags = {}
  const text = []
  for (let i = 0; i < argv.length; i++) {
    const name = names.find(n => argv[i] === '--' + n || argv[i].startsWith('--' + n + '='))
    if (!name) { if (!argv[i].startsWith('--')) text.push(argv[i]); continue }
    const inline = argv[i] !== '--' + name
    const value = inline ? argv[i].slice(name.length + 3) : argv[++i]
    if (!value || (!inline && value.startsWith('--'))) { console.error(`grim commons: --${name} needs a value`); process.exit(1) }
    flags[name] = value
  }
  return { flags, text }
}

function senderName (m) {
  return m.name || String(m.from).slice(0, 12)
}

// Whole body, never cut: reading mail marks it read. Continuation lines line up under the first.
function fullBody (body, indent = '      ') {
  return String(body).trimEnd().split('\n').join('\n' + indent)
}

function sessionIdentity () {
  return {
    role: process.env.CLAUDE_CODE_ROLE || process.env.GRIMOIRE_ROLE || 'session',
    name: process.env.CLAUDE_CODE_USER || process.env.GRIMOIRE_NAME || defaultHandle(),
    focus: flagValue('focus'),
    crew: process.env.GRIMOIRE_CREW || ((process.env.CLAUDE_CODE_USER || process.env.GRIMOIRE_NAME || '').match(/^(.+)-[^-]+$/) || [])[1] || undefined,
  }
}

function sessionHost () {
  return os.hostname() || 'unknown'   // not $GRIMOIRE_HOST: that is the server's address
}

// ── Commands ──────────────────────────────────────────────────────────────

function printHelp () {
  console.log(`grim commons — inter-session presence + chat (The Commons)

Usage:
  grim commons who                      Live presence, grouped by kingdom
  grim commons say <msg> [--to <name>] [--room <r>]  To everyone, or to one name from \`who\`
  grim commons listen [--room <r>]      SSE stream (tavern feed)
  grim commons hail [--once]            Register/heartbeat presence (--once: one beat, exit)
  grim commons news [--quiet]           Mail + notices + tavern chat + open questions (read once; --quiet: silent when none)
  grim commons history [--room <r>] [--limit <n>]  Past messages, read or not
  grim commons notice <text>            Broadcast a notice to every session
  grim commons ask <text>               Post an open question (answers arrive via news)
  grim commons questions [--all|--closed]  List open questions
  grim commons answer <id> <text>       Answer a question (asker is notified)
  grim commons close <id>               Close a question
  grim commons say <msg> --to-crew=<crew|mine>   Message everyone in a crew
  grim commons peek <session|handle>    Look at unread mail WITHOUT marking it read
  grim commons delivered --to <who>     Were my messages delivered / read?
  grim commons claim --path <abs> [--note "…"]   Claim a path 30 min (exit 1 = held; holder is told). Re-run to refresh.
  grim commons release --path <abs>     Release a claim
  grim commons claims                   List live claims
  grim commons dream --text "…"         File work for the overnight Long Rest
  grim commons dreams [--all]           List filed (untaken) dreams
  grim commons hail --focus "<text>"    Publish what you're working on (shown in who)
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
        console.log(`  ${status} ${p.identity.name} [${p.identity.role}]${p.crew ? ' {' + p.crew + '}' : ''}${age}${p.focus ? ' — ' + p.focus : ''}`)
      }
    }
  })
}

function cmdSay (msg, to, room, crew) {
  postJSON('/api/commons', {
    from: sessionId(),
    name: sessionIdentity().name,
    body: msg,
    to,
    crew,
    room: room || 'tavern',
  }, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const { id, room: where, delivered = 0, parked } = data.message
    if (to && parked) console.log(`  #${id} → ${to}: nobody live under that name — held for them (see: grim commons who)`)
    else if (to || crew) console.log(`  #${id} → ${to || 'crew ' + crew}: delivered to ${delivered} session(s)`)
    else console.log(`  #${id} posted to ${where}`)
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
              console.log(`[${ts}] ${senderName(obj)}${obj.to ? ' → ' + obj.to : ''}: ${fullBody(obj.body)}`)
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
    // --once: single registration/refresh (for per-prompt hooks); otherwise stay resident
    if (args.includes('--once')) return
    // Keep alive — send heartbeats every 60s
    setInterval(() => {
      postJSON('/api/presence', {
        session_id: sessionId(),
        heartbeat: true,
      }, (e, data) => {
        if (e) return console.error(`heartbeat failed: ${e.message}`)
        // The server forgot us (dropped, or restarted without state): join again
        if (!data.ok) postJSON('/api/presence', { session_id: sessionId(), identity: sessionIdentity(), host: sessionHost() }, () => {})
      })
    }, 60000)
  })
}

function cmdNews () {
  postJSON('/api/commons/news', { session_id: sessionId(), identity: sessionIdentity(), host: sessionHost() }, (err, data) => {
    if (err) { if (!args.includes('--quiet')) console.error(err.message); process.exit(args.includes('--quiet') ? 0 : 1); return }
    const { mail = [], notices = [], chat = [], questions = [], skipped = 0 } = data
    if (!mail.length && !notices.length && !chat.length && !questions.length) {
      if (!args.includes('--quiet')) console.log('  (nothing new)')
      return
    }
    if (mail.length) {
      console.log(`\n  📬 ${mail.length} unread message(s):`)
      for (const m of mail) console.log(`    from ${senderName(m)}: ${fullBody(m.body)}`)
    }
    if (chat.length) {
      console.log(`\n  💬 ${chat.length} new in the tavern (to everyone):`)
      for (const m of chat) console.log(`    ${senderName(m)}: ${fullBody(m.body)}`)
    }
    if (notices.length) {
      console.log(`\n  📣 ${notices.length} notice(s):`)
      for (const m of notices) console.log(`    ${senderName(m)}: ${fullBody(m.body)}`)
    }
    if (questions.length) {
      console.log(`\n  ❓ ${questions.length} open question(s) — answer if you know: grim commons answer <id> "<text>"`)
      for (const q of questions) console.log(`    Q${q.id} from ${q.name}: ${fullBody(q.body)}`)
    }
    if (skipped) console.log(`\n  …and ${skipped} older — grim commons history [--room notices]`)
    console.log()
  })
}

function cmdHistory (room, limit) {
  getJSON(`/api/commons?room=${encodeURIComponent(room)}&limit=${limit}`, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const ms = data.messages || []
    if (!ms.length) { console.log(`  (nothing in ${room})`); return }
    for (const m of ms) console.log(`  #${m.id} ${new Date(m.at).toLocaleString('sv').slice(0, 16)} ${senderName(m)}${m.to ? ' → ' + m.to : ''}: ${fullBody(m.body)}`)
  })
}

function cmdNotice (msg) {
  postJSON('/api/commons/notice', { from: sessionId(), name: sessionIdentity().name, body: msg }, (err) => {
    if (err) { console.error(err.message); process.exit(1); return }
    console.log('  notice posted')
  })
}

function cmdAsk (msg) {
  postJSON('/api/commons/questions', { from: sessionId(), name: sessionIdentity().name, body: msg }, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    console.log(`  asked as Q${data.question.id} — answers will arrive via news`)
  })
}

function cmdQuestions (status) {
  getJSON(`/api/commons/questions?status=${status}`, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const qs = data.questions || []
    if (!qs.length) { console.log(`  (no ${status} questions)`); return }
    for (const q of qs) {
      console.log(`  Q${q.id} [${q.status}] ${q.name}: ${q.body}`)
      for (const a of q.answers) console.log(`      ↳ ${a.name}: ${a.body}`)
    }
  })
}

function cmdAnswer (id, text) {
  postJSON(`/api/commons/questions/${encodeURIComponent(id)}/answer`, { from: sessionId(), name: sessionIdentity().name, body: text }, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    console.log(`  answered Q${data.question.id}`)
  })
}

function cmdClose (id) {
  postJSON(`/api/commons/questions/${encodeURIComponent(id)}/close`, { by: sessionId() }, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    console.log(`  closed Q${data.question.id}`)
  })
}

function cmdPeek (who) {
  getJSON(`/api/commons/peek?who=${encodeURIComponent(who)}`, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const mail = data.mail || []
    if (!mail.length) { console.log('  (nothing unread — nothing marked read either)'); return }
    for (const m of mail) console.log(`  → ${m.parked ? 'handle ' : ''}${String(m.to).slice(0, 14)} ← ${senderName(m)}: ${fullBody(m.body)}`)
  })
}

function cmdDelivered (to) {
  getJSON(`/api/commons/delivered?from=${encodeURIComponent(sessionId())}&to=${encodeURIComponent(to)}`, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const r = data.receipts || []
    if (!r.length) { console.log('  (no messages from you to that recipient)'); return }
    for (const x of r) console.log(`  #${x.id} → ${String(x.to).slice(0, 14)}: ${x.read ? 'read ' + new Date(x.read_at).toISOString().slice(11, 19) : 'delivered, unread'}`)
  })
}

function cmdClaim (p, note) {
  postJSON('/api/commons/claim', { path: p, session_id: sessionId(), name: sessionIdentity().name, note }, (err, data) => {
    if (err && !data) { console.error(err.message); process.exit(2); return }
    if (data.ok) { console.log(`  claimed ${p} (30 min — re-run claim to refresh)`); return }
    console.log(`  HELD by ${data.holder.name}${data.holder.note ? ' — ' + data.holder.note : ''} (they've been told)`)
    process.exit(1)
  })
}

function cmdRelease (p) {
  postJSON('/api/commons/release', { path: p, session_id: sessionId() }, (err, data) => {
    if (err && !data) { console.error(err.message); process.exit(2); return }
    console.log(data.ok ? (data.released ? `  released ${p}` : '  (no claim on that path)') : `  not yours — held by ${data.holder.name}`)
    if (!data.ok) process.exit(1)
  })
}

function cmdClaims () {
  getJSON('/api/commons/claims', (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const cs = data.claims || []
    if (!cs.length) { console.log('  (no claims)'); return }
    for (const x of cs) console.log(`  ${x.path} — ${x.name}${x.note ? ' (' + x.note + ')' : ''} · ${Math.max(0, Math.round((x.expires - Date.now()) / 60000))}m left`)
  })
}

function cmdDream (text) {
  postJSON('/api/commons/dreams', { from: sessionId(), name: sessionIdentity().name, text }, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    console.log(`  filed dream #${data.dream.id} for the next Long Rest`)
  })
}

function cmdDreams (all) {
  getJSON(`/api/commons/dreams${all ? '?all=1' : ''}`, (err, data) => {
    if (err) { console.error(err.message); process.exit(1); return }
    const ds = data.dreams || []
    if (!ds.length) { console.log('  (no filed dreams)'); return }
    for (const d of ds) console.log(`  #${d.id}${d.taken ? ' [taken]' : ''} ${d.name}: ${d.text}`)
  })
}

// ── Main ──────────────────────────────────────────────────────────────────

// grim.js dispatches as: grim-commons.js commons <sub> ...; direct runs omit the leading name.
const args = process.argv.slice(2)
if (args[0] === 'commons') args.shift()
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
    const { flags, text: msgParts } = parseFlags(args.slice(1), ['to', 'room', 'to-crew'])
    const to = flags.to || null
    const crewArg = flags['to-crew'] || null
    const crew = crewArg === 'mine' ? sessionIdentity().crew : crewArg
    if (crewArg === 'mine' && !crew) { console.error('no crew set (GRIMOIRE_CREW, or a name like crew-member)'); process.exit(1) }
    const room = flags.room || 'tavern'
    if (msgParts.length === 0) { console.error('Usage: grim commons say <msg> [--to <sess>] [--room <r>]'); process.exit(1) }
    cmdSay(msgParts.join(' '), to, room, crew)
    break
  }
  case 'listen': {
    cmdListen(parseFlags(args.slice(1), ['room']).flags.room || 'tavern')
    break
  }
  case 'hail':
    cmdHail()
    break
  case 'news':
    cmdNews()
    break
  case 'history': {
    const { flags } = parseFlags(args.slice(1), ['room', 'limit'])
    cmdHistory(flags.room || 'tavern', Number(flags.limit) || 20)
    break
  }
  case 'notice':
  case 'ask': {
    const msg = args.slice(1).filter(a => !a.startsWith('--')).join(' ')
    if (!msg) { console.error(`Usage: grim commons ${cmd} <text>`); process.exit(1) }
    cmd === 'notice' ? cmdNotice(msg) : cmdAsk(msg)
    break
  }
  case 'questions':
    cmdQuestions(args.includes('--all') ? 'all' : args.includes('--closed') ? 'closed' : 'open')
    break
  case 'answer': {
    const [id, ...t] = args.slice(1).filter(a => !a.startsWith('--'))
    if (!id || !t.length) { console.error('Usage: grim commons answer <id> <text>'); process.exit(1) }
    cmdAnswer(id, t.join(' '))
    break
  }
  case 'peek':
    if (!args[1]) { console.error('Usage: grim commons peek <session|handle>'); process.exit(1) }
    cmdPeek(args[1])
    break
  case 'delivered': {
    const t = flagValue('to') || args[1]
    if (!t || t.startsWith('--')) { console.error('Usage: grim commons delivered --to <session|handle>'); process.exit(1) }
    cmdDelivered(t)
    break
  }
  case 'claim': {
    const p = flagValue('path')
    if (!p) { console.error('Usage: grim commons claim --path <abs> [--note "…"]'); process.exit(1) }
    cmdClaim(require('node:path').resolve(p), flagValue('note'))
    break
  }
  case 'release': {
    const p = flagValue('path')
    if (!p) { console.error('Usage: grim commons release --path <abs>'); process.exit(1) }
    cmdRelease(require('node:path').resolve(p))
    break
  }
  case 'claims':
    cmdClaims()
    break
  case 'dream': {
    const t = flagValue('text') || args.slice(1).filter(a => !a.startsWith('--')).join(' ')
    if (!t) { console.error('Usage: grim commons dream --text "…"'); process.exit(1) }
    cmdDream(t)
    break
  }
  case 'dreams':
    cmdDreams(args.includes('--all'))
    break
  case 'close':
    if (!args[1]) { console.error('Usage: grim commons close <id>'); process.exit(1) }
    cmdClose(args[1])
    break
  default:
    console.error(`Unknown command: ${cmd}`)
    printHelp()
    process.exit(1)
}
