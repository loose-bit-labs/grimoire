#!/usr/bin/env node
'use strict'

/**
 * grim-timer-scan.js — Timer scanner (FR-3, phase 103)
 *
 * Finds due timers, executes their actions, marks them done.
 * Designed to run via systemd timer every 5 minutes on the KB host.
 *
 * Actions:
 *   command  — executes the command via child_process, captures stdout
 *   research — enqueues the drop in the research queue
 *
 * Usage:
 *   grim timer-scan                    Scan and fire due timers
 *   grim timer-scan --dry-run          List due timers without firing
 *
 * Exit codes:
 *   0 — scan complete (zero or more timers fired)
 *   1 — fatal error (no GRIMOIRE_ROOT)
 */

const { execFileSync } = require('node:child_process')
const { config } = require('../lib/env')
const T = require('../lib/timers')
const rq = require('../lib/research-queue')

// ── action executors ────────────────────────────────────────────────────────

/** Execute a command action. Returns stdout (truncated) or throws. */
function execCommand(cmd) {
  try {
    const out = execFileSync('/bin/sh', ['-c', cmd], {
      encoding: 'utf8',
      timeout: 300000, // 5 min timeout per timer command
      maxBuffer: 512 * 1024,
    })
    return out.trim().slice(0, 1024)
  } catch (e) {
    // Capture stderr on failure
    const msg = e.stderr ? e.stderr.toString().trim() : String(e.message)
    throw new Error(msg.slice(0, 1024))
  }
}

/** Enqueue a research action. Returns the queue id or throws. */
async function execResearch(drop) {
  const result = await rq.submit(config.root, { drop })
  return result.duplicate
    ? `already queued ${result.id}`
    : `queued ${result.id}`
}

// ── main ─────────────────────────────────────────────────────────────────────

async function _main() {
  if (!config.root) {
    process.stderr.write('timer-scan: requires GRIMOIRE_ROOT (run on the KB host)\n')
    process.exit(1)
  }

  const args = require('minimist')(process.argv.slice(2), {
    boolean: ['dry-run'],
  })

  const due = await T.scan(config.root)
  if (!due.length) {
    // Quiet — nothing to do (no log line needed)
    return
  }

  if (args['dry-run']) {
    process.stdout.write(`${due.length} timer(s) due:\n`)
    for (const t of due) {
      process.stdout.write(`  ${t.id}  ${t.when}  ${t.action}`)
      if (t.action === 'command') process.stdout.write(`  — ${t.params.command}`)
      else process.stdout.write(`  — ${t.params.drop}`)
      process.stdout.write('\n')
    }
    return
  }

  let fired = 0
  let errors = 0

  for (const t of due) {
    try {
      if (t.action === 'command') {
        const result = execCommand(t.params.command)
        await T.complete(config.root, t.id, { result })
      } else if (t.action === 'research') {
        const result = await execResearch(t.params.drop)
        await T.complete(config.root, t.id, { result })
      }
      fired++
    } catch (e) {
      await T.error(config.root, t.id, { message: e.message })
      errors++
    }
  }

  // Brief summary to stderr (not stdout — stdout is for dry-run only)
  process.stderr.write(
    `timer-scan: ${fired} fired${errors ? `, ${errors} errors` : ''}\n`
  )
}

_main()
