'use strict'
const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { spawn } = require('node:child_process')

const cards = []
let shim, base

/** A fake llama-server: streams a first chunk at once, finishes `slow` ms later. */
async function card(name) {
  const c = { name, hits: 0, live: 0, peak: 0, bytes: 0, slow: 0, aborted: 0 }
  c.server = http.createServer((req, res) => {
    if (req.url === '/health') return res.end('{}')
    let bytes = 0
    req.on('data', d => { bytes += d.length })
    req.on('end', () => {
      c.hits++; c.bytes = bytes; c.live++; c.peak = Math.max(c.peak, c.live)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: x\n\n')
      const t = setTimeout(() => res.end('data: [DONE]\n\n'), c.slow)
      res.on('close', () => { c.live--; if (!res.writableFinished) { c.aborted++; clearTimeout(t) } })
    })
  })
  await new Promise(r => c.server.listen(0, '127.0.0.1', r))
  c.port = c.server.address().port
  return c
}

async function freePort() {
  const s = net.createServer()
  await new Promise(r => s.listen(0, '127.0.0.1', r))
  const { port } = s.address()
  await new Promise(r => s.close(r))
  return port
}

async function post(body, opts = {}) {
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000), ...opts,
  })
  await res.text()
  return res.status
}
const chat = (user, system = 's') => ({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
const hits = () => cards.map(c => c.hits)

before(async () => {
  cards.push(await card('A'), await card('B'))
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  shim = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'muse-shim.mjs')], {
    env: { ...process.env, SHIM_PORT: port, SHIM_UPSTREAMS: cards.map(c => `127.0.0.1:${c.port}`).join(','), SHIM_BODY_CAP: '200000', SHIM_HEALTH_MS: '60000' },
    stdio: 'ignore',
  })
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${base}/shim/status`).then(r => r.ok, () => false)) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error('shim did not start')
})
after(() => { shim.kill('SIGKILL'); for (const c of cards) { c.server.closeAllConnections(); c.server.close() } })
beforeEach(() => { for (const c of cards) Object.assign(c, { hits: 0, peak: 0, slow: 0, aborted: 0 }) })

test('new conversations really are spread over both cards', async () => {
  for (let i = 0; i < 6; i++) await post(chat(`spread ${i}`))
  assert.deepEqual(hits(), [3, 3])
})

test('conversations sharing one long system prompt are still told apart', async () => {
  for (let i = 0; i < 6; i++) await post(chat(`agent ${i}`, 'S'.repeat(9000)))
  assert.deepEqual(hits(), [3, 3])
})

test('a conversation stays on its card as it grows, OpenAI and Anthropic style', async () => {
  for (const extra of [{}, { system: 'top-level' }]) {
    for (const c of cards) c.hits = 0
    const messages = [{ role: 'user', content: `sticky ${JSON.stringify(extra)}` }]
    for (let turn = 0; turn < 4; turn++) {
      await post({ ...extra, messages })
      messages.push({ role: 'assistant', content: 'ok' }, { role: 'user', content: `turn ${turn}` })
    }
    assert.deepEqual(hits().sort(), [0, 4])
  }
})

test('streaming replies count as busy until they finish, so a burst is shared', async () => {
  for (const c of cards) c.slow = 300
  await Promise.all([1, 2, 3, 4].map(i => post(chat(`burst ${i}`))))
  assert.deepEqual(cards.map(c => c.peak), [2, 2])
})

test('a full card spills one turn, then the conversation goes home', async () => {
  await post(chat('homebody'))
  const home = cards.find(c => c.hits === 1), other = cards.find(c => c !== home)
  home.slow = 300
  const pair = [post(chat('homebody')), post(chat('homebody'))]
  await new Promise(r => setTimeout(r, 100))
  await post(chat('homebody'))
  assert.equal(other.hits, 1, 'third concurrent turn spills')
  await Promise.all(pair)
  await post(chat('homebody'))
  assert.equal(other.hits, 1, 'next turn is back home')
})

test('a body over the cap arrives whole', async () => {
  const body = chat('y'.repeat(900000))
  assert.equal(await post(body), 200)
  assert.equal(Math.max(...cards.map(c => c.bytes)), JSON.stringify(body).length)
})

test('client hanging up stops the generation and frees the slot', async () => {
  for (const c of cards) c.slow = 5000
  await assert.rejects(post(chat('quitter'), { signal: AbortSignal.timeout(200) }))
  await new Promise(r => setTimeout(r, 200))
  assert.equal(cards[0].aborted + cards[1].aborted, 1)
  const status = await (await fetch(`${base}/shim/status`)).json()
  assert.deepEqual(status.upstreams.map(u => u.inflight), [0, 0])
})

test('a dead card fails over to the other one', async () => {
  cards[0].server.closeAllConnections()
  await new Promise(r => cards[0].server.close(r))
  for (let i = 0; i < 4; i++) assert.equal(await post(chat(`failover ${i}`)), 200)
  assert.equal(cards[1].hits, 4)
})
