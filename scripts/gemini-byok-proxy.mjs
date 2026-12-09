#!/usr/bin/env node
/**
 * Local-only CORS proxy for browser BYOK → Gemini OpenAI-compatible API.
 * Forwards Authorization from the browser; does not embed or log the key.
 * Bind: 127.0.0.1 only.
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const envText = readFileSync(path.join(root, '.env'), 'utf8');
  for (const line of envText.split(/\n/)) {
    if (!line || line.trim().startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    const k = line.slice(0, i);
    const v = line.slice(i + 1);
    if (!(k in process.env)) process.env[k] = v;
  }
} catch {
  // optional
}

const HOST = '127.0.0.1';
const PORT = Number(process.env.BYOK_PROXY_PORT || 8790);
const UPSTREAM = (
  process.env.LLM_ROUTER_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/'
).replace(/\/$/, '');

function sendCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, OpenAI-Beta, x-goog-api-key',
  );
  res.setHeader('Access-Control-Expose-Headers', 'x-request-id');
}

const server = http.createServer(async (req, res) => {
  sendCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  // Loopback-only helper for local automated BYOK fill. Never expose off-box.
  if (url.pathname === '/__local_byok_key' && req.method === 'GET') {
    const ra = req.socket.remoteAddress;
    if (ra !== '127.0.0.1' && ra !== '::1' && ra !== '::ffff:127.0.0.1') {
      res.writeHead(403).end('forbidden');
      return;
    }
    const key = process.env.LLM_ROUTER_API_KEY || '';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ router: 'http://127.0.0.1:8790/v1', model: 'gemini-2.5-flash', key }));
    return;
  }

  // Accept /v1/chat/completions or /chat/completions
  let upstreamPath = url.pathname;
  if (upstreamPath.startsWith('/v1/')) upstreamPath = upstreamPath.slice(3);
  if (!upstreamPath.startsWith('/')) upstreamPath = `/${upstreamPath}`;

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);

  const headers = {
    'Content-Type': req.headers['content-type'] || 'application/json',
  };
  if (req.headers.authorization) headers.Authorization = req.headers.authorization;

  try {
    const upstream = await fetch(`${UPSTREAM}${upstreamPath}${url.search}`, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    });
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  } catch (error) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: String(error.message || error) } }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Gemini BYOK CORS proxy on http://${HOST}:${PORT}`);
  console.log(`Upstream: ${UPSTREAM}`);
  console.log('Set planner BYOK Provider URL to http://127.0.0.1:8790/v1');
});
