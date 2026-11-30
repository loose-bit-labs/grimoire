#!/usr/bin/env node
'use strict'

/**
 * grim-rest-curation-scan.js — Scheduled KB curation scanner (FR-4, phase 106)
 *
 * Runs `grim rest --curate` (deterministic KB health scan) and saves
 * the report to data/curation/ with a timestamped filename.
 *
 * Designed to run via systemd timer on the KB host.
 *
 * Output:
 *   - Journal: one-line summary (entities, edges, orphans, stale, merges)
 *   - File: data/curation/YYYY-MM-DDTHH-mm-ss.json (append-only log)
 *
 * Usage:
 *   grim rest-curation-scan          Run scan, save report
 *   grim rest-curation-scan --dry-run  Print summary without saving
 *
 * Exit codes:
 *   0 — scan complete
 *   1 — fatal error (no GRIMOIRE_ROOT or scan failure)
 */

const { requireMode } = require('../lib/env')
const { curate } = require('../bin/grim-rest')

requireMode('local')

async function _main() {
  const root = process.env.GRIMOIRE_ROOT
  if (!root) {
    process.stderr.write('rest-curation-scan: requires GRIMOIRE_ROOT (run on the KB host)\n')
    process.exit(1)
  }

  const report = await curate()

  process.stderr.write(
    `rest-curation: ${report.summary.entities} entities, ${report.summary.edges} edges, ` +
    `${report.summary.orphans} orphans, ${report.summary.stale} stale, ` +
    `${report.summary.mergeSuggestions} merge suggestions\n`
  )

  if (report.summary.orphans === 0 && report.summary.stale === 0 && report.summary.mergeSuggestions === 0) {
    process.stderr.write('rest-curation: graph is healthy — nothing to curate\n')
    return
  }

  // Save report to data/curation/
  const fs = require('fs')
  const path = require('path')
  const curationDir = path.join(root, 'data', 'curation')
  fs.mkdirSync(curationDir, { recursive: true })

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(curationDir, `${timestamp}.json`)
  fs.writeFileSync(file, JSON.stringify(report, null, 2))

  process.stderr.write(`rest-curation: report saved to ${file}\n`)
}

_main().catch(e => {
  process.stderr.write(`rest-curation-scan: error: ${String(e.message)}\n`)
  process.exit(1)
})
