'use strict'

// Host→IP from rig reports. Why these matter:
//  - DNS for the whole LAN is derived from this; a docker/tailscale address leaking
//    in sends every box to an unreachable IP.
//  - Wired + wifi are both real — both must be published, and one going away must
//    drop out (a stale wifi IP is exactly the timeout the static /etc/hosts caused).
//  - The KB is the authority (sources-of-truth ruling); the hub must only touch it
//    on change, never create hosts, and never let a report speak for another box.

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const dns = require('../lib/rig-dns')
const rig = require('../bin/grim-rig.js')

const v4 = (address, cidr) => ({ address, family: 'IPv4', internal: false, cidr })

describe('lanAddresses()', () => {
  it('keeps wired and wifi LAN addresses, drops loopback/docker/tailscale/link-local/IPv6', () => {
    const addrs = dns.lanAddresses({
      lo:          [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
      eno1:        [v4('192.168.0.141', '192.168.0.141/24'), { address: 'fe80::1', family: 'IPv6', internal: false }],
      wlp2s0:      [v4('192.168.0.181', '192.168.0.181/24')],
      docker0:     [v4('172.17.0.1', '172.17.0.1/16')],
      'br-1a2b':   [v4('172.18.0.1', '172.18.0.1/16')],
      tailscale0:  [v4('100.108.11.13', '100.108.11.13/32')],
      enp5s0:      [v4('169.254.1.2', '169.254.1.2/16')],
    })
    assert.deepStrictEqual(addrs.map(a => [a.iface, a.ip, a.prefix]), [
      ['eno1', '192.168.0.141', 24],
      ['wlp2s0', '192.168.0.181', 24],
    ])
  })
})

describe('buildDnsHosts()', () => {
  it('publishes every LAN address of a multi-homed box and filters junk recorded in the KB', () => {
    const text = dns.buildDnsHosts([
      { name: 'plink', network: { addresses: [{ iface: 'en0', ip: '192.168.0.55' }, { iface: 'en7', ip: '192.168.0.44' }] } },
      { name: 'chonko', network: { addresses: [{ iface: 'eno4', ip: '192.168.0.242' }, { iface: 'idrac', ip: '169.254.1.2' }] } },
      { name: 'ghost', network: { addresses: [] } },
    ])
    const lines = text.split('\n').filter(l => l && !l.startsWith('#'))
    assert.deepStrictEqual(lines.map(l => l.split(/\s+/)), [
      ['192.168.0.242', 'chonko'],
      ['192.168.0.44', 'plink'],
      ['192.168.0.55', 'plink'],
    ])
    assert.match(text, /# ghost: no LAN address recorded/)
  })
})

describe('syncHostAddresses()', () => {
  let root
  const entityFile = () => path.join(root, 'entities', 'concepts', 'host-blip.json')
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-dns-'))
    fs.mkdirSync(path.join(root, 'entities', 'concepts'), { recursive: true })
    fs.writeFileSync(entityFile(), JSON.stringify({
      '@id': 'host_blip', name: 'blip', hardware: { cpu: 'x' },
      network: { addresses: [{ iface: 'eno1', ip: '192.168.0.141' }, { iface: 'docker0', ip: '172.17.0.1' }] },
    }))
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('rewrites the KB entity when the LAN address set changes, keeping other fields', () => {
    const r = dns.syncHostAddresses(root, 'blip', [{ iface: 'wlp2s0', ip: '192.168.0.181' }])
    assert.strictEqual(r, 'updated')
    const e = JSON.parse(fs.readFileSync(entityFile(), 'utf8'))
    assert.deepStrictEqual(e.network.addresses, [{ iface: 'wlp2s0', ip: '192.168.0.181' }])
    assert.deepStrictEqual(e.hardware, { cpu: 'x' }, 'unrelated fields untouched')
  })

  it('is a no-op when only filtered (docker) addresses differ — no KB churn every 15s', () => {
    const mtime = fs.statSync(entityFile()).mtimeMs
    assert.strictEqual(dns.syncHostAddresses(root, 'blip', [{ iface: 'eno1', ip: '192.168.0.141' }]), 'unchanged')
    assert.strictEqual(fs.statSync(entityFile()).mtimeMs, mtime)
  })

  it('never creates a host entity — onboarding owns that', () => {
    assert.strictEqual(dns.syncHostAddresses(root, 'stranger', [{ iface: 'eth0', ip: '192.168.0.9' }]), 'no-entity')
    assert.strictEqual(dns.findHostEntity(root, 'stranger'), null)
  })
})

describe('writeIfChanged()', () => {
  it('writes once, skips identical content, and leaves no temp file behind', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-dns-out-'))
    const file = path.join(dir, 'rig-hosts')
    try {
      assert.strictEqual(dns.writeIfChanged(file, 'a\n'), true)
      assert.strictEqual(dns.writeIfChanged(file, 'a\n'), false)
      assert.strictEqual(dns.writeIfChanged(file, 'b\n'), true)
      assert.deepStrictEqual(fs.readdirSync(dir), ['rig-hosts'])
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('hub host sync guards (serve with hostSync)', () => {
  let root, dnsFile, hub
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-dns-hub-'))
    fs.mkdirSync(path.join(root, 'entities', 'concepts'), { recursive: true })
    fs.writeFileSync(path.join(root, 'entities', 'concepts', 'host-farbox.json'), JSON.stringify({
      '@id': 'host_farbox', name: 'farbox', tags: ['hardware/inventory'], network: { addresses: [{ iface: 'eth0', ip: '192.168.0.50' }] },
    }))
    dnsFile = path.join(root, 'dns', 'rig-hosts')
    hub = rig.serve({ port: 0, interval: 60, listen: '127.0.0.1', boxes: [{ host: 'farbox', label: 'farbox', aliases: ['farbox'] }], hostSync: { root, dnsFile } })
    await new Promise(r => hub.server.once('listening', r))
  })
  afterEach(async () => { await hub.stop(); fs.rmSync(root, { recursive: true, force: true }) })

  const post = body => new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${hub.server.address().port}/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => { res.resume(); resolve(res.statusCode) })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
  const kbIps = () => JSON.parse(fs.readFileSync(path.join(root, 'entities', 'concepts', 'host-farbox.json'), 'utf8')).network.addresses.map(a => a.ip)

  it('publishes the KB at boot', () => {
    assert.match(fs.readFileSync(dnsFile, 'utf8'), /192\.168\.0\.50\s+farbox/)
  })

  it('ignores addresses a report claims when it arrives from a different IP (spoofing guard)', async () => {
    // The test POST comes from 127.0.0.1, which is not among the claimed addresses.
    assert.strictEqual(await post({ host: { hostname: 'farbox', addresses: [{ iface: 'eth0', ip: '192.168.0.66' }] } }), 204)
    assert.deepStrictEqual(kbIps(), ['192.168.0.50'], 'KB must not take a spoofed address')
    assert.match(fs.readFileSync(dnsFile, 'utf8'), /192\.168\.0\.50\s+farbox/)
  })
})
