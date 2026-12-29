#!/usr/bin/env node
'use strict'

/**
 * grim-timers.js — Agent-set timer CLI (FR-3, phase 103)
 *
 * Subcommands:
 *   add <when> <action> [--params ...]   Create a timer
 *   list [--status <status>]             List timers
 *   cancel <id>                          Cancel a pending timer
 *
 * When formats:
 *   ISO 8601 timestamp: "2026-11-29T18:00:00.000Z"
 *   Relative: "in 30m", "in 2h", "in 1d"
 *
 * Actions:
 *   command  — run a shell command (-- <cmd>)
 *   research — enqueue a URL/term for later research (--url <url> | -- <term>)
 *
 * Exit codes:
 *   0 — success
 *   1 — fatal error (no GRIMOIRE_ROOT, invalid input)
 */

const minimist = require('minimist')
const { config } = require('../lib/env')
const T = require('../lib/timers')

// ── helpers ───────────────────────────────────────────────────────────────────

/** Resolve a when string to ISO 8601. */
function resolveWhen(when) {
  // "in Xm", "in Xh", "in 1d"
  const rel = when.match(/^in\s+(\d+)([mhd])$/)
  if (rel) {
    const n = parseInt(rel[1], 10)
    const unit = rel[2]
    let ms
    if (unit === 'm') ms = n * 60000
    else if (unit === 'h') ms = n * 3600000
    else ms = n * 86400000
    return new Date(Date.now() + ms).toISOString()
  }
  // Assume ISO 8601 — let the lib validate
  return when
}

/** Format a timer entry for display. */
function fmtTimer(t) {
  const lines = [
    `  ${t.id}  ${t.status.padEnd(8)}  ${t.when}`,
  ]
  if (t.action === 'command') {
    lines.push(`         command: ${t.params.command.slice(0, 120)}`)
  } else if (t.action === 'research') {
    lines.push(`         research: ${t.params.drop}`)
  }
  if (t.result) {
    lines.push(`         result:  ${t.result.slice(0, 120)}`)
  }
  return lines.join('\n')
}

// ── main ──────────────────────────────────────────────────────────────────────

async function _main() {
  // Need GRIMOIRE_ROOT — set by .env on the server
  if (!config.root) {
    process.stderr.write('timers: requires GRIMOIRE_ROOT (run on the KB host)\n')
    process.exit(1)
  }

  const argvStart = (process.argv[2] === 'timers') ? 3 : 2 // grim.js passes its subcommand along
  const args = minimist(process.argv.slice(argvStart), {
    string: ['status', 'url'],
    alias: { h: 'help' },
    unknown: [],
  })

  if (args.help || args._.length === 0) {
    process.stdout.write(`grim timers — agent-set timer store (FR-3)

Usage:
  grim timers add <when> <action>          Create a timer
  grim timers list [--status <status>]     List timers
  grim timers cancel <id>                  Cancel a pending timer

When formats:
  ISO 8601:    "2026-11-29T18:00:00.000Z"
  Relative:    "in 30m", "in 2h", "in 1d"

Actions:
  command  — run a shell command: add <when> command -- <cmd>
  research — enqueue research:    add <when> research --url <url>

Statuses: pending, firing, done, cancelled
`)
    return
  }

  const cmd = args._[0]

  if (cmd === 'add') {
    const when = resolveWhen(args._[1] || '')
    const action = args._[2] || ''
    if (!when || !action) {
      process.stderr.write('timers add: <when> <action> required\n')
      process.exit(1)
    }

    let params
    if (action === 'command') {
      // Everything after -- is the command
      const dashIdx = process.argv.indexOf('--')
      if (dashIdx === -1) {
        process.stderr.write('timers add command: need -- <command>\n')
        process.exit(1)
      }
      params = { command: process.argv.slice(dashIdx + 1).join(' ') }
    } else if (action === 'research') {
      // --url <url> or the remaining args as the search term
      if (args.url) {
        params = { drop: args.url }
      } else {
        const dashIdx = process.argv.indexOf('--')
        if (dashIdx === -1 || process.argv.length < dashIdx + 2) {
          process.stderr.write('timers add research: need --url <url> or -- <term>\n')
          process.exit(1)
        }
        params = { drop: process.argv.slice(dashIdx + 1).join(' ') }
      }
    } else {
      process.stderr.write(`timers add: unknown action "${action}" (use "command" or "research")\n`)
      process.exit(1)
    }

    const { id } = await T.add(config.root, { when, action, params })
    process.stdout.write(`timer added ${id} — ${action} at ${when}\n`)
    return
  }

  if (cmd === 'list') {
    const timers = T.list(config.root, { status: args.status })
    if (!timers.length) {
      process.stdout.write('no timers\n')
      return
    }
    timers.sort((a, b) => a.when.localeCompare(b.when))
    process.stdout.write(`${timers.length} timer(s):\n\n`)
    for (const t of timers) process.stdout.write(fmtTimer(t) + '\n\n')
    return
  }

  if (cmd === 'cancel') {
    const id = args._[1]
    if (!id) {
      process.stderr.write('timers cancel: <id> required\n')
      process.exit(1)
    }
    const ok = await T.cancel(config.root, id)
    if (ok) {
      process.stdout.write(`timer ${id} cancelled\n`)
    } else {
      process.stderr.write(`timer ${id}: not found or not cancellable\n`)
      process.exit(1)
    }
    return
  }

  process.stderr.write(`timers: unknown command "${cmd}" (try --help)\n`)
  process.exit(1)
}

_main()
