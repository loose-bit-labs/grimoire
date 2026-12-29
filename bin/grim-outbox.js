#!/usr/bin/env node
'use strict'

/**
 * grim-outbox.js — Outbox CLI (FR-1, phase 104)
 *
 * Subcommands:
 *   add <to> <msg> [--delay <seconds>]    Add a message
 *   list [--state <state>]                List messages
 *   cancel <id>                           Cancel a pending message
 *
 * Exit codes:
 *   0 — success
 *   1 — fatal error (no GRIMOIRE_ROOT, invalid input)
 */

const minimist = require('minimist')
const { config } = require('../lib/env')
const O = require('../lib/outbox')

function resolveDeliverBy(delayStr) {
  if (!delayStr) return null
  const n = parseInt(delayStr, 10)
  if (isNaN(n) || n < 0) {
    process.stderr.write('outbox add: --delay must be a non-negative number of seconds\n')
    process.exit(1)
  }
  return new Date(Date.now() + n * 1000).toISOString()
}

function fmtMessage(m) {
  const lines = [
    `  ${m.id}  ${m.state.padEnd(10)}  ${m.to}  ${m.msg.slice(0, 80)}`,
  ]
  if (m.deliverBy) lines.push(`           delayed until: ${m.deliverBy}`)
  if (m.attempt > 0) lines.push(`           attempt: ${m.attempt}`)
  if (m.deliveredAt) lines.push(`           delivered: ${m.deliveredAt}`)
  return lines.join('\n')
}

async function _main() {
  if (!config.root) {
    process.stderr.write('outbox: requires GRIMOIRE_ROOT (run on the KB host)\n')
    process.exit(1)
  }

  const argvStart = (process.argv[2] === 'outbox') ? 3 : 2 // grim.js passes its subcommand along
  const args = minimist(process.argv.slice(argvStart), {
    string: ['state', 'delay', '_'], // _: a Discord id is too big for a number
    alias: { h: 'help' },
  })

  if (args.help || args._.length === 0) {
    process.stdout.write(`grim outbox — paced output delivery (FR-1)

Usage:
  grim outbox add <to> <msg> [--delay <seconds>]    Add a message
  grim outbox list [--state <state>]                List messages
  grim outbox cancel <id>                           Cancel a pending message

States: pending, delivering, delivered, silent

`)
    return
  }

  const cmd = args._[0]

  if (cmd === 'add') {
    const to = args._[1]
    const msg = args._.slice(2).join(' ')
    if (!to || !msg) {
      process.stderr.write('outbox add: <to> <msg> required\n')
      process.exit(1)
    }
    const deliverBy = resolveDeliverBy(args.delay)
    const { id } = await O.add(config.root, { to, msg, deliverBy })
    process.stdout.write(`outbox added ${id} → ${to}${deliverBy ? ` (delayed)` : ''}\n`)
    return
  }

  if (cmd === 'list') {
    const messages = O.list(config.root, { state: args.state })
    if (!messages.length) {
      process.stdout.write('no messages\n')
      return
    }
    messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    process.stdout.write(`${messages.length} message(s):\n\n`)
    for (const m of messages) process.stdout.write(fmtMessage(m) + '\n\n')
    return
  }

  if (cmd === 'cancel') {
    const id = args._[1]
    if (!id) {
      process.stderr.write('outbox cancel: <id> required\n')
      process.exit(1)
    }
    const ok = await O.cancel(config.root, id)
    if (ok) {
      process.stdout.write(`message ${id} cancelled\n`)
    } else {
      process.stderr.write(`message ${id}: not found or not cancellable\n`)
      process.exit(1)
    }
    return
  }

  process.stderr.write(`outbox: unknown command "${cmd}" (try --help)\n`)
  process.exit(1)
}

_main()
