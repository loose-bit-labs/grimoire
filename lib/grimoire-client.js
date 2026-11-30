#!/usr/bin/env node
'use strict'

/**
 * grimoire-client — talk to the grimoire server (not filesystem).
 *
 * Resolves the server URL from lbl-config (or GRIMOIRE_ENDPOINT env).
 * No filesystem access, no hardcoded paths — works from any host.
 */

const http = require('node:http')
const https = require('node:https')

/**
 * Resolve the grimoire server URL.
 * Priority: GRIMOIRE_ENDPOINT env → lbl-config → fallback
 */
function resolveEndpoint () {
  if (process.env.GRIMOIRE_ENDPOINT) {
    return process.env.GRIMOIRE_ENDPOINT
  }
  try {
    const lblConfig = require(require('os').homedir() + '/.config/lbl-config.json')
    const endpoint = lblConfig.endpoints?.grimoire
    if (endpoint) return endpoint
  } catch (e) { /* fallback */ }
  // Default: aid:3663 (the standard deployment)
  return 'http://aid:3663'
}

const BASE = resolveEndpoint()

/**
 * Make an HTTP(S) GET request. Returns parsed JSON.
 */
function get (path, params = {}) {
  const urlObj = new URL(path, BASE)
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) urlObj.searchParams.set(k, String(v))
  })

  return new Promise((resolve, reject) => {
    const mod = urlObj.protocol === 'https:' ? https : http
    const req = mod.get(urlObj.toString(), (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        try {
          resolve(JSON.parse(data))
        } catch (e) {
          reject(new Error(`Invalid JSON from grimoire server: ${data.slice(0, 200)}`))
        }
      })
    })
    req.on('error', reject)
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Request timeout')) })
  })
}

/**
 * Make an HTTP(S) POST request with JSON body. Returns parsed JSON.
 */
function post (path, body = {}) {
  const urlObj = new URL(path, BASE)
  const payload = JSON.stringify(body)

  return new Promise((resolve, reject) => {
    const mod = urlObj.protocol === 'https:' ? https : http
    const options = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      },
      timeout: 15000
    }
    const req = mod.request(urlObj.toString(), options, (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        try {
          resolve(JSON.parse(data))
        } catch (e) {
          reject(new Error(`Invalid JSON from grimoire server: ${data.slice(0, 200)}`))
        }
      })
    })
    req.on('error', reject)
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Request timeout')) })
    req.write(payload)
    req.end()
  })
}

/**
 * Search the KB via oracle API.
 * @param {string} query - search query
 * @param {object} opts - { limit, depth, tag, type, noSemantic }
 * @returns {object} { results: [...], query, ... }
 */
function oracle (query, opts = {}) {
  return get('/api/oracle', {
    q: query,
    limit: opts.limit || 20,
    depth: opts.depth || 0,
    tag: opts.tag || undefined,
    type: opts.type || undefined,
    'no-semantic': opts.noSemantic ? '1' : undefined
  })
}

/**
 * Recall entities by name or query.
 * @param {object} opts - { by: 'name'|'query', value: string, type: string }
 * @returns {object} { entities: [...] }
 */
function recall (opts = {}) {
  return post('/api/tome/recall', opts)
}

/**
 * Search all tags with counts.
 * @returns {object} { tags: { tag: count } }
 */
async function listTags () {
  return get('/api/oracle', { q: '', limit: 0 })
    .then(r => r.tags || {})
    .catch(() => ({}))
}

/**
 * Get all entity types.
 * @returns {string[]} [types]
 */
async function listTypes () {
  return get('/api/oracle', { q: '', limit: 1 })
    .then(r => r.types || [])
    .catch(() => [])
}

module.exports = { oracle, recall, listTags, listTypes, resolveEndpoint, BASE }
