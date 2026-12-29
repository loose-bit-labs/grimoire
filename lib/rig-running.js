'use strict'

/**
 * lib/rig-running.js — what is actually running on this box, asked of the box.
 *
 * No hand-written service list: systemd says which services are up or failed, and
 * model servers are found by asking their ports, so one started from a terminal
 * (no unit at all) still shows up. Every probe degrades to [] rather than throwing.
 */

const { execFile } = require('node:child_process')
const fs   = require('node:fs')
const http = require('node:http')
const os   = require('node:os')
const path = require('node:path')

const LLM_PORTS = [11311, 11411, 11511]
const STATES = 'running,failed,activating'
// Installed system-wide by their own installers, but still worth showing.
const SYSTEM_UNITS = /^(ollama|llama|comfyui|a1111)/

function run(cmd, args, timeout = 3000) {
  return new Promise(resolve => {
    execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout)))
  })
}

/** `systemctl list-units --plain --no-legend` → unit names. */
function parseUnitNames(text) {
  return String(text || '').split('\n').map(l => l.trim().split(/\s+/)[0]).filter(n => n && n.endsWith('.service'))
}

/** `systemctl show -p …` (blank-line separated, any key order) → [{ Id, … }]. */
function parseShow(text) {
  return String(text || '').split(/\n\s*\n/).map(block => {
    const unit = {}
    for (const line of block.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) unit[line.slice(0, i)] = line.slice(i + 1)
    }
    return unit
  }).filter(u => u.Id)
}

/** Keep the services someone put on this box; drop the desktop's own (pipewire, dbus, …). */
function ownUnits(units, home) {
  return units
    .filter(u => (u.FragmentPath || '').startsWith(home + '/'))
    .map(toService)
}

function toService(u) {
  const state = u.ActiveState === 'failed' ? 'failed' : u.ActiveState === 'activating' ? 'starting' : 'running'
  return { name: u.Id.replace(/\.service$/, ''), state }
}

async function listUnits(scope = []) {
  const names = parseUnitNames(await run('systemctl', [...scope, 'list-units', '--type=service', `--state=${STATES}`, '--plain', '--no-legend', '--no-pager']))
  if (!names.length) return []
  return parseShow(await run('systemctl', [...scope, 'show', ...names, '-p', 'Id,ActiveState,FragmentPath', '--no-pager']))
}

/** Running, starting and failed services → [{ name, state }], sorted by name. */
async function runningServices() {
  const [user, system] = await Promise.all([listUnits(['--user']), listUnits()])
  const all = [...ownUnits(user, os.homedir()), ...system.filter(u => SYSTEM_UNITS.test(u.Id)).map(toService)]
  return all.sort((a, b) => a.name.localeCompare(b.name))
}

function getJson(url, timeout) {
  return new Promise(resolve => {
    const req = http.get(url, { signal: AbortSignal.timeout(timeout) }, res => {
      let body = ''
      res.on('data', c => { body += c })
      res.on('error', () => resolve(null))
      res.on('end', () => {
        try { resolve(res.statusCode === 200 ? JSON.parse(body) : null) } catch { resolve(null) }
      })
    })
    req.on('error', () => resolve(null))
  })
}

/** One OpenAI-style model server → { port, model, ctx, slots, busy }, or null. */
async function askLlm(host, port, timeout = 1500) {
  const [models, slots] = await Promise.all([
    getJson(`http://${host}:${port}/v1/models`, timeout),
    getJson(`http://${host}:${port}/slots`, timeout),
  ])
  const first = models && Array.isArray(models.data) ? models.data[0] : null
  if (!first || !first.id) return null
  const list = Array.isArray(slots) ? slots : null
  return {
    port,
    model: path.basename(String(first.id)),
    ctx:   (list && list[0] && list[0].n_ctx) || (first.meta && first.meta.n_ctx) || null,
    slots: list ? list.length : null,
    busy:  list ? list.filter(s => s.is_processing).length : null,
  }
}

async function runningLlms(host = '127.0.0.1', { ports = LLM_PORTS, timeout } = {}) {
  return (await Promise.all(ports.map(p => askLlm(host, p, timeout)))).filter(Boolean)
}

/** AMD cards straight from the kernel, in PCI order → [{ total, used, util }] (MiB, %). */
function amdSysfsGpus(root = '/sys/class/drm') {
  const read = f => { try { return fs.readFileSync(f, 'utf8').trim() } catch { return null } }
  let cards
  try { cards = fs.readdirSync(root).filter(n => /^card\d+$/.test(n)) } catch { return [] }
  return cards.map(c => {
    const dev = path.join(root, c, 'device')
    if (read(path.join(dev, 'vendor')) !== '0x1002') return null
    const total = Number(read(path.join(dev, 'mem_info_vram_total')))
    if (!(total > 0)) return null
    const util = read(path.join(dev, 'gpu_busy_percent'))
    let pci = c
    try { pci = path.basename(fs.realpathSync(dev)) } catch { /* keep the card name */ }
    return {
      pci,
      total: Math.round(total / 1048576),
      used:  Math.round(Number(read(path.join(dev, 'mem_info_vram_used')) || 0) / 1048576),
      util:  util == null ? null : Number(util),
    }
  }).filter(Boolean).sort((a, b) => a.pci.localeCompare(b.pci))
}

/** Fill in VRAM the GPU tools could not read. Only when the card counts match, so numbers never land on the wrong card. */
function fillAmdVram(gpus, cards) {
  const amd = gpus.filter(g => /amd|radeon/i.test(`${g.vendor || ''} ${g.model || ''}`))
  if (amd.length !== cards.length) return gpus
  amd.forEach((g, i) => {
    if (g.vram) return
    g.vram = cards[i].total
    g.vramUsed = cards[i].used
    if (g.util == null) g.util = cards[i].util
  })
  return gpus
}

module.exports = { LLM_PORTS, parseUnitNames, parseShow, ownUnits, runningServices, askLlm, runningLlms, amdSysfsGpus, fillAmdVram }
