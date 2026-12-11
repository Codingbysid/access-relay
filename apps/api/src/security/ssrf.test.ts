import { describe, expect, it, vi } from 'vitest';
import {
  assertPublicHttpUrl,
  discoverSameOriginAccessLinks,
  htmlToPlainText,
  isBlockedIpAddress,
  safeFetchText,
} from './ssrf.js';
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
