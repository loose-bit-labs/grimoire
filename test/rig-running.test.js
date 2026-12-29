'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const http = require('node:http')
const { parseUnitNames, parseShow, ownUnits, askLlm, fillAmdVram } = require('../lib/rig-running')
const { displayRows, detailLines, fleetToDisplay, fleetFromReports, fillLlms, buildScript } = require('../bin/grim-rig')

test('systemd output: keeps services installed under home, any key order, with failures', () => {
  assert.deepEqual(parseUnitNames('a.service loaded active running A\nb.timer x\n\n'), ['a.service'])
  const units = parseShow([
    'MainPID=1\nId=bot.service\nActiveState=active\nFragmentPath=/home/u/.config/systemd/user/bot.service',
    'Id=broken.service\nActiveState=failed\nFragmentPath=/home/u/.config/systemd/user/broken.service',
    'Id=pipewire.service\nActiveState=active\nFragmentPath=/usr/lib/systemd/user/pipewire.service',
  ].join('\n\n'))
  assert.deepEqual(ownUnits(units, '/home/u'), [{ name: 'bot', state: 'running' }, { name: 'broken', state: 'failed' }])
})

test('askLlm: reads model, context and busy slots; null when nothing useful answers', async () => {
  const srv = http.createServer((req, res) => {
    const body = req.url === '/slots' ? [{ n_ctx: 65536, is_processing: true }, { n_ctx: 65536, is_processing: false }] : { data: [{ id: 'muse' }] }
    res.end(JSON.stringify(body))
  })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const { port } = srv.address()
  assert.deepEqual(await askLlm('127.0.0.1', port), { port, model: 'muse', ctx: 65536, slots: 2, busy: 1 })
  await new Promise(r => srv.close(r))
  assert.equal(await askLlm('127.0.0.1', port), null)
})

test('fillAmdVram: fills unread cards, but never guesses when the counts differ', () => {
  const cards = [{ total: 30720, used: 100, util: 5 }, { total: 30720, used: 200, util: 6 }]
  const two = () => [{ model: 'AMD V620', vram: null, util: 0 }, { model: 'AMD V620', vram: null, util: 0 }]
  assert.deepEqual(fillAmdVram(two(), cards).map(g => g.vramUsed), [100, 200])
  assert.deepEqual(fillAmdVram(two(), cards.slice(1)).map(g => g.vram), [null, null])
})

test('service check that prints FAIL but exits 0 is a FAIL, not a green light', () => {
  const services = [
    { name: 'liar', check: 'false && echo OK || echo FAIL' },
    { name: 'good', check: 'true && echo OK || echo FAIL' },
    { name: 'plain', check: 'false' },
    { name: 'quiet', check: 'true' },
  ]
  const out = execFileSync('bash', { input: buildScript({ services }) }).toString()
  for (const want of ['liar:FAIL', 'good:OK', 'plain:FAIL', 'quiet:OK']) assert.match(out, new RegExp(`^${want}$`, 'm'))
})

test('fleet: running services and models travel from report to table', () => {
  const now = Date.now()
  const snapshot = {
    host: { hostname: 'box', gpus: [{ model: 'Card', vramTotalMb: 16384, vramUsedMb: 8192, gpuPercent: 40, tempC: 50 }] },
    services: [], running: [{ name: 'bot', state: 'running' }, { name: 'broken', state: 'failed' }],
    llms: [{ port: 11311, model: 'muse', ctx: 262144, slots: 4, busy: 2 }],
  }
  const fleet = fleetFromReports(new Map([['box', { snapshot, receivedAt: now }]]), [], now)
  assert.equal(fleet.boxes[0].model, 'muse')
  const text = displayRows(fleet.boxes.map(fleetToDisplay)).join('\n')
  assert.match(text, /muse :11311  256k ctx  2\/4 busy/)
  assert.match(text, /✗ broken  ● bot/)
  assert.match(text, /40%.*50°C/)
})

test('old agent: says so, and its models are looked up directly', async () => {
  const old = fleetToDisplay({ name: 'old', up: true, state: 'up', lastSeen: 1, vramTotal: 16, vramUsed: 8, gpu: 'Card' })
  const down = fleetToDisplay({ name: 'down', up: false, state: 'down', lastSeen: null })
  const asked = []
  await fillLlms([old, down], async h => { asked.push(h); return [{ port: 11311, model: 'muse' }] })
  assert.deepEqual(asked, ['old'])
  assert.match(detailLines(old).join('\n'), /muse[\s\S]*needs a pull/)
})

test('long service lists wrap to the width', () => {
  const services = Array.from({ length: 12 }, (_, i) => ({ name: `service-${i}`, state: 'running' }))
  const lines = detailLines({ services }, { width: 40 })
  assert.ok(lines.length > 1)
  for (const l of lines) assert.ok(l.length <= 40, l)
})

test('a mac reporting as name.local fills its roster row instead of adding a second one', () => {
  const now = Date.now()
  const snapshot = { host: { hostname: 'mac.local' }, services: [] }
  const { boxes } = fleetFromReports(new Map([['mac.local', { snapshot, receivedAt: now }]]), [{ host: 'mac', label: 'mac' }], now)
  assert.deepEqual(boxes.map(b => [b.name, b.up]), [['mac', true]])
})
