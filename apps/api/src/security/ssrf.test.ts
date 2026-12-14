import { describe, expect, it, vi } from 'vitest';
import {
  assertPublicHttpUrl,
  discoverSameOriginAccessLinks,
  htmlToBlockText,
  htmlToPlainText,
  isBlockedIpAddress,
  orderValidatedIpsIpv4First,
  pinnedFetch,
  safeFetchText,
} from './ssrf.js';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ApiError } from '../errors.js';

describe('isBlockedIpAddress', () => {
  it('blocks loopback, RFC1918, link-local, CGNAT, and metadata', () => {
    expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('10.0.0.5')).toBe(true);
    expect(isBlockedIpAddress('192.168.1.10')).toBe(true);
    expect(isBlockedIpAddress('172.16.0.1')).toBe(true);
    expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('100.64.0.1')).toBe(true);
    expect(isBlockedIpAddress('::1')).toBe(true);
    expect(isBlockedIpAddress('fe80::1')).toBe(true);
    expect(isBlockedIpAddress('fd12::1')).toBe(true);
  });

  it('allows typical public IPv4', () => {
    expect(isBlockedIpAddress('8.8.8.8')).toBe(false);
    expect(isBlockedIpAddress('1.1.1.1')).toBe(false);
  });
});

describe('assertPublicHttpUrl', () => {
  it('accepts http/https without credentials', () => {
    expect(assertPublicHttpUrl('https://museum.example/access').href).toContain('museum.example');
  });

  it('rejects non-http schemes and credentialed URLs', () => {
    expect(() => assertPublicHttpUrl('file:///etc/passwd')).toThrow(ApiError);
    expect(() => assertPublicHttpUrl('https://user:pass@museum.example/')).toThrow(ApiError);
  });

  it('rejects literal blocked IPs', () => {
    expect(() => assertPublicHttpUrl('http://127.0.0.1/')).toThrow(/blocked/i);
    expect(() => assertPublicHttpUrl('http://169.254.169.254/latest')).toThrow(/blocked/i);
  });
});

describe('safeFetchText', () => {
  const resolvePublic = async () => ['203.0.113.10'];

  it('re-validates redirect targets and blocks private redirect hops', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://museum.example/start') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://127.0.0.1/secret' },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    await expect(
      safeFetchText('https://museum.example/start', {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        resolveHostname: resolvePublic,
      }),
    ).rejects.toThrow(/blocked/i);
  });

  it('rejects disallowed content types', async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    await expect(
      safeFetchText('https://museum.example/page', {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        resolveHostname: resolvePublic,
      }),
    ).rejects.toThrow(/Content-Type/i);
  });

  it('enforces max response size', async () => {
    const body = 'x'.repeat(200);
    const fetchImpl = vi.fn(async () => {
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      });
    });
    await expect(
      safeFetchText('https://museum.example/page', {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        resolveHostname: resolvePublic,
        maxBytes: 50,
      }),
    ).rejects.toThrow(/byte limit/i);
  });
});

describe('html helpers', () => {
  it('strips scripts and tags', () => {
    const text = htmlToPlainText(
      '<html><script>alert(1)</script><p>Wheelchair access via ramp</p></html>',
    );
    expect(text).toContain('Wheelchair access via ramp');
    expect(text).not.toContain('alert');
  });

  it('keeps one line per block so navigation never fuses with a sentence', () => {
    const text = htmlToBlockText(
      '<nav><a>Home</a><a>Visit</a></nav><p>All floors are accessible via lift.</p><ul><li>Free wheelchair loan</li></ul>',
    );
    expect(text.split('\n')).toEqual([
      'Home Visit',
      'All floors are accessible via lift.',
      'Free wheelchair loan',
    ]);
  });

  it('discovers same-origin accessibility/contact links only', () => {
    const html = `
      <a href="/visit/accessibility">Access</a>
      <a href="https://evil.example/accessibility">Evil</a>
      <a href="/contact">Contact</a>
      <a href="/menu">Menu</a>
    `;
    const links = discoverSameOriginAccessLinks(html, 'https://museum.example/');
    expect(links).toEqual(
      expect.arrayContaining([
        'https://museum.example/visit/accessibility',
        'https://museum.example/contact',
      ]),
    );
    expect(links.every((l) => l.startsWith('https://museum.example/'))).toBe(true);
    expect(links.some((l) => l.includes('evil.example'))).toBe(false);
  });
});

describe('safeFetchText body-read deadline', () => {
  it('keeps the deadline armed until the body is fully read (slow-body attack)', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('<html>partial'));
          // Never closes on its own; only the deadline can end this read.
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/html' } });
    });

    const started = Date.now();
    await expect(
      safeFetchText('https://slow.example/', {
        timeoutMs: 80,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        resolveHostname: async () => ['203.0.113.10'],
      }),
    ).rejects.toMatchObject({ details: { code: 'SSRF_BODY_TIMEOUT' } });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('honours an outer abort signal while reading the body', async () => {
    const outer = new AbortController();
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/html' } });
    });
    const pending = safeFetchText('https://slow.example/', {
      timeoutMs: 10_000,
      signal: outer.signal,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      resolveHostname: async () => ['203.0.113.10'],
    });
    setTimeout(() => outer.abort(new Error('cancelled')), 30);
    await expect(pending).rejects.toBeInstanceOf(ApiError);
  });
});

describe('pinnedFetch (DNS rebinding defence)', () => {
  it('connects to the validated address and never re-resolves the hostname', async () => {
    const seenHosts: Array<string | undefined> = [];
    const server = http.createServer((req, res) => {
      seenHosts.push(req.headers.host);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<p>pinned ok</p>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      // "rebind.invalid" cannot be resolved by DNS; only the pinned IP can make this connect.
      const response = await pinnedFetch(['127.0.0.1'])(`http://rebind.invalid:${port}/page`, {
        method: 'GET',
        redirect: 'manual',
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('<p>pinned ok</p>');
      expect(seenHosts[0]).toBe(`rebind.invalid:${port}`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('orders validated IPv4 addresses ahead of IPv6 for Cloud Run egress', async () => {
    expect(
      orderValidatedIpsIpv4First(['2620:127:f00f:e::', '23.227.38.74', '2001:db8::1', '198.51.100.1']),
    ).toEqual(['23.227.38.74', '198.51.100.1', '2620:127:f00f:e::', '2001:db8::1']);

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ipv4-first-ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      // Nothing listens on ::1; IPv4-first ordering ensures 127.0.0.1 is tried first.
      const response = await pinnedFetch(['::1', '127.0.0.1'])(`http://rebind.invalid:${port}/`, {
        method: 'GET',
        redirect: 'manual',
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('ipv4-first-ok');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
