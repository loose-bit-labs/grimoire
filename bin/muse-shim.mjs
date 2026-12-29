#!/usr/bin/env node
// muse-shim.mjs — session-affinity shim for the dual Muse-Glimmer-1.5 instances.
//
//   node muse-shim.mjs            # SHIM_PORT (default 11311) -> SHIM_UPSTREAMS
//   SHIM_PORT=11313 node muse-shim.mjs
//
// Affinity: each conversation is keyed by a hash of its system prompt + first
// user message (the part of an agent prompt that does not grow between turns),
// so a conversation stays on one backend and keeps its prefix cache.
// Hotspots: new keys go to the least-loaded healthy backend; a sticky backend
// at the in-flight hard cap spills to the other one for that turn only.
// Health: backends are polled on /health; a connection error before the first
// response byte fails over to the other healthy backend.

import http from 'node:http';
import { createHash } from 'node:crypto';

const PORT = Number(process.env.SHIM_PORT || 11311);
const UPSTREAMS = (process.env.SHIM_UPSTREAMS || '127.0.0.1:11411,127.0.0.1:11511')
  .split(',').map((s) => {
    const [host, port] = s.trim().split(':');
    return { host, port: Number(port), healthy: true, inflight: 0, assigned: 0 };
  });
const PREFIX_CHARS = Number(process.env.SHIM_PREFIX_CHARS || 4096);
const HARD_CAP = Number(process.env.SHIM_HARD_CAP || 2); // == --parallel per instance: beyond this llama-server queues, so spill instead
const HEALTH_MS = Number(process.env.SHIM_HEALTH_MS || 5000);
const BODY_CAP = Number(process.env.SHIM_BODY_CAP || 8 * 1024 * 1024);
const STICKY_TTL_MS = Number(process.env.SHIM_STICKY_TTL_MS || 2 * 60 * 60 * 1000);
const STICKY_MAX = Number(process.env.SHIM_STICKY_MAX || 8192);

const log = (m) => console.log(`[shim] ${m}`);
const sticky = new Map(); // key -> { backend, seen }

function pickText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => {
      if (typeof p === 'string') return p;
      if (p?.type === 'text' && typeof p.text === 'string') return p.text;
      if (p?.type === 'image_url') return `IMG:${String(p.image_url?.url || '').slice(0, 200)}`;
      if (p?.type === 'input_text' && typeof p.text === 'string') return p.text;
      return '';
    }).join('\n');
  }
  return '';
}

// Key from the stable head of the prompt only: system + first user message.
// Hashing the whole prompt would change on every turn as history grows. Only the
// system part is cut short: every session of one agent shares the same long
// system prompt, so the user message is what tells conversations apart.
function affinityKey(body) {
  let j;
  try { j = JSON.parse(body); } catch { return null; }
  const messages = Array.isArray(j?.messages) ? j.messages : [];
  const system = pickText(j?.system) || pickText(messages.find((m) => m?.role === 'system')?.content);
  const user = pickText(messages.find((m) => m?.role === 'user')?.content) || pickText(j?.prompt);
  if (!system && !user) return null;
  return createHash('sha256').update(system.slice(0, PREFIX_CHARS)).update('\0').update(user).digest('hex').slice(0, 16);
}

// Least-loaded: in-flight first, then assignment count. The second term
// matters when requests are sequential and inflight is always 0 — without
// it every new conversation would pile onto the first upstream.
function leastLoaded() {
  let best = null;
  for (const b of UPSTREAMS) {
    if (!b.healthy) continue;
    if (!best || b.inflight < best.inflight
      || (b.inflight === best.inflight && b.assigned < best.assigned)) best = b;
  }
  return best;
}

function route(body) {
  const key = affinityKey(body);
  if (!key) return { backend: leastLoaded(), key: null, sticky: false };
  const hit = sticky.get(key);
  let pinned = false;
  if (hit && Date.now() - hit.seen < STICKY_TTL_MS) {
    hit.seen = Date.now();
    const b = UPSTREAMS[hit.backend];
    // Affinity wins unless the backend is down or hot; spill is per-turn only.
    if (b.healthy && b.inflight < HARD_CAP) return { backend: b, key, sticky: true };
    pinned = b.healthy; // still its home: go elsewhere this turn, come back next turn
    if (b.healthy) log(`spill key=${key} backend=${b.host}:${b.port} inflight=${b.inflight} >= cap ${HARD_CAP}`);
    else log(`failover key=${key} backend=${b.host}:${b.port} unhealthy`);
  }
  const backend = leastLoaded();
  if (backend && !pinned) {
    backend.assigned++;
    sticky.set(key, { backend: UPSTREAMS.indexOf(backend), seen: Date.now() });
    if (sticky.size > STICKY_MAX) sticky.delete(sticky.keys().next().value);
  }
  return { backend, key, sticky: false };
}

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection']);
function forwardHeaders(headers, backend) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(k.toLowerCase()) && k.toLowerCase() !== 'host') out[k] = v;
  }
  out.host = `${backend.host}:${backend.port}`;
  return out;
}

// Send to `first` (the routed backend); other healthy ones are failover only.
// With `more`, the rest of the body is still arriving and is streamed through,
// so it can only be sent once and there is no failover.
function proxy(req, res, first, bodyChunks, more) {
  const tried = new Set();
  const attempt = () => {
    const backend = first && !tried.has(first) ? first : UPSTREAMS.find((b) => b.healthy && !tried.has(b));
    if (!backend || (more && tried.size)) { sendError(res); return; }
    tried.add(backend);
    // In flight until the reply has finished, not just started: streams send
    // their headers at once and then hold a slot for the whole generation.
    backend.inflight++;
    let counted = true;
    const done = () => { if (counted) { counted = false; backend.inflight--; } };
    const upReq = http.request({
      host: backend.host, port: backend.port,
      method: req.method, path: req.url,
      headers: forwardHeaders(req.headers, backend),
      agent: false, // cpp-httplib idle-closes pooled sockets; do not pool
    }, (upRes) => {
      res.writeHead(upRes.statusCode, upRes.headers);
      upRes.on('error', () => res.destroy());
      upRes.on('close', done);
      upRes.pipe(res);
    });
    upReq.on('close', done);
    upReq.on('error', (e) => {
      done();
      if (res.destroyed) return; // client left; nobody to fail over for
      if (!res.headersSent) { log(`upstream ${backend.host}:${backend.port} error: ${e.message}; failing over`); attempt(); }
      else res.destroy();
    });
    res.on('close', () => { if (!res.writableFinished) upReq.destroy(); }); // client left: stop generating
    if (!bodyChunks) { req.pipe(upReq); return; }
    for (const c of bodyChunks) upReq.write(c);
    if (more) req.pipe(upReq);
    else upReq.end();
  };
  attempt();
}

function sendError(res) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(503, { 'content-type': 'application/json' });
  res.end('{"error":"no healthy upstream"}');
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/shim/status' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      port: PORT,
      upstreams: UPSTREAMS.map((b) => ({ host: b.host, port: b.port, healthy: b.healthy, inflight: b.inflight, assigned: b.assigned })),
      sticky: sticky.size,
    }, null, 2));
    return;
  }
  // Only JSON POSTs need a body peek for affinity; everything else streams through.
  const needsKey = ['POST', 'PUT'].includes(req.method)
    && (req.headers['content-type'] || '').includes('application/json');
  if (!needsKey) return proxy(req, res, leastLoaded(), null, true);

  const chunks = [];
  let size = 0;
  const send = (body, more) => {
    const { backend, key, sticky: wasSticky } = route(body);
    if (!backend) return sendError(res);
    log(`route ${req.method} ${req.url} -> ${backend.host}:${backend.port} key=${key || '-'} sticky=${wasSticky} inflight=${backend.inflight}`);
    proxy(req, res, backend, chunks, more);
  };
  const onEnd = () => send(Buffer.concat(chunks).toString(), false);
  const onData = (c) => {
    size += c.length;
    chunks.push(c);
    if (size <= BODY_CAP) return;
    // Too big to hold: stop collecting and stream the rest, without a key.
    req.pause();
    req.off('data', onData);
    req.off('end', onEnd);
    send('', true);
  };
  req.on('data', onData);
  req.on('end', onEnd);
  req.on('error', () => res.destroy());
});

function pollHealth() {
  for (const b of UPSTREAMS) {
    const r = http.get({ host: b.host, port: b.port, path: '/health', agent: false, timeout: 2000 }, (res) => {
      res.resume();
      if (res.statusCode < 300 && !b.healthy) log(`backend up ${b.host}:${b.port}`);
      b.healthy = res.statusCode < 300;
    });
    r.on('timeout', () => r.destroy());
    r.on('error', () => { if (b.healthy) log(`backend down ${b.host}:${b.port}`); b.healthy = false; });
  }
}
setInterval(pollHealth, HEALTH_MS);
pollHealth();

server.listen(PORT, '0.0.0.0', () => log(`listening on :${PORT} -> ${UPSTREAMS.map((b) => `${b.host}:${b.port}`).join(', ')}`));
process.on('SIGTERM', () => { log('draining'); server.close(() => process.exit(0)); });
