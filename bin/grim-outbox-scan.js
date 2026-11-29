#!/usr/bin/env node
'use strict'

/**
 * grim-outbox-scan.js — Outbox scanner (FR-1, phase 104)
 *
 * Finds pending messages, delivers them, marks as delivered.
 * Designed to run via systemd timer every 5 minutes on the KB host.
 *
 * In v1: logs each delivery to journal. Actual Discord/external
 * delivery is handled by Swandive (in flimflams repo) later.
 *
 * Usage:
 *   grim outbox-scan                    Scan and deliver messages
 *   grim outbox-scan --dry-run          List due messages without delivering
 *
 * Exit codes:
 *   0 — scan complete
 *   1 — fatal error (no GRIMOIRE_ROOT)
 */

const { config } = require('../lib/env')
const O = require('../lib/outbox')

async function _main() {
  if (!config.root) {
    process.stderr.write('outbox-scan: requires GRIMOIRE_ROOT (run on the KB host)\n')
    process.exit(1)
  }

  const args = require('minimist')(process.argv.slice(2), {
    boolean: ['dry-run'],
  })

  const due = await O.scan(config.root)
  if (!due.length) {
    return
  }

  if (args['dry-run']) {
    process.stdout.write(`${due.length} message(s) due:\n`)
    for (const m of due) {
      process.stdout.write(`  ${m.id}  ${m.to}  ${m.msg.slice(0, 120)}\n`)
    }
    return
  }

  let delivered = 0
  let errors = 0

  for (const m of due) {
    try {
      // v1: log delivery to journal (no external delivery)
      process.stderr.write(
        `outbox-deliver: ${m.id} → ${m.to}: ${m.msg.slice(0, 200)}\n`
      )
      await O.complete(config.root, m.id)
      delivered++
    } catch (e) {
      process.stderr.write(`outbox-error: ${m.id}: ${String(e.message).slice(0, 200)}\n`)
      errors++
    }
  }

  process.stderr.write(
    `outbox-scan: ${delivered} delivered${errors ? `, ${errors} errors` : ''}\n`
  )
}

_main()
