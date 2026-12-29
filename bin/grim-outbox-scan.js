#!/usr/bin/env node
'use strict'

/**
 * grim-outbox-scan.js — show outbox messages that are due (FR-1, phase 104)
 *
 * Read-only. Swandive (fLimfLaMs) delivers the outbox to Discord every 30s.
 * This used to run on a timer, claim messages, log them to the journal and mark
 * them delivered, so any message it reached before swandive was never sent.
 *
 * Exit codes:
 *   0 — done
 *   1 — fatal error (no GRIMOIRE_ROOT)
 */

const { config } = require('../lib/env')
const O = require('../lib/outbox')

function _main() {
  if (!config.root) {
    process.stderr.write('outbox-scan: requires GRIMOIRE_ROOT (run on the KB host)\n')
    process.exit(1)
  }
  const due = O.list(config.root).filter(m => O.isDue(m))
  if (!due.length) return
  process.stdout.write(`${due.length} message(s) due:\n`)
  for (const m of due) process.stdout.write(`  ${m.id}  ${m.to}  ${m.msg.slice(0, 120)}\n`)
}

_main()
