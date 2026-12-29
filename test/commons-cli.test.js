'use strict'
// CLI tests for bin/grim-commons.js against a stub server (never the live Commons).
const test = require('node:test')
const assert = require('node:assert')
const http = require('node:http')
const path = require('node:path')
const { execFile } = require('node:child_process')

const CLI = path.join(__dirname, '..', 'bin', 'grim-commons.js')

const NO_AGENT = { CLAUDE_CODE_SESSION_ID: '', QWEN_CODE_SESSION_ID: '', GRIMOIRE_SESSION_ID: '', CLAUDE_SID: '', CLAUDE_CODE_USER: '', GRIMOIRE_NAME: '' }

async function run (argv, reply, extraEnv = { CLAUDE_CODE_SESSION_ID: 'test-session' }, status = 200) {
  const posts = []
  const server = http.createServer((req, res) => {
    let data = ''
    req.on('data', c => { data += c })
    req.on('end', () => {
      if (data) posts.push(JSON.parse(data))
      res.statusCode = status
      res.end(JSON.stringify(reply))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const env = { ...process.env, ...NO_AGENT, GRIMOIRE_ENDPOINT: `http://127.0.0.1:${server.address().port}`, ...extraEnv }
  const out = await new Promise(resolve => {
    execFile(process.execPath, [CLI, ...argv], { env }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }))
  })
  server.close()
  return { ...out, posts }
}

const SENT = { message: { id: 1, room: 'tavern' } }

for (const argv of [
  ['say', 'hello there', '--to', 'bob@box:1'],
  ['say', 'hello there', '--to=bob@box:1'],
  ['say', '--to', 'bob@box:1', 'hello there'],
]) {
  test(`addresses the message: ${argv.join(' ')}`, async () => {
    const { posts } = await run(argv, SENT)
    assert.equal(posts[0].to, 'bob@box:1')
    assert.equal(posts[0].body, 'hello there')
  })
}

test('say takes --room and --to-crew with a space', async () => {
  const { posts } = await run(['say', 'hi', '--room', 'cellar', '--to-crew', 'reds'], SENT)
  assert.equal(posts[0].room, 'cellar')
  assert.equal(posts[0].crew, 'reds')
  assert.equal(posts[0].to, null)
  assert.equal(posts[0].body, 'hi')
})

for (const argv of [['say', 'secret', '--to'], ['say', 'secret', '--to='], ['say', 'secret', '--to', '--room=x']]) {
  test(`refuses to broadcast when --to has no value: ${argv.join(' ')}`, async () => {
    const { code, posts, stderr } = await run(argv, SENT)
    assert.equal(code, 1)
    assert.equal(posts.length, 0)
    assert.match(stderr, /--to needs a value/)
  })
}

const LONG = 'x'.repeat(5000) + '\nsecond line END'

test('news prints whole messages, notices, chat and questions', async () => {
  const m = { id: 1, from: 'a', name: 'a', body: LONG }
  const { stdout } = await run(['news'], { mail: [m], notices: [m], chat: [m], questions: [m], skipped: 7 })
  assert.equal(stdout.match(/x{5000}\n {6}second line END/g).length, 4)
  assert.match(stdout, /7 older/)
})

test('peek prints the whole message', async () => {
  const { stdout } = await run(['peek', 'me'], { mail: [{ to: 'me', from: 'a', name: 'a', body: LONG }] })
  assert.match(stdout, /x{5000}\n {6}second line END/)
})

test('Qwen Code sessions use their own id', async () => {
  const { posts } = await run(['hail', '--once'], { ok: true }, { QWEN_CODE_SESSION_ID: '2e333155-aaaa' })
  assert.equal(posts[0].session_id, '2e333155-aaaa')
  assert.match(posts[0].identity.name, /:2e3331$/)
})

test('without any agent id, two calls are the same session', async () => {
  const a = await run(['news'], {}, {})
  const b = await run(['news'], {}, {})
  assert.ok(a.posts[0].session_id)
  assert.equal(a.posts[0].session_id, b.posts[0].session_id)
  assert.equal(a.posts[0].identity.name, a.posts[0].session_id)
})

test('say tells the sender when nobody is there', async () => {
  const held = await run(['say', 'hi', '--to', 'ghost'], { message: { id: 9, room: 'tavern', delivered: 0, parked: true } })
  assert.match(held.stdout, /#9 .*held for them/)
  const ok = await run(['say', 'hi', '--to', 'bob'], { message: { id: 9, room: 'tavern', delivered: 1, parked: false } })
  assert.match(ok.stdout, /delivered to 1/)
})

test('a server error is reported, not a stack trace', async () => {
  const { code, stderr } = await run(['answer', '99', 'x'], { error: 'no such question' }, undefined, 404)
  assert.equal(code, 1)
  assert.equal(stderr.trim(), 'no such question')
})

test('a refused claim still names the holder', async () => {
  const { code, stdout } = await run(['claim', '--path', '/x'], { ok: false, holder: { name: 'bob' } }, undefined, 409)
  assert.equal(code, 1)
  assert.match(stdout, /HELD by bob/)
})

test('the box is its hostname even when GRIMOIRE_HOST names the server', async () => {
  const { posts } = await run(['hail', '--once'], { ok: true }, { GRIMOIRE_HOST: 'http://localhost:3663' })
  assert.equal(posts[0].host, require('node:os').hostname())
})
