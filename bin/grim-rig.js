#!/usr/bin/env node
'use strict'

/**
 * grim-rig.js — Homelab AI service monitor (sensor layer)
 *
 * Shows VRAM headroom and service status across all boxes at a glance.
 * Phase 1 is read-only. Phase 2 (not built) adds start/stop control.
 *
 * Design principle: sensors before control plane — don't build the switch
 * until you can see what it's switching.
 *
 * CLI:
 *   grim rig                             Show all boxes (default: status)
 *   grim rig status [--json]             Machine-readable output
 *   grim rig up <service> [--box <name>] systemctl start
 *   grim rig down <service> [--box]      systemctl stop
 *
 * ── Config ────────────────────────────────────────────────────────────────────
 * The box LIST is derived from the KB registry (tag: hardware/inventory) via
 * lib/fleet.js — a newly-registered box appears with no hand-edit.
 * $GRIMOIRE_ROOT/rig.json is a keyed service-check overlay only (per-host
 * `services`); copy rig.example.json from the engine root as a template.
 * That file is never committed to the engine repo.
 *
 * ── Service checks ────────────────────────────────────────────────────────────
 * HTTP probe: `curl -sf --max-time N <url>` — up if curl exits 0
 * pgrep:      `pgrep -f <pattern>` — up if any matching process exists
 *
 * ── SSH ───────────────────────────────────────────────────────────────────────
 * BatchMode=yes means key-based auth only — no interactive prompts.
 * Local detection: if hostname matches box.aliases, runs bash directly.
 *
 * Each service in rig.json may include a "unit" field to override the systemctl
 * unit name (defaults to service name). Requires passwordless sudo or root SSH.
 */

const { exec }   = require('node:child_process')
const fs         = require('node:fs')
const os         = require('node:os')
const path       = require('node:path')
const minimist   = require('minimist')
const { config, isLocal, lblEndpoint } = require('../lib/env')
const { loadFleet } = require('../lib/fleet')
const { scanProjects, projectStatus, toPrometheus } = require('../lib/hmm')
const { probeLlama, renderProbe, probeToProm } = require('../lib/llama-probe')
const rigDns = require('../lib/rig-dns')
const { runningServices, runningLlms, amdSysfsGpus, fillAmdVram } = require('../lib/rig-running')

const LOCAL_HOSTNAME = os.hostname().toLowerCase()

/**
 * Fetch a JSON endpoint with timeout. Returns parsed object or throws.
 */
function fetchJson(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs)
    http.get(url, { signal: AbortSignal.timeout(timeoutMs) }, res => {
      clearTimeout(timer)
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`))
      let body = ''
      res.on('data', c => { body += c })
      res.on('end', () => {
        try { resolve(JSON.parse(body)) }
        catch (e) { reject(new Error(`invalid JSON: ${e.message}`)) }
      })
    }).on('error', e => { clearTimeout(timer); reject(e) })
  })
}

// ── Load box config ───────────────────────────────────────────────────────────

async function loadBoxes() {
  const boxes = await loadFleet(config)

  if (boxes.length === 0) {
    const examplePath = path.join(__dirname, '..', 'rig.example.json')
    console.error('grim rig: fleet roster is empty — no boxes in the KB registry and no rig.json overlay.')
    console.error(`  Registry: ${config.root ? `${config.root}/entities (tag: hardware/inventory)` : 'no local KB — client boxes resolve the registry via the server'}`)
    console.error(`  Overlay:  ${config.root ? path.join(config.root, 'rig.json') : 'n/a'} (service-checks only — copy ${examplePath} as a template)`)
    process.exit(1)
  }

  return boxes
}

/**
 * Upsert a box into rig.json — idempotent, preserves existing formatting.
 * If box already exists (match on host or any alias), no-op → { added: false }.
 * Else appends { host, label, aliases:[host], services:[], note:"auto-onboarded <date>" }.
 */
function upsertBox(rigPath, box) {
  const { host, label = host, aliases = [host] } = box
  const now = new Date().toISOString().slice(0, 10)

  // Read existing rig.json
  let rigs
  try {
    rigs = JSON.parse(fs.readFileSync(rigPath, 'utf8'))
  } catch (e) {
    throw new Error(`upsertBox: failed to read ${rigPath} — ${e.message}`)
  }

  // Check for existing match on host or any alias
  const existing = rigs.find(b => {
    if (b.host === host) return true
    const bAliases = Array.isArray(b.aliases) ? b.aliases : []
    return bAliases.includes(host) || aliases.some(a => a === b.host || bAliases.includes(a))
  })
  if (existing) return { added: false }

  // Append new box, preserving 2-space formatting
  rigs.push({ host, label, aliases, services: [], note: `auto-onboarded ${now}` })
  fs.writeFileSync(rigPath, JSON.stringify(rigs, null, 2) + '\n', 'utf8')
  return { added: true }
}

/**
 * Reconcile telemetry: regenerate scrape config + dashboards from rig.json,
 * then best-effort reload Prometheus. Returns { regenerated, reloaded }.
 */
async function reconcileTelemetry() {
  const telemetryDir = path.join(__dirname, '..', 'deploy', 'telemetry')
  const rigPath = path.join(config.root || process.env.GRIMOIRE_ROOT || '', 'rig.json')

  // Regenerate scrape config
  let regenerated = false
  try {
    const { execSync } = require('node:child_process')
    execSync(`bash "${path.join(telemetryDir, 'generate-scrape.sh')}" "${rigPath}"`, {
      stdio: 'pipe', timeout: 30000,
    })
    regenerated = true
  } catch (e) {
    console.error(`grim rig reconcile: scrape generation failed: ${e.message}`)
  }

  // Regenerate dashboards
  try {
    const { execSync } = require('node:child_process')
    execSync(`node "${path.join(telemetryDir, 'generate-dashboard.js')}" "${rigPath}"`, {
      stdio: 'pipe', timeout: 30000,
    })
    regenerated = true
  } catch (e) {
    console.error(`grim rig reconcile: dashboard generation failed: ${e.message}`)
  }

  // Reload Prometheus — best effort
  let reloaded = false
  try {
    const promUrl = lblEndpoint('prometheus') || 'http://localhost:9090'
    const res = await fetch(`${promUrl}/-/reload`, { method: 'POST' })
    if (res.ok) reloaded = true
    else console.error(`grim rig reconcile: Prometheus reload returned ${res.status}`)
  } catch (e) {
    console.error(`grim rig reconcile: Prometheus unreachable — files regenerated but not reloaded: ${e.message}`)
  }

  return { regenerated, reloaded }
}

/**
 * Load the fleet roster gracefully — returns [] instead of exiting on any
 * failure. Used by serve() so the agent boots on boxes with no local KB
 * (clients) and no rig.json overlay.
 */
async function loadBoxesGraceful() {
  try {
    return await loadFleet(config)
  } catch (e) {
    process.stderr.write(`grim rig: fleet load failed — ${e.message} — running with empty service list\n`)
    return []
  }
}

/**
 * Resolve the rig hub URL: explicit endpoints.rig_hub from lbl-config,
 * else derive from endpoints.grimoire host + canonical port 18081.
 */
function resolveRigHub() {
  const explicit = lblEndpoint('rig_hub')
  if (explicit) return explicit
  const grimoire = lblEndpoint('grimoire')
  if (!grimoire) return null
  const { hostname } = new URL(grimoire)
  return `http://${hostname}:18081`
}

/**
 * Fetch the fleet aggregate from the rig hub. Returns parsed JSON or null.
 */
async function fetchFleetRemote(hubUrl) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 5000)
    http.get(`${hubUrl}/fleet`, { signal: AbortSignal.timeout(5000) }, res => {
      clearTimeout(timer)
      if (res.statusCode !== 200) return resolve(null)
      let body = ''
      res.on('data', c => { body += c })
      res.on('end', () => {
        try { resolve(JSON.parse(body)) }
        catch { resolve(null) }
      })
    }).on('error', () => { clearTimeout(timer); resolve(null) })
  })
}

/**
 * Map a /fleet member shape → the display() /checkBox shape.
 * /fleet: { name, util, vramUsed, vramTotal, temp, model, gpu, up }  (VRAM in GB)
 * display: { host, label, note, reachable, gpu: { name, used, free, total }, services }
 */
function fleetToDisplay(member) {
  const vramUsedMb  = Math.round((member.vramUsed  || 0) * 1024)
  const vramTotalMb = Math.round((member.vramTotal || 0) * 1024)
  return {
    host:      member.name,
    label:     member.name,
    note:      member.model && member.model !== '—' ? member.model : '',
    reachable: member.up,
    state:     member.state,
    lastSeen:  member.lastSeen,
    gpu:       member.up ? { name: member.gpu, used: vramUsedMb, free: vramTotalMb - vramUsedMb, total: vramTotalMb } : null,
    util:      member.util,
    temp:      member.temp,
    llms:      member.llms || null,
    services:  member.running || [],
    old:       member.up && !member.running,   // agent predates service reporting
  }
}

// ── Script execution — local or SSH ──────────────────────────────────────────
//
// If we're on the target box (hostname matches aliases), run bash locally.
// Otherwise, pipe the script to `ssh host bash`.
//
// Piping to bash stdin avoids all quote-escaping nightmares.
// SSH BatchMode=yes: fail immediately if key auth isn't available (no prompts).

function runScript(box, script, timeout = 12000) {
  const isLocal = (box.aliases || []).includes(LOCAL_HOSTNAME)
  return new Promise(resolve => {
    const cmd  = isLocal ? 'bash' : `ssh -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=accept-new ${box.host} bash`
    const proc = exec(cmd, { timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: (stdout + stderr).trim() })
    })
    proc.stdin.end(script)
  })
}

// ── Build check script for a box ──────────────────────────────────────────────
//
// Each line of output corresponds to one check:
//   Line 0:   VRAM — raw nvidia-smi CSV or "NO_GPU"
//   Line 1+:  "servicename:OK" or "servicename:FAIL"

function buildScript(box) {
  const lines = [
    // VRAM: output raw CSV (name, used_MiB, free_MiB, total_MiB) or NO_GPU
    `nvidia-smi --query-gpu=name,memory.used,memory.free,memory.total --format=csv,noheader,nounits 2>/dev/null | head -1 || echo NO_GPU`,
    // Services: each outputs "name:OK" or "name:FAIL"
    // A check may signal failure by exit code or by printing FAIL (while exiting 0).
    ...box.services.map(s => `if out=$( { ${s.check}; } 2>/dev/null ) && [ "\${out%FAIL}" = "$out" ]; then echo "${s.name}:OK"; else echo "${s.name}:FAIL"; fi`),
  ]
  return lines.join('\n')
}

// ── Parse box output ──────────────────────────────────────────────────────────

function parseVRAM(line) {
  if (!line || line === 'NO_GPU') return null
  const parts = line.split(',').map(s => s.trim())
  if (parts.length < 4) return null
  const used  = parseInt(parts[1])
  const free  = parseInt(parts[2])
  const total = parseInt(parts[3])
  if (isNaN(used) || isNaN(total)) return null
  return { name: parts[0], used, free, total }
}

function parseBoxOutput(box, out) {
  const lines    = out.split('\n').filter(Boolean)
  const gpu      = parseVRAM(lines[0])
  const services = []

  for (const line of lines.slice(1)) {
    const m = line.match(/^(.+):(OK|FAIL)$/)
    if (m) services.push({ name: m[1], up: m[2] === 'OK' })
  }

  return { host: box.host, label: box.label, note: box.note, reachable: true, gpu, services }
}

// ── Check one box (parallel-safe) ─────────────────────────────────────────────

async function checkBox(box) {
  const script      = buildScript(box)
  const { ok, out } = await runScript(box, script)

  if (!ok) {   // ssh's own error text is not a report
    return { host: box.host, label: box.label, note: box.note, reachable: false, gpu: null, services: [] }
  }

  return parseBoxOutput(box, out)
}

// ── Service control (Phase 2) ─────────────────────────────────────────────────
//
// Finds which box(es) run the named service and issues systemctl start/stop.
// If a service exists on multiple boxes, --box is required.
// Each service may optionally declare a `unit` field in rig.json; defaults to name.

// Pure helper — returns matches or throws { code, message } for CLI to handle.
function findBoxesForService(boxes, serviceName, boxFilter) {
  const matches = boxes.filter(b => {
    if (b.skip) return false
    if (boxFilter && b.host !== boxFilter && b.label !== boxFilter) return false
    return (b.services || []).some(s => s.name === serviceName)
  })

  if (matches.length === 0) {
    const where = boxFilter ? ` on box '${boxFilter}'` : ''
    throw { code: 'NOT_FOUND', message: `service '${serviceName}' not found${where}` }
  }

  if (matches.length > 1 && !boxFilter) {
    const names = matches.map(b => b.label).join(', ')
    throw { code: 'AMBIGUOUS', message: `'${serviceName}' found on multiple boxes: ${names} — use --box` }
  }

  return matches
}

async function controlService(action, serviceName, { box: boxFilter } = {}) {
  const boxes = await loadBoxes()

  let matches
  try {
    matches = findBoxesForService(boxes, serviceName, boxFilter)
  } catch (e) {
    console.error(`grim rig: ${e.message}`)
    if (e.code === 'NOT_FOUND') console.error(`Run 'grim rig status' to see available services.`)
    process.exit(1)
  }

  const results = await Promise.all(matches.map(async box => {
    const svc = box.services.find(s => s.name === serviceName)
    const ctl = svc.scope === 'user' ? 'systemctl --user' : 'systemctl'
    const unit = svc.unit || serviceName
    const script = action === 'start'
      ? (svc.start || `${ctl} start ${unit}`)
      : (svc.stop  || `${ctl} stop ${unit}`)
    const { ok, out } = await runScript(box, script)
    return { box: box.label, ok, out }
  }))

  for (const r of results) {
    const mark = r.ok ? '✓' : '✗'
    const tail = r.out ? `\n     ${r.out.split('\n').join('\n     ')}` : ''
    console.log(`  ${mark}  ${r.box}  ${action} ${serviceName}${tail}`)
  }

  if (results.some(r => !r.ok)) process.exit(1)
}

// ── Display ───────────────────────────────────────────────────────────────────

const UP   = '●'
const DOWN = '○'
const DASH = '—'

const GPU_COL_MAX = 28

/**
 * Compact GPU name for the table. lspci-style names put the marketing name in
 * brackets/parens ("GP102GL [Tesla P40] ×2", "Kaby Lake-S GT2 (HD Graphics 630)") —
 * prefer that, keep any ×N suffix, drop vendor prefixes, cap the width.
 */
function gpuName(name) {
  let n = String(name || '').replace(/^NVIDIA /, '').replace(/^AMD /, '')
  const count = (/\s*(×\d+)$/.exec(n) || [])[1] || ''
  if (count) n = n.slice(0, n.lastIndexOf(count)).trim()
  const inner = /\[([^\]]+)\]/.exec(n) || /\(([^)]+)\)/.exec(n)
  if (inner) n = inner[1]
  n = count ? `${n} ${count}` : n
  return n.length > GPU_COL_MAX ? n.slice(0, GPU_COL_MAX - 1) + '…' : n
}

/** VRAM "used/total GB" and percent — '—' when the box reports no VRAM (no NaN%). */
function vramCells(gpu) {
  if (!gpu || !(gpu.total > 0)) return { vram: DASH, pct: DASH }
  const gb = n => (n / 1024).toFixed(1)
  return { vram: `${gb(gpu.used)}/${gb(gpu.total)} GB`, pct: `${Math.round(gpu.used / gpu.total * 100)}%` }
}

function fmtGPU(gpu) {
  if (!gpu) return null
  const { vram, pct } = vramCells(gpu)
  return `${gpuName(gpu.name)}  ${vram}  ${pct}`
}

function fmtServices(services) {
  if (!services.length) return null
  return services.map(s => `${s.name} ${s.up ? UP : DOWN}`).join('  ·  ')
}

function fmtAge(sec) {
  return sec < 120 ? `${sec}s` : sec < 7200 ? `${Math.round(sec / 60)}m` : `${Math.round(sec / 3600)}h`
}

/** "SEEN" cell: report age (push path); blank when the source has no age (hub's ssh path). */
function seenCell(r) {
  if (r.state === undefined) return ''
  if (r.lastSeen == null) return 'never'
  return (r.state === 'stale' ? '⚠ ' : '') + fmtAge(r.lastSeen)
}

/** 262144 → "256k" */
function fmtCtx(n) {
  return n >= 1024 ? `${Math.round(n / 1024)}k` : String(n)
}

function fmtLlm(l) {
  const bits = [`${l.model} :${l.port}`]
  if (l.ctx) bits.push(`${fmtCtx(l.ctx)} ctx`)
  if (l.slots != null) bits.push(l.busy ? `${l.busy}/${l.slots} busy` : 'idle')
  return bits.join('  ')
}

const NO_PAINT = { bold: s => s, dim: s => s, red: s => s, green: s => s, yellow: s => s, cyan: s => s }
const ansi = n => s => `\x1b[${n}m${s}\x1b[0m`
const PAINT = { bold: ansi(1), dim: ansi(2), red: ansi(31), green: ansi(32), yellow: ansi(33), cyan: ansi(36) }

/** Wrap already-padded [plain, painted] items onto lines no wider than `width`. */
function wrapItems(items, width, gap = '  ') {
  const lines = []
  let line = '', len = 0
  for (const [plain, painted] of items) {
    if (len && len + gap.length + plain.length > width) { lines.push(line); line = ''; len = 0 }
    line += (len ? gap : '') + painted
    len += (len ? gap.length : 0) + plain.length
  }
  if (len) lines.push(line)
  return lines
}

/** What is running on one box: model servers first, then services (failed ones first). */
function detailLines(r, { paint = NO_PAINT, width = 100 } = {}) {
  const lines = (r.llms || []).map(l => paint.cyan(`▸ ${fmtLlm(l)}`))
  const items = [...(r.services || [])]
    .map(s => ({ name: s.name, state: s.state || (s.up ? 'running' : 'stopped') }))
    .sort((a, b) => (b.state === 'failed') - (a.state === 'failed'))
    .map(({ name, state }) => {
      const mark = state === 'failed' ? '✗' : state === 'starting' ? '◌' : state === 'stopped' ? DOWN : UP
      const color = state === 'failed' ? paint.red : state === 'starting' ? paint.yellow : state === 'stopped' ? paint.dim : paint.green
      return [`${mark} ${name}`, `${color(mark)} ${name}`]
    })
  lines.push(...wrapItems(items, width))
  if (r.old) lines.push(paint.dim('services unknown: needs a pull + grim-rig-serve restart'))
  return lines
}

/** Build the table: one row per box, with what it is running indented underneath (pure — tested). */
function displayRows(results, { paint = NO_PAINT, width = 100 } = {}) {
  const header = ['HOST', 'GPU', 'VRAM', 'USE', 'LOAD', 'TEMP', 'SEEN']
  const rows = results.map(r => {
    const seen = seenCell(r)
    if (!r.reachable) {
      const why = r.state === undefined ? `${DOWN} unreachable` : r.lastSeen == null ? `${DOWN} no report` : `${DOWN} silent`
      return [r.label, why, '', '', '', '', seen]
    }
    const { vram, pct } = vramCells(r.gpu)
    const hasGpu = r.gpu && r.gpu.total > 0
    return [r.label, r.gpu ? gpuName(r.gpu.name) : DASH, vram, pct,
      hasGpu && r.util != null ? `${r.util}%` : DASH, hasGpu && r.temp ? `${r.temp}°C` : DASH, seen]
  })
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map(row => row[i].length)))
  const right = new Set([2, 3, 4, 5])   // numbers right-aligned
  const heat = (text, n, warn, hot) => n >= hot ? paint.red(text) : n >= warn ? paint.yellow(text) : text
  const pad = row => row.map((c, i) => right.has(i) ? c.padStart(widths[i]) : c.padEnd(widths[i]))

  const out = [paint.dim(pad(header).join('  ').trimEnd())]
  results.forEach((r, n) => {
    const cells = pad(rows[n])
    if (!r.reachable) { out.push(paint.dim(cells.join('  ').trimEnd())); return }
    cells[0] = paint.bold(cells[0])
    cells[3] = heat(cells[3], parseInt(rows[n][3], 10), 90, 97)
    cells[5] = heat(cells[5], parseInt(rows[n][5], 10), 75, 85)
    if (r.state === 'stale') cells[6] = paint.yellow(cells[6])
    out.push(cells.join('  ').trimEnd())
    const indent = ' '.repeat(widths[0] + 2)
    for (const l of detailLines(r, { paint, width: Math.max(30, width - indent.length) })) out.push(indent + l)
  })
  return out
}

function display(results, elapsed) {
  const tty = process.stdout.isTTY && !process.env.NO_COLOR
  const paint = tty ? PAINT : NO_PAINT
  const width = Math.min(process.stdout.columns || 100, 120) - 4
  const time = new Date().toTimeString().slice(0, 8)
  const title = 'GRIMOIRE RIG'
  const up = results.filter(r => r.reachable).length
  const failed = results.reduce((n, r) => n + (r.services || []).filter(s => s.state === 'failed').length, 0)
  const sum = `${up}/${results.length} boxes up${failed ? `, ${failed} failed service${failed > 1 ? 's' : ''}` : ''}`
  const rule = '─'.repeat(Math.max(4, width - title.length - time.length - sum.length - 6))
  console.log(`\n  ${paint.bold(title)}  ${sum}  ${paint.dim(rule)}  ${time}\n`)
  for (const l of displayRows(results, { paint, width })) console.log(`  ${l}`)
  console.log(paint.dim(`\n  ▸ model server  ${UP} running  ◌ starting  ✗ failed  ⚠ stale report    ${elapsed}ms\n`))
}

// ── Status command ────────────────────────────────────────────────────────────

/** Boxes whose agent is too old to report models: ask their usual ports directly. */
async function fillLlms(results, ask = runningLlms) {
  await Promise.all(results.map(async r => {
    if (r.reachable && !r.llms) r.llms = await ask(r.host)
  }))
  return results
}

async function status({ json = false } = {}) {
  const t0 = Date.now()

  // Every box reports itself to the hub; read that, on the hub and off it.
  const hub = resolveRigHub()
  const fleet = hub ? await fetchFleetRemote(hub) : null
  let results
  if (fleet && fleet.boxes) {
    results = fleet.boxes.map(fleetToDisplay)
  } else if (isLocal) {
    console.error('grim rig: rig hub not answering, checking boxes over ssh (rig.json services only)')
    const boxes = await loadBoxes()
    results = await Promise.all(boxes.filter(b => !b.skip).map(checkBox))
  } else {
    console.error(hub ? `grim rig: cannot reach rig hub at ${hub}/fleet` : 'grim rig: no local fleet inventory and no reachable rig hub.')
    console.error(hub ? '  Check that the hub rig agent is running (grim rig serve).'
      : '  Run deploy/setup-client.sh, or set endpoints.rig_hub in ~/.config/lbl-config.json.')
    process.exit(1)
  }

  await fillLlms(results)
  const elapsed = Date.now() - t0
  if (json) {
    console.log(JSON.stringify({ boxes: results, elapsed }, null, 2))
    return
  }
  display(results, elapsed)
}

// ── Serve — resident telemetry agent ──────────────────────────────────────────

const http      = require('node:http')
const si        = require('systeminformation')

// Well-known ports per service type (used when rig.json doesn't specify one)
const WELL_KNOWN_PORT = { ollama: 11434, llama_cpp: 8080, a1111: 7860, comfyui: 8188 }

/**
 * Normalize a service name from rig.json to a canonical type.
 * Handles common aliases: "comfy" → "comfyui", "a1111" → "a1111", etc.
 */
function serviceType(name) {
  const n = name.toLowerCase().replace(/[-_]/g, '')
  if (n === 'comfyui' || n === 'comfy') return 'comfyui'
  if (n === 'a1111' || n === 'automatic1111' || n === 'auto1111') return 'a1111'
  if (n === 'ollama') return 'ollama'
  if (n === 'llamacpp' || n === 'llamaserver') return 'llama_cpp'
  return null // unknown type — falls back to generic up/down discovery
}

/**
 * Build the metrics endpoint URL for a known service type.
 */
function metricsUrl(base, type) {
  switch (type) {
    case 'ollama':     return `${base}/api/ps`
    case 'llama_cpp':  return `${base}/slots`
    case 'a1111':      return `${base}/sdapi/v1/memory`
    case 'comfyui':    return `${base}/system_stats`
    default:           return null
  }
}

/**
 * Parse rocm-smi text output for GPU%, VRAM%, and temp.
 * Returns { gpuPct, vramPct, temp } or null on failure.
 */
function parseRocmSmi(text) {
  try {
    // Match the data line: Device Node IDs Temp Power ... VRAM% GPU%
    const line = text.split('\n').find(l => l.match(/^\d+\s+\d+\s+0x/))
    if (!line) return null
    // Extract temp: number followed by °C
    const tempMatch = line.match(/(\d+(?:\.\d+)?)°C/)
    // GPU% is the last numeric value before any formatting codes
    const clean = line.replace(/\x1b\[[^a-zA-Z]*[a-zA-Z]/g, '').trim()
    const nums = clean.match(/(\d+(?:\.\d+)?)%/g)
    if (!nums || nums.length < 2) return null
    // Last % is GPU%, second-to-last is VRAM%
    const gpuPct = parseFloat(nums[nums.length - 1])
    const vramPct = parseFloat(nums[nums.length - 2])
    const temp = tempMatch ? parseFloat(tempMatch[1]) : null
    if (isNaN(gpuPct)) return null
    return { gpuPct, vramPct: isNaN(vramPct) ? null : vramPct, temp: isNaN(temp) ? null : temp }
  } catch {
    return null
  }
}

/**
 * AMD VRAM-used fallback — nvidia-smi covers NVIDIA's used-VRAM lookup, but AMD
 * has no equivalent in selectAllComputeGpus. rocm-smi's own VRAM% (parseRocmSmi)
 * is the only source for it, so derive used-MB from total * that percentage.
 */
function _amdVramUsedMb(vramTotalMb, gpuFallback) {
  if (!vramTotalMb || gpuFallback?.vramPct == null) return null
  return Math.round(vramTotalMb * gpuFallback.vramPct / 100)
}

/**
 * Pick the real compute GPU from systeminformation's controller list, dropping
 * BMC / integrated display chips (Matrox, ASPEED, small-VRAM Intel iGPUs).
 *
 * Heuristics (combine, don't rely on one):
 *   - vendor is NVIDIA or AMD → keep
 *   - vram < 256 MB → drop (BMC chips are ~16–64 MB)
 *   - if smiVram is set, trust it for vramTotalMb over si.graphics()
 *
 * Returns the selected controller or null.
 */
function selectComputeGpu(graphics, smiVram) {
  if (!graphics || !graphics.controllers || !graphics.controllers.length) return null
  // Prefer NVIDIA/AMD vendors; drop BMC display chips
  const discrete = graphics.controllers.filter(c => {
    const vendor = (c.vendor || '').toLowerCase()
    const isDiscreteVendor = vendor.includes('nvidia') || vendor.includes('amd')
    const hasRealVram = (c.vram || 0) >= 256 * 1024 * 1024 // 256 MB in KB
    return isDiscreteVendor || hasRealVram
  })
  // Fallback: pick highest-VRAM controller if none matched discrete heuristics
  const candidates = discrete.length > 0 ? discrete : graphics.controllers.slice().sort((a, b) => (b.vram || 0) - (a.vram || 0))
  const chosen = candidates[0]
  if (!chosen) return null
  // When smi reports a real compute GPU VRAM, trust it over si.graphics()
  if (smiVram && smiVram > 0) {
    return { ...chosen, vram: smiVram }
  }
  return chosen
}

/**
 * Run rocm-smi and parse GPU metrics. Graceful degradation.
 */
async function getGpuMetricsFallback() {
  return new Promise(resolve => {
    const { exec } = require('node:child_process')
    exec('rocm-smi 2>&1', { timeout: 5000 }, (err, stdout) => {
      if (err || !stdout) return resolve(null)
      resolve(parseRocmSmi(stdout))
    })
  })
}

/**
 * Parse `nvidia-smi --query-gpu=utilization.gpu,temperature.gpu --format=csv,noheader,nounits`
 * output — a single "util, temp" CSV line, e.g. "12, 45".
 */
function parseNvidiaSmi(text) {
  try {
    const line = text.split('\n')[0].trim()
    const parts = line.split(',').map(s => s.trim())
    if (parts.length < 2) return null
    const gpuPct = parseFloat(parts[0])
    const temp = parseFloat(parts[1])
    if (isNaN(gpuPct)) return null
    return { gpuPct, temp: isNaN(temp) ? null : temp }
  } catch {
    return null
  }
}

/**
 * Run nvidia-smi and parse GPU metrics. Graceful degradation.
 */
async function getGpuMetricsFallbackNvidia() {
  return new Promise(resolve => {
    const { exec } = require('node:child_process')
    exec('nvidia-smi --query-gpu=utilization.gpu,temperature.gpu --format=csv,noheader,nounits 2>&1', { timeout: 5000 }, (err, stdout) => {
      if (err || !stdout) return resolve(null)
      resolve(parseNvidiaSmi(stdout))
    })
  })
}

/**
 * Parse `nvidia-smi --query-gpu=index,memory.total,memory.used,utilization.gpu,
 * temperature.gpu --format=csv,noheader,nounits` output.
 *
 * nounits strips all unit suffixes (MiB, %) — each line is plain comma-separated
 * numbers, e.g. "1, 24576, 21276, 0, 57". Non-matching lines are skipped.
 *
 * Returns [{ index, memoryTotal, memoryUsed, util, temp }] or [] on empty input.
 */
function parseSmiGpus(stdout) {
  if (!stdout || !stdout.trim()) return []
  const gpus = []
  for (const line of stdout.trim().split('\n')) {
    const m = /^(\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)$/.exec(line.trim())
    if (m) gpus.push({
      index: parseInt(m[1], 10),
      memoryTotal: parseInt(m[2], 10),
      memoryUsed: parseInt(m[3], 10),
      util: parseInt(m[4], 10),
      temp: parseInt(m[5], 10),
    })
  }
  return gpus
}

/**
 * Query nvidia-smi for per-GPU memory totals/usage, utilization%, and temp.
 * Graceful degradation: missing nvidia-smi / exec error → [].
 */
async function getSmiGpus() {
  return new Promise(resolve => {
    const { exec } = require('node:child_process')
    exec('nvidia-smi --query-gpu=index,memory.total,memory.used,utilization.gpu,temperature.gpu --format=csv,noheader,nounits 2>&1', { timeout: 5000 }, (err, stdout) => {
      if (err) return resolve([])
      resolve(parseSmiGpus(stdout))
    })
  })
}

/**
 * Parse `nvtop -s` JSON output into the same shape as `parseSmiGpus`:
 * [{ index, memoryTotal, memoryUsed, util, temp, vendor, model }].
 *
 * VRAM is returned in MiB (bytes / 1048576) to match nvidia-smi's MiB units.
 *
 * Rules:
 *   - Strip unit suffixes: `gpu_util "0%"` -> 0, `temp "30C"` -> 30.
 *     Non-numeric or null -> null.
 *   - VRAM: prefer `mem_used`/`mem_total` byte fields -> MiB.
 *   - If `mem_total` bytes present but `mem_used` missing, compute
 *     `memoryUsed = round(memoryTotal * mem_util / 100)` (graceful degradation).
 *   - If no byte fields at all, leave memoryTotal/memoryUsed null.
 *   - `index` = array position. `model`/`vendor` from `device_name` only as a
 *     hint -- rig.json/KB model names stay authoritative for display.
 */
function parseNvtop(stdout) {
  if (!stdout || !stdout.trim()) return []
  let data
  try {
    data = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const gpus = []
  for (const dev of data) {
    const index = gpus.length
    // Strip unit suffixes from string fields
    const strip = (v) => {
      if (v == null) return null
      const s = String(v).trim()
      if (!s) return null
      const n = parseFloat(s)
      return isNaN(n) ? null : n
    }
    const util = strip(dev.gpu_util)
    const temp = strip(dev.temp)
    // VRAM in bytes (bare numeric strings when present)
    const memTotalBytes = dev.mem_total != null ? parseFloat(dev.mem_total) : null
    const memUsedBytes = dev.mem_used != null ? parseFloat(dev.mem_used) : null
    let memoryTotal = null
    let memoryUsed = null
    if (memTotalBytes != null && isFinite(memTotalBytes) && memTotalBytes > 0) {
      memoryTotal = Math.round(memTotalBytes / 1048576) // bytes -> MiB
      if (memUsedBytes != null && isFinite(memUsedBytes)) {
        memoryUsed = Math.round(memUsedBytes / 1048576)
      }
    }
    // Graceful degradation: mem_util % when mem_used bytes missing
    if (memoryTotal != null && memoryUsed == null) {
      const memUtil = strip(dev.mem_util)
      if (memUtil != null && memUtil > 0) {
        memoryUsed = Math.round(memoryTotal * memUtil / 100)
      }
    }
    // Vendor/model hint from device_name — rig.json/KB names stay authoritative
    const name = String(dev.device_name || '').toLowerCase()
    const vendor = name.includes('nvidia') ? 'NVIDIA' : name.includes('amd') ? 'AMD' : null
    gpus.push({
      index,
      vram: memoryTotal,
      vramUsed: memoryUsed,
      util,
      temp,
      vendor,
      model: dev.device_name || null,
    })
  }
  return gpus
}

/**
 * Query nvtop for per-GPU memory totals/usage, utilization%, and temp.
 * Graceful degradation: missing nvtop / exec error / unparseable JSON -> [].
 */
async function getNvtopGpus() {
  return new Promise(resolve => {
    const { exec } = require('node:child_process')
    exec('nvtop -s 2>&1', { timeout: 5000 }, (err, stdout) => {
      if (err || !stdout) return resolve([])
      resolve(parseNvtop(stdout))
    })
  })
}

/**
 * Select all compute GPUs from systeminformation's controller list, dropping BMC
 * / integrated display chips. Cross-reference with nvidia-smi per-GPU VRAM when
 * available (smi is the compute-truth source for VRAM totals).
 *
 * Returns [{ vendor, model, vram, vramUsed, index }] or [].
 */
function selectAllComputeGpus(graphics, smiGpus) {
  if (!graphics || !graphics.controllers || !graphics.controllers.length) return []
  // Filter: NVIDIA/AMD vendor, or vram >= 256 MB
  const discrete = graphics.controllers.filter(c => {
    const vendor = (c.vendor || '').toLowerCase()
    const isDiscreteVendor = vendor.includes('nvidia') || vendor.includes('amd')
    const hasRealVram = (c.vram || 0) >= 256 * 1024 * 1024 // 256 MB in KB
    return isDiscreteVendor || hasRealVram
  })
  const candidates = discrete.length > 0 ? discrete : graphics.controllers.slice().sort((a, b) => (b.vram || 0) - (a.vram || 0))
  // Cross-reference with nvidia-smi for per-GPU VRAM
  const smiMap = {}
  for (const s of (smiGpus || [])) smiMap[s.index] = s
  return candidates.map((c, i) => {
    const smi = smiMap[i]
    if (smi) {
      return { vendor: c.vendor, model: c.model, vram: smi.memoryTotal, vramUsed: smi.memoryUsed, util: smi.util, temp: smi.temp, index: i }
    }
    return { vendor: c.vendor, model: c.model, vram: c.vram, vramUsed: c.memoryUsed, util: undefined, temp: undefined, index: i }
  })
}

/**
 * Query nvidia-smi for per-process GPU memory usage.
 * Returns [{ pid, usedMiB, name }] or [] on failure / no NVIDIA GPU.
 * Graceful degradation: missing nvidia-smi or non-NVIDIA GPU → [].
 */
async function getComputeApps() {
  return new Promise(resolve => {
    const { exec } = require('node:child_process')
    exec('nvidia-smi --query-compute-apps=pid,used_memory,name --format=csv,noheader 2>&1', { timeout: 5000 }, (err, stdout) => {
      if (err || !stdout || !stdout.trim()) return resolve([])
      const apps = []
      for (const line of stdout.trim().split('\n')) {
        const m = /^(\d+),\s*(\d+)\s*MiB,\s*(.+)$/.exec(line.trim())
        if (m) apps.push({ pid: parseInt(m[1], 10), usedMiB: parseInt(m[2], 10), name: m[3].trim() })
      }
      resolve(apps)
    })
  })
}

/**
 * Poll a single service's metrics endpoint.
 * Returns { up, models, vram, queue, running } or null on failure.
 */
async function pollService(url, type, timeout = 2000) {
  return new Promise(resolve => {
    const { get } = require('node:http')
    const timer = setTimeout(() => { resolve(null) }, timeout)
    get(url, { signal: AbortSignal.timeout(timeout) }, res => {
      clearTimeout(timer)
      if (res.statusCode !== 200) return resolve(null)
      let body = ''
      res.on('data', c => { body += c })
      res.on('end', () => {
        try {
          const data = JSON.parse(body)
          resolve(parseServiceMetrics(data, type))
        } catch {
          resolve(null)
        }
      })
    }).on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
  })
}

/**
 * Parse raw JSON response into normalized service metrics.
 */
function parseServiceMetrics(data, type) {
  switch (type) {
    case 'ollama': {
      const models = []
      if (data.models) {
        for (const m of data.models) {
          models.push({ name: m.model, vram: m.total_vram || 0, loaded: true })
        }
      } else if (data.models === undefined) {
        // /api/ps may return { "models": [...] } or just {}
        // Also check top-level for single-model response
        if (data.model) {
          models.push({ name: data.model, vram: data.total_vram || 0, loaded: true })
        }
      }
      return { models, queue: 0, running: models.length }
    }
    case 'comfyui': {
      // system_stats returns { GPU: [{ ... }] } or { memory: {...}, ... }
      const models = []
      const queue = data.queue_pending || 0
      const running = data.queue_running || 0
      if (data.GPU) {
        for (const g of data.GPU) {
          if (g.allocated && g.total) {
            models.push({ name: g.name || 'gpu', vram: g.allocated, loaded: true })
          }
        }
      }
      return { models, vramUsed: data.GPU?.[0]?.allocated, vramTotal: data.GPU?.[0]?.total, queue, running }
    }
    case 'a1111': {
      // /sdapi/v1/memory returns { vram: { total, allocated, swapped } }
      const models = []
      const vram = data.vram || {}
      return { models, vramUsed: vram.allocated, vramTotal: vram.total, queue: 0, running: 0 }
    }
    case 'llama_cpp': {
      // /slots returns array of slot objects
      const slots = Array.isArray(data) ? data : []
      const models = []
      let running = 0
      let queue = 0
      let activeSlots = 0
      let totalPromptTokens = 0
      let totalDecoded = 0
      for (const s of slots) {
        if (s.prompt) {
          models.push({ name: s.prompt?.slice(0, 60) || 'unknown', vram: 0, loaded: true })
          running++
        } else if (s.idling) {
          // idle slot — may have a model loaded
          if (s.model_path) {
            models.push({ name: s.model_path.split('/').pop() || 'unknown', vram: 0, loaded: true })
          }
        }
        if (s.is_processing) activeSlots++
        totalPromptTokens += s.n_prompt_tokens || 0
        totalDecoded += s.next_token?.[0]?.n_decoded || 0
      }
      return { models, queue, running, activeSlots, totalPromptTokens, totalDecoded }
    }
    default:
      return { models: [], queue: 0, running: 0 }
  }
}

/**
 * Discover running systemd --user services locally, no rig.json config needed.
 * Mirrors ~/bin/all-my-user-services.sh (unit list) + `ss -ltnp` (port lookup).
 * Graceful degradation: any failure (no systemctl, no ss, timeout) → [].
 */
function discoverLocalServices() {
  const { execSync } = require('node:child_process')
  let unitLines
  try {
    unitLines = execSync('systemctl --user list-units --type=service --state=running --no-legend --plain', { timeout: 3000 }).toString().split('\n')
  } catch {
    return []
  }

  let ssOut = ''
  try {
    ssOut = execSync('ss -ltnp', { timeout: 3000 }).toString()
  } catch { /* graceful degradation — services still reported, just no port */ }

  const services = []
  for (const line of unitLines) {
    const m = line.trim().match(/^(\S+)\.service\s/)
    if (!m) continue
    const name = m[1]
    // Only report units that map to a known generation-service type —
    // Discord bots, world servers, etc. aren't gen-hotspots signal.
    if (!serviceType(name)) continue

    const pid = _mainPid(name)
    if (!pid) continue
    const port = _listeningPort(ssOut, pid)
    if (!port) continue

    services.push({ name, port })
  }
  return services
}

function _mainPid(unitName) {
  const { execSync } = require('node:child_process')
  try {
    const pid = execSync(`systemctl --user show ${unitName}.service -p MainPID --value`, { timeout: 2000 }).toString().trim()
    return pid && pid !== '0' ? pid : null
  } catch {
    return null
  }
}

function _listeningPort(ssOut, pid) {
  const line = ssOut.split('\n').find(l => l.includes(`pid=${pid},`))
  if (!line) return null
  const m = line.match(/:(\d+)\s+\S+:\*/)
  return m ? parseInt(m[1], 10) : null
}

/**
 * Build the snapshot of host + service metrics.
 * Called by the poller loop; never blocks HTTP responses.
 */
async function buildSnapshot(boxes) {
  const hostname = os.hostname().toLowerCase()

  // Find local box entry
  const localBox = boxes.find(b => {
    if (b.skip) return false
    return (b.aliases || []).includes(hostname) || b.host === hostname || b.label === hostname
  })

  // rig.json service lists are optional — no config means auto-discover
  // whatever's actually running via systemd, so boxes never go stale.
  const declared = localBox?.services || []
  const svcList = declared.length > 0 ? declared : discoverLocalServices()

  const services = []
  for (const svc of svcList) {
    const type = serviceType(svc.name)
    if (!type) continue // unknown service type — skip metrics

    const port = svc.port || WELL_KNOWN_PORT[type] || 0
    if (!port) continue

    const endpoint = metricsUrl(`http://127.0.0.1:${port}`, type)
    if (!endpoint) continue

    const svcMetrics = await pollService(endpoint, type, 200)
    services.push({
      name: svc.name,
      up: svcMetrics !== null,
      type,
      models: svcMetrics?.models || [],
      vramUsed: svcMetrics?.vramUsed,
      vramTotal: svcMetrics?.vramTotal,
      queue: svcMetrics?.queue || 0,
      running: svcMetrics?.running || 0,
      activeSlots: svcMetrics?.activeSlots || 0,
      totalPromptTokens: svcMetrics?.totalPromptTokens || 0,
      totalDecoded: svcMetrics?.totalDecoded || 0,
    })
  }

  const [runningUnits, llms] = await Promise.all([
    runningServices().catch(() => []),
    runningLlms().catch(() => []),
  ])

  // Host metrics
  let cpuLoad = 0
  let memUsed = 0
  let memTotal = 0
  let gpuInfo = null
  let gpuFallback = null
  let allGpus = []

  try {
    const [load, mem, graphics] = await Promise.all([
      si.currentLoad().catch(() => null),
      si.mem().catch(() => null),
      si.graphics().catch(() => null),
    ])

    if (load) cpuLoad = load.currentLoad
    // mem.used is raw total-free — counts reclaimable buff/cache as "used",
    // which on a box with a large page cache (e.g. LLM weights) reads as
    // near-100% even when actual pressure is low. mem.available (matches
    // `free`'s "available" column) is the real signal; fall back to mem.used
    // if a platform doesn't report it.
    if (mem) { memUsed = mem.available != null ? mem.total - mem.available : mem.used; memTotal = mem.total }
    // Collect all real compute GPUs, not just index 0.
    // nvtop -s is the primary source (cross-vendor, structured JSON);
    // fall back to nvidia-smi + rocm-smi chain when nvtop is absent.
    const nvtopGpus = await getNvtopGpus().catch(() => [])
    if (nvtopGpus.length > 0) {
      allGpus = nvtopGpus
    } else {
      const smiGpus = await getSmiGpus().catch(() => [])
      allGpus = selectAllComputeGpus(graphics, smiGpus)
    }
    // Some AMD cards come back with no VRAM from the tools; the kernel knows it.
    if (allGpus.some(g => !g.vram)) fillAmdVram(allGpus, amdSysfsGpus())
    gpuInfo = allGpus[0] || null
    gpuFallback = allGpus.length > 0 && (allGpus[0].vendor || '').includes('AMD')
      ? await getGpuMetricsFallback().catch(() => null)
      : allGpus.length > 0 && (allGpus[0].vendor || '').includes('NVIDIA')
      ? await getGpuMetricsFallbackNvidia().catch(() => null)
      : null
  } catch { /* graceful degradation — host metrics may be partial */ }

  // Per-process GPU memory consumers (NVIDIA only; [] on AMD / no nvidia-smi)
  const computeApps = await getComputeApps().catch(() => [])

  let diskUsedPct = 0
  try {
    const fs = await si.fsSize().catch(() => [])
    if (fs && fs.length > 0) {
      const root = fs.find(f => f.mount === '/') || fs[0]
      if (root) diskUsedPct = root.use || 0
    }
  } catch { /* graceful degradation */ }

  return {
    host: {
      hostname,
      addresses: rigDns.lanAddresses(),
      cpuPercent: Math.round(cpuLoad * 100) / 100,
      memUsedMb: Math.round(memUsed / 1024 / 1024),
      memTotalMb: Math.round(memTotal / 1024 / 1024),
      diskUsedPercent: Math.round(diskUsedPct * 100) / 100,
      gpus: allGpus.map(g => ({
        vendor: g.vendor,
        model: g.model,
        vramTotalMb: g.vram,
        vramUsedMb: g.index === 0 ? (g.vramUsed ?? _amdVramUsedMb(g.vram, gpuFallback)) : (g.vramUsed ?? null),
        // nvidia-smi reports util/temp per GPU — use it directly when present so
        // every card on a multi-GPU box (not just index 0) gets real numbers.
        gpuPercent: g.util ?? (g.index === 0 ? (gpuFallback?.gpuPct ?? (() => {
          const total = g.vram
          if (!total || total < 256) return null
          const used = computeApps.reduce((s, a) => s + a.usedMiB, 0)
          if (used === 0) return null
          const pct = Math.round(used / total * 100)
          return pct > 100 ? null : pct
        })()) : null),
        tempC: g.temp ?? (g.index === 0 ? (g.temperatureGpu || gpuFallback?.temp || null) : null),
        computeApps: g.index === 0 ? computeApps : [],
        index: g.index,
      })),
      gpu: allGpus[0] ? {
        vendor: allGpus[0].vendor,
        model: allGpus[0].model,
        vramTotalMb: allGpus[0].vram,
        vramUsedMb: allGpus[0].vramUsed ?? _amdVramUsedMb(allGpus[0].vram, gpuFallback),
        gpuPercent: gpuFallback?.gpuPct ?? (() => {
          const total = allGpus[0].vram
          if (!total || total < 256) return null
          const used = computeApps.reduce((s, a) => s + a.usedMiB, 0)
          if (used === 0) return null
          const pct = Math.round(used / total * 100)
          return pct > 100 ? null : pct
        })(),
        tempC: allGpus[0].temperatureGpu || gpuFallback?.temp || null,
        computeApps,
      } : null,
    },
    services,
    running: runningUnits,
    llms,
    lastUpdated: new Date().toISOString(),
  }
}

/**
 * Convert snapshot to Prometheus text format.
 */
function toPrometheusText(snapshot) {
  const lines = []
  const h = snapshot.host
  const node = h.hostname

  // Host metrics
  lines.push(`# HELP gen_host_cpu_percent Current CPU utilization percentage`)
  lines.push(`# TYPE gen_host_cpu_percent gauge`)
  lines.push(`gen_host_cpu_percent{node="${node}"} ${h.cpuPercent}`)

  lines.push(`# HELP gen_host_mem_used_mb Used memory in megabytes`)
  lines.push(`# TYPE gen_host_mem_used_mb gauge`)
  lines.push(`gen_host_mem_used_mb{node="${node}"} ${h.memUsedMb}`)

  lines.push(`# HELP gen_host_mem_total_mb Total memory in megabytes`)
  lines.push(`# TYPE gen_host_mem_total_mb gauge`)
  lines.push(`gen_host_mem_total_mb{node="${node}"} ${h.memTotalMb}`)

  lines.push(`# HELP gen_host_disk_used_percent Disk usage percentage`)
  lines.push(`# TYPE gen_host_disk_used_percent gauge`)
  lines.push(`gen_host_disk_used_percent{node="${node}"} ${h.diskUsedPercent}`)

  // GPU metrics — one series per GPU with {gpu="N"} label
  // Backward compat: if gpus array is absent but gpu alias exists, emit unlabeled
  const gpuSeries = h.gpus && h.gpus.length > 0 ? h.gpus : (h.gpu ? [{ ...h.gpu, index: 0 }] : [])
  // Metric-major: one HELP/TYPE per family, its samples contiguous (exposition-format
  // rule — per-GPU headers made multi-GPU boxes emit duplicate TYPE lines).
  const gpuLabel = g => h.gpus && h.gpus.length > 0 ? `,gpu="${g.index}"` : ''
  for (const [metric, field, help] of [
    ['gen_gpu_vram_total_mb', 'vramTotalMb', 'Total GPU VRAM in megabytes'],
    ['gen_gpu_vram_used_mb', 'vramUsedMb', 'Used GPU VRAM in megabytes'],
    ['gen_gpu_util_percent', 'gpuPercent', 'GPU utilization percentage'],
    ['gen_gpu_temp_c', 'tempC', 'GPU temperature in Celsius'],
  ]) {
    const have = gpuSeries.filter(g => g[field] != null)  // a null sample poisons the whole scrape
    if (!have.length) continue
    lines.push(`# HELP ${metric} ${help}`)
    lines.push(`# TYPE ${metric} gauge`)
    for (const g of have) lines.push(`${metric}{node="${node}"${gpuLabel(g)}} ${g[field]}`)
  }

  // Service metrics
  for (const svc of snapshot.services) {
    const label = svc.name
    const svcNode = node

    // Service up gauge
    lines.push(`# HELP gen_service_up Whether the service is reachable`)
    lines.push(`# TYPE gen_service_up gauge`)
    lines.push(`gen_service_up{node="${svcNode}",service="${label}"} ${svc.up ? 1 : 0}`)

    // Queue pending
    lines.push(`# HELP gen_queue_pending Pending jobs in service queue`)
    lines.push(`# TYPE gen_queue_pending gauge`)
    lines.push(`gen_queue_pending{node="${svcNode}",service="${label}"} ${svc.queue}`)

    // Running count
    lines.push(`# HELP gen_requests_running Currently running jobs`)
    lines.push(`# TYPE gen_requests_running gauge`)
    lines.push(`gen_requests_running{node="${svcNode}",service="${label}"} ${svc.running}`)

    // Llama-cpp slot telemetry
    if (svc.type === 'llama_cpp') {
      lines.push(`# HELP gen_llama_active_slots Actively processing slots`)
      lines.push(`# TYPE gen_llama_active_slots gauge`)
      lines.push(`gen_llama_active_slots{node="${svcNode}",service="${label}"} ${svc.activeSlots}`)

      lines.push(`# HELP gen_llama_prompt_tokens Total prompt tokens across all slots`)
      lines.push(`# TYPE gen_llama_prompt_tokens gauge`)
      lines.push(`gen_llama_prompt_tokens{node="${svcNode}",service="${label}"} ${svc.totalPromptTokens}`)

      lines.push(`# HELP gen_llama_decoded_tokens Total decoded tokens across all slots`)
      lines.push(`# TYPE gen_llama_decoded_tokens gauge`)
      lines.push(`gen_llama_decoded_tokens{node="${svcNode}",service="${label}"} ${svc.totalDecoded}`)
    }

    // Per-model metrics
    for (const m of svc.models) {
      const modelName = m.name.replace(/"/g, '\\"')
      lines.push(`# HELP gen_model_loaded Whether a model is loaded in this service`)
      lines.push(`# TYPE gen_model_loaded gauge`)
      lines.push(`gen_model_loaded{node="${svcNode}",service="${label}",model="${modelName}"} 1`)

      if (m.vram) {
        lines.push(`# HELP gen_model_vram_mb VRAM used by a loaded model`)
        lines.push(`# TYPE gen_model_vram_mb gauge`)
        lines.push(`gen_model_vram_mb{node="${svcNode}",service="${label}",model="${modelName}"} ${m.vram}`)
      }
    }
  }

  return lines.join('\n') + '\n'
}

/**
 * Emit Prometheus metrics for every box in a /fleet response.
 * Each box gets its own host+gpu-labeled series so Grafana sees all nodes.
 * Down boxes get up=0 with no GPU/service series.
 */
function fleetToPrometheusText(fleetData, skipNode = null) {
  const lines = []
  for (const b of (fleetData.boxes || [])) {
    if (b.name === skipNode) continue
    const node = b.name
    if (!b.up) {
      lines.push(`gen_host_cpu_percent{node="${node}"} 0`)
      lines.push(`gen_host_mem_used_mb{node="${node}"} 0`)
      lines.push(`gen_host_mem_total_mb{node="${node}"} 0`)
      lines.push(`gen_host_disk_used_percent{node="${node}"} 0`)
      lines.push(`gen_service_up{node="${node}",service="_"} 0`)
      continue
    }
    // Host metrics — fleet aggregates VRAM to totals; emit what we have
    lines.push(`gen_host_cpu_percent{node="${node}"} ${b.util}`)
    lines.push(`gen_host_mem_used_mb{node="${node}"} 0`)
    lines.push(`gen_host_mem_total_mb{node="${node}"} 0`)
    lines.push(`gen_host_disk_used_percent{node="${node}"} 0`)
    // GPU — fleet gives aggregated totals; emit as gpu="0" for compatibility
    // (per-GPU breakdown requires each box's /status; this is best-effort)
    lines.push(`gen_gpu_vram_total_mb{node="${node}",gpu="0"} ${Math.round(b.vramTotal * 1024)}`)
    lines.push(`gen_gpu_vram_used_mb{node="${node}",gpu="0"} ${Math.round(b.vramUsed * 1024)}`)
    lines.push(`gen_gpu_util_percent{node="${node}",gpu="0"} ${b.util}`)
    lines.push(`gen_gpu_temp_c{node="${node}",gpu="0"} ${b.temp || 0}`)
    // Service up
    lines.push(`gen_service_up{node="${node}",service="rig"} 1`)
    lines.push(`gen_queue_pending{node="${node}",service="rig"} 0`)
    lines.push(`gen_requests_running{node="${node}",service="rig"} 0`)
  }
  return lines.join('\n') + '\n'
}

/**
 * Start the telemetry serve loop.
 * @param {object} opts
/**
 * Reduce a /status response's host.gpus (or legacy host.gpu) into one summary
 * for the fleet view — sum VRAM across every GPU, take the max util/temp (the
 * hottest card is what's worth flagging at a glance), not just GPU 0's numbers.
 * Returns { vramTotal, vramUsed, util, temp, model } in GB / percent / celsius.
 */
function aggregateGpus(host) {
  const gpus = host.gpus && host.gpus.length > 0
    ? host.gpus
    : (host.gpu ? [host.gpu] : [])
  const vramTotal = gpus.reduce((s, g) => s + (g.vramTotalMb || 0), 0) / 1024
  const vramUsed = gpus.reduce((s, g) => s + (g.vramUsedMb || 0), 0) / 1024
  const util = gpus.length > 0 ? Math.max(...gpus.map(g => g.gpuPercent ?? 0)) : 0
  const temp = gpus.length > 0 ? Math.max(...gpus.map(g => g.tempC ?? 0)) : 0
  const model = gpus.length === 0 ? '—' : gpus.length === 1 ? gpus[0].model : `${gpus[0].model} ×${gpus.length}`
  return { vramTotal, vramUsed, util, temp, model }
}

// ── Push reporting ─────────────────────────────────────────────────────────────
//
// Every box's agent POSTs its /status snapshot to the hub's /report on a timer;
// the hub keeps the last report per box and derives health from *silence*:
// a box that stops reporting goes stale, then down. No hub→box polling.

const REPORT_STALE_MS = 45 * 1000       // 3 missed 15s reports
const REPORT_DOWN_MS  = 5 * 60 * 1000
const REPORT_MAX_BYTES = 1024 * 1024

/** Summarize one /status snapshot into a /fleet member. */
function summarizeStatus(name, data) {
  const { vramTotal, vramUsed, util, temp, model: gpuModel } = aggregateGpus(data.host || {})
  const llms = data.llms || null
  let model = llms && llms.length ? llms[0].model : '—'
  for (const svc of (data.services || [])) {
    const loaded = (svc.models || []).find(m => m.loaded)
    if (loaded && model === '—') { model = loaded.name; break }
  }
  return {
    name,
    util,
    vramUsed: Math.round(vramUsed * 10) / 10,
    vramTotal: Math.round(vramTotal * 10) / 10,
    temp,
    model,
    gpu: gpuModel,
    // absent when the box's agent predates them — "unknown", not "none"
    ...(data.running ? { running: data.running } : {}),
    ...(llms ? { llms } : {}),
  }
}

/**
 * Build the /fleet aggregate from received reports.
 * @param {Map<string,{snapshot,receivedAt}>} reports — keyed by reporting hostname
 * @param {Array} boxes — roster (label/host/aliases); reporters off-roster are appended
 * Returns { boxes: [{name, util, vramUsed, vramTotal, temp, model, gpu, up, state, lastSeen}] }
 * state: up | stale | down; lastSeen: seconds since last report (null = never).
 */
/** Roster name for a reporting hostname (label/host/alias match), or null if off-roster. */
function rosterName(boxes, host) {
  const names = [host, String(host).replace(/\.local$/, '')]   // macs report as "<name>.local"
  const box = (boxes || []).find(b => !b.skip && [b.label, b.host, ...(b.aliases || [])].some(n => names.includes(n)))
  return box ? (box.label || box.host) : null
}

function fleetFromReports(reports, boxes = [], now = Date.now()) {
  const nameFor = host => rosterName(boxes, host) || host
  const latest = new Map()   // roster name → newest report
  for (const [host, rep] of reports) {
    const name = nameFor(host)
    if (!latest.has(name) || latest.get(name).receivedAt < rep.receivedAt) latest.set(name, rep)
  }
  const names = boxes.filter(b => !b.skip).map(b => b.label || b.host)
  for (const name of [...latest.keys()].sort()) if (!names.includes(name)) names.push(name)

  return {
    boxes: [...new Set(names)].map(name => {
      const rep = latest.get(name)
      if (!rep) return { name, util: 0, vramUsed: 0, vramTotal: 0, temp: 0, model: '—', gpu: '—', up: false, state: 'down', lastSeen: null }
      const age = now - rep.receivedAt
      const state = age > REPORT_DOWN_MS ? 'down' : age > REPORT_STALE_MS ? 'stale' : 'up'
      return { ...summarizeStatus(name, rep.snapshot), up: state !== 'down', state, lastSeen: Math.round(age / 1000) }
    }),
  }
}

/** POST a JSON body; resolves true on 2xx, false otherwise. Never throws. */
function postJson(url, body, timeout = 5000) {
  return new Promise(resolve => {
    const payload = JSON.stringify(body)
    const req = http.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      signal: AbortSignal.timeout(timeout),
    }, res => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 300) })
    req.on('error', () => resolve(false))
    req.end(payload)
  })
}

/** Read a request body as JSON, capped at REPORT_MAX_BYTES. */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', c => {
      body += c
      if (body.length > REPORT_MAX_BYTES) { reject(new Error('report too large')); req.destroy() }
    })
    req.on('end', () => { try { resolve(JSON.parse(body)) } catch (e) { reject(e) } })
    req.on('error', reject)
  })
}

/** Is this hub URL ourselves? (Then we record locally instead of POSTing.) */
function hubIsSelf(hubUrl, aliases = []) {
  try {
    const h = new URL(hubUrl).hostname.toLowerCase()
    return h === LOCAL_HOSTNAME || h === 'localhost' || h.startsWith('127.') || aliases.includes(h)
  } catch { return false }
}

/** Prometheus: seconds since each box last reported. */
function reportAgeToPrometheusText(fleet) {
  const lines = ['# HELP grim_rig_last_report_seconds Seconds since the box last pushed a report to the hub',
                 '# TYPE grim_rig_last_report_seconds gauge']
  for (const b of fleet.boxes) if (b.lastSeen != null) lines.push(`grim_rig_last_report_seconds{node="${b.name}"} ${b.lastSeen}`)
  return lines.join('\n') + '\n'
}

/**
 * Serve a static file from disk.
 */
function serveStatic(filePath, contentType) {
  try {
    const body = fs.readFileSync(filePath, 'utf8')
    return { status: 200, contentType, body }
  } catch {
    return null
  }
}

/**
 * Serve a dashboard-only HTTP server (no poller, no local metrics).
 * Only exposes /cluster (HTML) and /fleet (JSON aggregate).
 * @param {object} opts
 * @param {number} opts.port — HTTP listen port
 * @param {string} opts.listen — bind address
 * @param {object} opts.boxes — loaded rig.json boxes
 * @returns {object} — { server, stop }
 */
function serveDashboard({ port = 3003, listen = '0.0.0.0', hub = null }) {
  // HTTP server — no poller, no local snapshot
  const server = http.createServer(async (req, res) => {
    if (req.url === '/cluster' && req.method === 'GET') {
      const htmlPath = path.join(__dirname, '..', 'deploy', 'rig-cluster.html')
      const result = serveStatic(htmlPath, 'text/html; charset=utf-8')
      if (result) {
        res.writeHead(result.status, { 'Content-Type': result.contentType })
        res.end(result.body)
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('cluster page not found\n')
      }
      return
    }

    if (req.url === '/fleet' && req.method === 'GET') {
      try {
        const fleet = hub ? await fetchFleetRemote(hub) : { boxes: [] }
        if (!fleet) throw new Error(`hub ${hub} unreachable`)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(fleet))
      } catch (e) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: e.message }))
      }
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('not found\n')
  })

  server.on('error', (e) => {
    process.stderr.write(`grim rig serve --dashboard: server error: ${e.message}\n`)
  })

  server.listen(port, listen, () => {
    console.log(`grim rig serve --dashboard: listening on ${listen}:${port}`)
    console.log(`  /cluster — instrument cluster (HTML)`)
    console.log(`  /fleet   — aggregate fleet status (JSON)`)
  })

  return {
    server,
    stop() {
      return new Promise(resolve => server.close(resolve))
    },
  }
}

/**
 * @param {number} opts.port — HTTP listen port
 * @param {number} opts.interval — poll interval in seconds
 * @param {string} opts.listen — bind address
 * @param {object} opts.boxes — loaded rig.json boxes
 * @returns {object} — { server, stop }
 */
function serve({ port = 18081, interval = 5, listen = '127.0.0.1', boxes, probe = false, probeInterval = 60, nPredict = 16, probeTargets: probeTargetsArg = null, hub = null, pushInterval = 15, hostSync = null }) {
  // Scrub X11 env vars so si.graphics() → xrandr fails instantly/silently
  // instead of spamming "X11 connection rejected" on every poll.
  delete process.env.DISPLAY
  delete process.env.XAUTHORITY

  let snapshot = {
    host: { hostname: os.hostname().toLowerCase(), cpuPercent: 0, memUsedMb: 0, memTotalMb: 0, diskUsedPercent: 0, gpu: null },
    services: [],
    lastUpdated: null,
  }

  // Last report per box (hub role). Our own snapshot is recorded each poll, so
  // any agent can answer /fleet; on the hub, the other boxes POST in via /report.
  const reports = new Map()
  const selfHub = hub && hubIsSelf(hub, ((boxes || []).find(b => (b.aliases || []).includes(LOCAL_HOSTNAME)) || {}).aliases)
  const pushTo = hub && !selfHub ? hub.replace(/\/$/, '') + '/report' : null
  let lastPush = 0
  let pushFailing = false

  // Hub-only host→IP sync (hostSync = { root, dnsFile }): reported LAN addresses →
  // KB host entity (the authority) → dnsmasq hosts file (derived view).
  const lastAddrs = new Map()   // roster name → last-seen IP key, so the KB is touched only on change
  const warnedSpoof = new Set()
  const regenDns = () => {
    if (!hostSync || !hostSync.dnsFile) return
    try {
      const { scanHostEntities } = require('./grim-host')
      if (rigDns.writeIfChanged(hostSync.dnsFile, rigDns.buildDnsHosts(scanHostEntities(hostSync.root)))) {
        process.stderr.write(`grim rig serve: dns hosts rewritten → ${hostSync.dnsFile}\n`)
      }
    } catch (e) {
      process.stderr.write(`grim rig serve: dns hosts regen failed: ${e.message}\n`)
    }
  }
  const noteAddresses = (host, addrs, remote = null) => {
    if (!hostSync) return
    const name = rosterName(boxes, host)
    if (!name) return                                   // only roster boxes get DNS
    const ips = rigDns.publishableIps(addrs)
    if (!ips.length) return                             // never wipe a box's DNS on an empty report
    const from = remote && remote.replace(/^::ffff:/, '')
    if (from && !ips.includes(from)) {                  // report must come from one of its own addresses
      if (!warnedSpoof.has(name)) process.stderr.write(`grim rig serve: ignoring addresses for ${name} — report came from ${from}, not ${ips.join('/')}\n`)
      warnedSpoof.add(name)
      return
    }
    warnedSpoof.delete(name)
    const key = ips.join(',')
    if (lastAddrs.get(name) === key) return
    try {
      const result = rigDns.syncHostAddresses(hostSync.root, name, addrs)
      lastAddrs.set(name, key)
      if (result === 'updated') {
        process.stderr.write(`grim rig serve: ${name} addresses → ${key} (KB updated)\n`)
        regenDns()
      }
    } catch (e) {
      process.stderr.write(`grim rig serve: host sync for ${name} failed: ${e.message}\n`)
    }
  }
  regenDns()   // boot: publish whatever the KB already knows

  // Background poller loop
  let running = true
  const poll = async () => {
    while (running) {
      try {
        snapshot = await buildSnapshot(boxes)
        reports.set(snapshot.host.hostname, { snapshot, receivedAt: Date.now() })
        if (!pushTo) noteAddresses(snapshot.host.hostname, snapshot.host.addresses)
        if (pushTo && Date.now() - lastPush >= pushInterval * 1000) {
          lastPush = Date.now()
          const ok = await postJson(pushTo, snapshot)
          if (ok === pushFailing) {   // log transitions only, not every miss
            process.stderr.write(ok ? `grim rig serve: push to ${pushTo} recovered\n` : `grim rig serve: push to ${pushTo} failing\n`)
            pushFailing = !ok
          }
        }
      } catch (e) {
        // Never crash the server on poll failure
        process.stderr.write(`grim rig serve: poll error: ${e.message}\n`)
      }
      await new Promise(r => setTimeout(r, interval * 1000))
    }
  }
  poll()

  // Opt-in throughput prober (--probe). Separate, slower cadence than the poll:
  // each tick fires one tiny /completion per llama box for prefill/decode tps,
  // and probeLlama skips any box whose slots are all busy — so real work is
  // never displaced. Results ride out on /metrics as gen_llama_probe_*.
  let probeResults = []
  // Explicit targets (grim rig serve --probe host1 host2) override roster
  // enumeration, so probing works before the overlay lists llama_cpp services.
  const probeTargets = !probe ? []
    : (probeTargetsArg && probeTargetsArg.length ? probeTargetsArg : llamaTargetsFrom(boxes))
  const probeLoop = async () => {
    while (running) {
      try {
        probeResults = await Promise.all(probeTargets.map(t => probeLlama(t, { nPredict })))
      } catch (e) {
        process.stderr.write(`grim rig serve: probe error: ${e.message}\n`)
      }
      await new Promise(r => setTimeout(r, probeInterval * 1000))
    }
  }
  if (probe && probeTargets.length > 0) probeLoop()

  // HTTP server
  const server = http.createServer(async (req, res) => {
    if (req.url === '/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(snapshot, null, 2))
      return
    }

    if (req.url === '/report' && req.method === 'POST') {
      try {
        const report = await readJsonBody(req)
        const host = report && report.host && String(report.host.hostname || '').toLowerCase()
        if (!host) throw new Error('report missing host.hostname')
        reports.set(host, { snapshot: report, receivedAt: Date.now() })
        noteAddresses(host, report.host.addresses, req.socket.remoteAddress)
        res.writeHead(204)
        res.end()
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: e.message }))
      }
      return
    }

    if (req.url === '/hmm' && req.method === 'GET') {
      try {
        const root = path.join(os.homedir(), 'src', 'me')
        const projects = scanProjects(root).map(p => projectStatus(p, Math.floor(Date.now() / 1000)))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ host: os.hostname().toLowerCase(), projects }))
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: e.message }))
      }
      return
    }

    if (req.url === '/metrics' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      const root = path.join(os.homedir(), 'src', 'me')
      let hmmLines = ''
      try {
        const projects = scanProjects(root).map(p => projectStatus(p, Math.floor(Date.now() / 1000)))
        hmmLines = toPrometheus(projects, os.hostname().toLowerCase())
      } catch { /* hmm metrics unavailable — skip */ }
      // Emit local snapshot + fleet-wide metrics so Grafana sees all boxes
      // Skip the local node in fleet output to avoid duplicates
      let fleetLines = ''
      try {
        const fleet = fleetFromReports(reports, boxes)
        const localNode = os.hostname().toLowerCase()
        fleetLines = fleetToPrometheusText(fleet, localNode) + reportAgeToPrometheusText(fleet)
      } catch { /* fleet unavailable — skip */ }
      const probeLines = probeResults.length ? probeToProm(probeResults) : ''
      res.end(toPrometheusText(snapshot) + fleetLines + probeLines + (hmmLines ? hmmLines + '\n' : ''))
      return
    }

    if (req.url === '/cluster' && req.method === 'GET') {
      const htmlPath = path.join(__dirname, '..', 'deploy', 'rig-cluster.html')
      const result = serveStatic(htmlPath, 'text/html; charset=utf-8')
      if (result) {
        res.writeHead(result.status, { 'Content-Type': result.contentType })
        res.end(result.body)
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('cluster page not found\n')
      }
      return
    }

    if (req.url === '/fleet' && req.method === 'GET') {
      try {
        const fleet = fleetFromReports(reports, boxes)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(fleet))
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: e.message }))
      }
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('not found\n')
  })

  server.on('error', (e) => {
    process.stderr.write(`grim rig serve: server error: ${e.message}\n`)
  })

  server.listen(port, listen, () => {
    console.log(`grim rig serve: listening on ${listen}:${port}`)
    console.log(`  /status  — JSON snapshot`)
    console.log(`  /hmm     — pact project statuses (JSON)`)
    console.log(`  /metrics — Prometheus text`)
    console.log(`  /cluster — instrument cluster (HTML)`)
    console.log(`  /fleet   — aggregate fleet status from pushed reports (JSON)`)
    console.log(`  /report  — POST: boxes push their /status snapshot here`)
    console.log(`  poll interval: ${interval}s`)
    if (hostSync) console.log(`  host sync: reported addresses → KB host entities${hostSync.dnsFile ? ` → ${hostSync.dnsFile}` : ' (no GRIMOIRE_DNS_HOSTS — dnsmasq file off)'}`)
    console.log(pushTo ? `  push: ${pushTo} every ${pushInterval}s` : `  push: off (${selfHub ? 'this box is the hub' : 'no hub resolved'})`)
    if (probe && probeTargets.length > 0) {
      console.log(`  probe: ${probeTargets.length} llama box(es) every ${probeInterval}s → gen_llama_probe_*`)
    } else if (probe) {
      console.log(`  probe: enabled but no llama_cpp boxes in roster — nothing to probe`)
    }
  })

  return {
    server,
    stop() {
      running = false
      return new Promise(resolve => server.close(resolve))
    },
    // Expose snapshot for testing
    getSnapshot() { return snapshot },
    reports,
  }
}

module.exports = { status, controlService, findBoxesForService, parseVRAM, parseBoxOutput, fmtGPU, fmtServices, gpuName, displayRows, detailLines, fillLlms, buildScript, checkBox, summarizeStatus, serviceType, metricsUrl, pollService, discoverLocalServices, parseNvidiaSmi, parseRocmSmi, getComputeApps, getSmiGpus, parseSmiGpus, getNvtopGpus, parseNvtop, selectComputeGpu, selectAllComputeGpus, buildSnapshot, toPrometheusText, aggregateGpus, fleetFromReports, rosterName, hubIsSelf, serveStatic, serve, serveDashboard, loadBoxes, loadBoxesGraceful, fetchFleetRemote, fleetToDisplay, resolveRigHub, parseDuration, toEpoch, queryRange, summarize, fmt, history, upsertBox, reconcileTelemetry }

// ── History (Prometheus query_range) ──────────────────────────────────────────

/**
 * Parse a duration string like '10m', '2h', '1d' into seconds.
 */
function parseDuration(dur) {
  const m = String(dur).match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/)
  if (!m) throw new Error(`invalid duration: ${dur} (use e.g. 10m, 2h, 1d)`)
  const [, val, unit] = m
  const mult = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 }[unit]
  return Math.round(parseFloat(val) * mult * 1000) / 1000 // seconds as float
}

/**
 * Format a timestamp (epoch seconds or ISO) to epoch seconds.
 */
function toEpoch(ts) {
  if (/^\d+(\.\d+)?$/.test(String(ts))) return parseFloat(ts)
  return new Date(ts).getTime() / 1000
}

/**
 * Query Prometheus query_range and return the result matrix.
 */
async function queryRange(promUrl, query, start, end, step) {
  const params = new URLSearchParams({ query, start: String(start), end: String(end), step: String(step) })
  const url = `${promUrl.replace(/\/$/, '')}/api/v1/query_range?${params}`
  const res = await fetchJson(url, 10000)
  if (res.status !== 'success') throw new Error(`prometheus query failed: ${JSON.stringify(res)}`)
  return res.data
}

/**
 * Compute min/max/avg/last from a list of {v, t} points.
 */
function summarize(points) {
  const vals = points.map(p => p.v).filter(v => v != null && !isNaN(v))
  if (!vals.length) return { min: null, max: null, avg: null, last: null }
  return {
    min:  Math.min(...vals),
    max:  Math.max(...vals),
    avg:  vals.reduce((a, b) => a + b, 0) / vals.length,
    last: vals[vals.length - 1],
  }
}

/**
 * Format a number to a readable string.
 */
function fmt(n) {
  if (n == null) return '—'
  if (Number.isInteger(n)) return String(n)
  return n.toFixed(2)
}

/**
 * grim rig history <host> [options]
 */
async function history({ host, metrics, last, from, to, json }) {
  if (!config.prometheus) {
    console.error('error: endpoints.prometheus not configured in ~/.config/lbl-config.json')
    console.error('Run: grim config sync  (or set PROMETHEUS_HOST)')
    process.exit(1)
  }

  // Determine time window
  let start, end
  if (last) {
    const dur = parseDuration(last)
    end = Date.now() / 1000
    start = end - dur
  } else if (from && to) {
    start = toEpoch(from)
    end = toEpoch(to)
  } else {
    const dur = 600 // 10m default
    end = Date.now() / 1000
    start = end - dur
  }

  if (start >= end) throw new Error('--from must be before --to')

  const range = end - start
  const rawStep = range / 100
  const step = Math.max(5, Math.round(rawStep / 5) * 5) // floor to 5s interval

  // Metric definitions
  const metricDefs = {
    cpu:  `gen_host_cpu_percent{node="${host}"}`,
    ram:  `gen_host_mem_used_mb{node="${host}"}`,
    gpu:  `gen_gpu_util_percent{node="${host}"}`,
    vram: `gen_gpu_vram_used_mb{node="${host}"}`,
  }

  const selected = metrics && metrics.length ? metrics : ['cpu', 'ram', 'gpu', 'vram']
  const queries = selected.map(m => {
    if (!metricDefs[m]) throw new Error(`unknown metric: ${m} (valid: cpu, ram, gpu, vram)`)
    return { key: m, query: metricDefs[m] }
  })

  // Fetch all queries in parallel
  const results = await Promise.all(
    queries.map(async ({ key, query }) => {
      const data = await queryRange(config.prometheus, query, start, end, step)
      return { key, ...data }
    })
  )

  if (json) {
    const out = {}
    for (const r of results) {
      const series = {}
      for (const matrix of r.result || []) {
        const labels = matrix.metric
        const key = labels.gpu != null ? `${r.key}[gpu=${labels.gpu}]` : r.key
        series[key] = matrix.values.map(([t, v]) => ({ t: new Date(t * 1000).toISOString(), v: parseFloat(v) }))
      }
      out[r.key] = series
    }
    console.log(JSON.stringify(out, null, 2))
    return
  }

  // Human-readable output
  console.log(`\n  ${host}  ${new Date(start * 1000).toISOString()} → ${new Date(end * 1000).toISOString()}  (step ${step}s)\n`)

  for (const r of results) {
    const matrix = r.result || []
    if (!matrix.length) {
      console.log(`  ${r.key}: no data\n`)
      continue
    }

    for (const m of matrix) {
      const labels = m.metric
      const suffix = labels.gpu != null ? ` [gpu=${labels.gpu}]` : ''
      const points = m.values.map(([t, v]) => ({ t, v: parseFloat(v) }))
      const sum = summarize(points)

      console.log(`  ${r.key}${suffix}`)
      console.log(`    min ${fmt(sum.min)}  max ${fmt(sum.max)}  avg ${fmt(sum.avg)}  last ${fmt(sum.last)}`)
      console.log()
    }
  }
}

// ── CLI ───────────────────────────────────────────────────────────────────────

// The llama_cpp hosts in a roster as host:port. Pure over the boxes array so
// both the probe subcommand and the serve loop share one enumeration.
function llamaTargetsFrom(boxes) {
  const targets = []
  for (const box of boxes || []) {
    for (const svc of box.services || []) {
      const name = typeof svc === 'string' ? svc : (svc.name || svc.type || '')
      if (serviceType(name) !== 'llama_cpp') continue
      targets.push(`${box.host}:${(svc && svc.port) || 11311}`)
    }
  }
  return targets
}

// Same, resolving the roster itself. Uses loadFleet directly (not loadBoxes,
// which exits on an empty roster) so the no-args probe degrades to [].
async function llamaTargetsFromFleet() {
  try { return llamaTargetsFrom(await loadFleet(config)) } catch { return [] }
}

// `grim rig probe [host…]` — the last-llama successor: model/config/load-or-fail,
// KV occupancy, and live prefill/decode tps via a tiny synthetic completion.
// --prom emits Prometheus text (stream it); --watch redraws; --no-probe is
// read-only (skips the synthetic generation).
async function probeCommand(args) {
  const explicit = args._.slice(1)
  const targets = explicit.length ? explicit : await llamaTargetsFromFleet()
  if (targets.length === 0) {
    console.error('grim rig probe: no targets — pass a host (grim rig probe <host>) or register a llama_cpp service in the fleet.')
    process.exit(1)
  }
  const nPredict = Number(args.predict) > 0 ? Number(args.predict) : 16
  // Default ON for the probe subcommand; --no-probe makes it read-only. Read the
  // raw flag (minimist booleans default to false, so parsed args can't tell
  // "omitted" from "--no-probe").
  const opts = { nPredict, probe: !process.argv.includes('--no-probe') }

  const once = async () => {
    const results = await Promise.all(targets.map(t => probeLlama(t, opts)))
    process.stdout.write(args.prom ? probeToProm(results) : renderProbe(results))
  }

  if (!args.watch) return once()

  const interval = (Number(args.interval) > 0 ? Number(args.interval) : 3) * 1000
  process.stdout.write('\x1b[?25l')
  const restore = () => { process.stdout.write('\x1b[?25h'); process.exit(0) }
  process.on('SIGINT', restore); process.on('SIGTERM', restore)
  for (;;) {
    console.clear()
    console.log(`  🔦 llama probe — ${targets.join(', ')}   (Ctrl-C to leave)\n`)
    await once()
    await new Promise(r => setTimeout(r, interval))
  }
}

async function main() {
  const args = minimist(process.argv.slice(3), {
    boolean: ['json', 'help', 'dashboard', 'prom', 'watch', 'probe'],
    string:  ['box', 'probe-interval'],
    alias:   { j: 'json', h: 'help', b: 'box', n: 'predict' },
  })

  const sub = args._[0] || 'status'

  if (args.help || sub === 'help') {
    console.log(`
  Usage: grim rig [status] [--json]
         grim rig up <service> [--box <name>]
         grim rig down <service> [--box <name>]
         grim rig history <host> [--last 10m | --from <ts> --to <ts>] [--metrics cpu,ram,gpu,vram] [--json]
         grim rig serve [--port 18081] [--interval 5] [--push-interval 15] [--listen 127.0.0.1]
         grim rig serve --probe [--probe-interval 60] [-n 16]   Stream llama tps to /metrics
         grim rig serve --dashboard [--port 3003] [--listen 0.0.0.0]
         grim rig probe [host…] [--prom] [--watch [--interval 3]] [-n 16] [--no-probe]
         grim rig reconcile              Regenerate telemetry from rig.json + reload Prometheus

  Subcommands:
    status (default)   GPUs, model servers and running services on every box
    up <service>       systemctl start <service>
    down <service>     systemctl stop <service>
    history <host>     Query Prometheus for host telemetry over a time range
    probe [host…]      llama-server model/config/load + prefill+decode tps (last-llama successor)
    serve              Start resident telemetry agent (/status + /metrics)
    serve --dashboard  Fleet dashboard front-door (/cluster + /fleet)
    reconcile          Regenerate Prometheus scrape config + Grafana dashboards from rig.json

  Options:
    --box <name>   Target a specific box (required when service is on multiple boxes)
    --json         Machine-readable status output
    --port <n>     HTTP port for serve (default: 18081) or --dashboard (default: 3003)
    --interval <s> Poll interval in seconds for serve (default: 5)
    --push-interval <s>  serve: push this box's snapshot to the rig hub's /report (default: 15)
    --listen <addr> Bind address for serve (default: 127.0.0.1) or --dashboard (default: 0.0.0.0)
    --dashboard    Dashboard mode: no poller, only /cluster + /fleet
    --last <dur>   Time window for history (default: 10m; e.g. 10m, 2h, 1d)
    --from <ts>    Start time for history (ISO or epoch)
    --to <ts>      End time for history (ISO or epoch)
    --metrics <m>  Comma-separated metrics: cpu,ram,gpu,vram (default: all)
    --prom         probe: emit Prometheus text instead of the terminal view
    --watch        probe: redraw on an interval (with --interval, default 3s)
    -n <tokens>    probe/serve: tokens generated for the throughput sample (default: 16)
    --no-probe     probe: read-only (skip the synthetic generation)
    --probe        serve: enable the throughput prober (off by default)
    --probe-interval <s>  serve: seconds between probe sweeps (default: 60)

  Config:
    Box roster: KB registry (tag: hardware/inventory), derived via lib/fleet.js
    $GRIMOIRE_ROOT/rig.json — service-check overlay (copy from rig.example.json)
    ~/.config/lbl-config.json endpoints.rig_hub — hub URL for client boxes
    ~/.config/lbl-config.json endpoints.prometheus — Prometheus URL (default: http://localhost:9090)
    Service control fields:
      "unit": "name"         systemctl unit name (default: service name)
      "scope": "user"        use systemctl --user instead of system
      "start": "cmd"         override: run this command to start
      "stop":  "cmd"         override: run this command to stop
`)
    return
  }

  if (sub === 'status') {
    await status({ json: args.json })
    return
  }

  if (sub === 'gpu') {
    // Fetch GPU snapshot from a box's rig-serve endpoint.
    // `grim rig gpu`          — local box (localhost:18081)
    // `grim rig gpu --box superack` — remote box (superack:18081)
    // `grim rig gpu --json`    — raw JSON (includes computeApps)
    const boxName = args.box
    const host = boxName ? `${boxName}:18081` : 'localhost:18081'
    const url = `http://${host}/status`
    try {
      const data = await fetchJson(url, 5000)
      const gpus = data.host?.gpus || []
      if (args.json) {
        console.log(JSON.stringify({ box: boxName || 'localhost', ...data.host, lastUpdated: data.lastUpdated }, null, 2))
      } else if (gpus.length) {
        for (const g of gpus) {
          console.log(`[${boxName || 'localhost'}] GPU ${g.index}: ${g.vendor} ${g.model}`)
          console.log(`  VRAM   ${g.vramUsedMb ?? '?'} / ${g.vramTotalMb} MiB${g.gpuPercent != null ? `  ${g.gpuPercent}%` : ''}`)
          console.log(`  Temp   ${g.tempC ?? '?'} °C`)
          if (g.computeApps && g.computeApps.length) {
            for (const a of g.computeApps) {
              console.log(`  App    pid ${a.pid}  ${a.usedMiB} MiB  ${a.name}`)
            }
          } else {
            console.log(`  Apps   none`)
          }
        }
      } else {
        console.log(`[${boxName || 'localhost'}] no GPU detected`)
      }
    } catch (e) {
      console.error(`grim rig gpu: cannot reach ${url}: ${e.message}`)
      process.exit(1)
    }
    return
  }

  if (sub === 'serve') {
    const boxes   = await loadBoxesGraceful()
    if (args.dashboard) {
      const port    = parseInt(args.port, 10) || 3003
      const listen  = args.listen || '0.0.0.0'
      serveDashboard({ port, listen, hub: resolveRigHub() })
      return
    }
    const port    = parseInt(args.port, 10) || 18081
    const interval = parseInt(args.interval, 10) || 5
    const listen  = args.listen || '127.0.0.1'
    // Opt-in throughput probing (off by default): --probe [--probe-interval 60] [-n 16]
    const probe   = process.argv.includes('--probe')
    const probeInterval = parseInt(args['probe-interval'], 10) || 60
    const nPredict = Number(args.predict) > 0 ? Number(args.predict) : 16
    const probeTargets = args._.slice(1)   // explicit hosts override roster enumeration
    const pushInterval = parseInt(args['push-interval'], 10) || 15
    // Hub with a local KB keeps host→IP current; GRIMOIRE_DNS_HOSTS (server .env)
    // names the dnsmasq hostsdir file to derive, e.g. /var/lib/grimoire-dns/rig-hosts
    const hostSync = isLocal ? { root: config.root, dnsFile: process.env.GRIMOIRE_DNS_HOSTS || null } : null
    serve({ port, interval, listen, boxes, probe, probeInterval, nPredict, probeTargets, hub: resolveRigHub(), pushInterval, hostSync })
    return
  }

  if (sub === 'up' || sub === 'down') {
    const action      = sub === 'up' ? 'start' : 'stop'
    const serviceName = args._[1]
    if (!serviceName) {
      console.error(`Usage: grim rig ${sub} <service> [--box <name>]`)
      process.exit(1)
    }
    await controlService(action, serviceName, { box: args.box || null })
    return
  }

  if (sub === 'history') {
    const host = args._[1]
    if (!host) {
      console.error('Usage: grim rig history <host> [--last 10m | --from <ts> --to <ts>] [--metrics cpu,ram,gpu,vram] [--json]')
      process.exit(1)
    }
    const metrics = args.metrics ? args.metrics.split(',') : null
    await history({
      host,
      metrics,
      last:    args.last    || null,
      from:    args.from    || null,
      to:      args.to      || null,
      json:    args.json    || false,
    })
    return
  }

  if (sub === 'reconcile') {
    if (!config.root) {
      console.error('grim rig reconcile: $GRIMOIRE_ROOT not set — cannot reconcile telemetry')
      process.exit(1)
    }
    const result = await reconcileTelemetry()
    console.log(`reconcile: regenerated=${result.regenerated} reloaded=${result.reloaded}`)
    return
  }

  if (sub === 'probe') {
    await probeCommand(args)
    return
  }

  console.error(`grim rig: unknown subcommand '${sub}'`)
  console.error(`Run 'grim rig --help' for usage.`)
  process.exit(1)
}

if (require.main === module) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}
