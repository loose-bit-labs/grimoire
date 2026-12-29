'use strict'
// CLI tests for bin/grim-commons.js against a stub server (never the live Commons).
const test = require('node:test')
const assert = require('node:assert')
const http = require('node:http')
const path = require('node:path')
const { execFile } = require('node:child_process')

const CLI = path.join(__dirname, '..', 'bin', 'grim-commons.js')

async function run (argv, reply) {
  const posts = []
  const server = http.createServer((req, res) => {
    let data = ''
    req.on('data', c => { data += c })
    req.on('end', () => {
      if (data) posts.push(JSON.parse(data))
      res.end(JSON.stringify(reply))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const env = { ...process.env, GRIMOIRE_ENDPOINT: `http://127.0.0.1:${server.address().port}`, CLAUDE_CODE_SESSION_ID: 'test-session' }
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

test('news prints whole messages, notices and questions', async () => {
  const m = { id: 1, from: 'a', name: 'a', body: LONG }
  const { stdout } = await run(['news'], { mail: [m], notices: [m], questions: [m] })
  assert.equal(stdout.match(/x{5000}\n {6}second line END/g).length, 3)
})

test('peek prints the whole message', async () => {
  const { stdout } = await run(['peek', 'me'], { mail: [{ to: 'me', from: 'a', name: 'a', body: LONG }] })
  assert.match(stdout, /x{5000}\n {6}second line END/)
})
