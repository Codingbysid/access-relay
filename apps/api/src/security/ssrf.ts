import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ApiError } from '../errors.js';

const MAX_REDIRECTS = 3;
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 1_000_000;
const ALLOWED_CONTENT_TYPES = ['text/html', 'text/plain', 'application/xhtml+xml'];

export type SafeFetchResult = {
  finalUrl: string;
  contentType: string;
  bodyText: string;
  status: number;
};

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error(`Invalid IPv4 address: ${ip}`);
  }
  return ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!;
}

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  const ranges: Array<[number, number]> = [
    [ipv4ToInt('0.0.0.0'), ipv4ToInt('0.255.255.255')],
    [ipv4ToInt('10.0.0.0'), ipv4ToInt('10.255.255.255')],
    [ipv4ToInt('100.64.0.0'), ipv4ToInt('100.127.255.255')], // CGNAT
    [ipv4ToInt('127.0.0.0'), ipv4ToInt('127.255.255.255')],
    [ipv4ToInt('169.254.0.0'), ipv4ToInt('169.254.255.255')], // link-local + metadata
    [ipv4ToInt('172.16.0.0'), ipv4ToInt('172.31.255.255')],
    [ipv4ToInt('192.168.0.0'), ipv4ToInt('192.168.255.255')],
    [ipv4ToInt('224.0.0.0'), ipv4ToInt('255.255.255.255')], // multicast/reserved
  ];
  return ranges.some(([from, to]) => n >= from && n <= to);
}

function isPrivateOrBlockedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
  if (normalized.startsWith('fe80')) return true; // link-local
  // IPv4-mapped IPv6
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return isPrivateOrBlockedIpv4(mapped[1]);
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateOrBlockedIpv4(ip);
  if (version === 6) return isPrivateOrBlockedIpv6(ip);
  return true;
}

export function assertPublicHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError('BAD_REQUEST', 'URL is not valid.', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ApiError('BAD_REQUEST', 'Only http: and https: URLs are allowed.', 400);
  }
  if (url.username || url.password) {
    throw new ApiError('BAD_REQUEST', 'URLs with embedded credentials are not allowed.', 400);
  }
  if (!url.hostname) {
    throw new ApiError('BAD_REQUEST', 'URL hostname is required.', 400);
  }
  // Literal IP host must also pass the blocklist.
  if (isIP(url.hostname) && isBlockedIpAddress(url.hostname)) {
    throw new ApiError('BAD_REQUEST', 'URL resolves to a blocked address.', 400, {
      code: 'SSRF_BLOCKED',
    });
  }
  return url;
}

export type HostnameResolver = (hostname: string) => Promise<string[]>;

const defaultHostnameResolver: HostnameResolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
};

export async function assertHostnameResolvesPublic(
  hostname: string,
  resolveHostname: HostnameResolver = defaultHostnameResolver,
): Promise<string[]> {
  // If hostname is already an IP literal, validate it directly.
  if (isIP(hostname)) {
    if (isBlockedIpAddress(hostname)) {
      throw new ApiError('BAD_REQUEST', 'URL resolves to a blocked address.', 400, {
        code: 'SSRF_BLOCKED',
      });
    }
    return [hostname];
  }

  let addresses: string[];
  try {
    addresses = await resolveHostname(hostname);
  } catch {
    throw new ApiError('BAD_REQUEST', `DNS lookup failed for host ${hostname}.`, 400, {
      code: 'SSRF_DNS_FAILED',
    });
  }
  if (addresses.length === 0) {
    throw new ApiError('BAD_REQUEST', `DNS lookup returned no addresses for ${hostname}.`, 400, {
      code: 'SSRF_DNS_FAILED',
    });
  }
  for (const address of addresses) {
    if (isBlockedIpAddress(address)) {
      throw new ApiError('BAD_REQUEST', 'URL resolves to a blocked address.', 400, {
        code: 'SSRF_BLOCKED',
        address,
      });
    }
  }
  return addresses;
}

function contentTypeAllowed(header: string | null): boolean {
  if (!header) return false;
  const base = header.split(';')[0]?.trim().toLowerCase() ?? '';
  return ALLOWED_CONTENT_TYPES.some((allowed) => base === allowed);
}

async function readBodyLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.byteLength;
      if (size > maxBytes) {
        throw new ApiError('BAD_REQUEST', `Response exceeded ${maxBytes} byte limit.`, 400, {
          code: 'RESPONSE_TOO_LARGE',
        });
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * Fetch a public URL with DNS pre-resolution SSRF checks, redirect re-validation,
 * timeout, size bound, and content-type allowlist.
 */
export async function safeFetchText(
  rawUrl: string,
  options?: {
    timeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
    fetchImpl?: typeof fetch;
    resolveHostname?: HostnameResolver;
  },
): Promise<SafeFetchResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options?.maxRedirects ?? MAX_REDIRECTS;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const resolveHostname = options?.resolveHostname ?? defaultHostnameResolver;

  let current = assertPublicHttpUrl(rawUrl);
  await assertHostnameResolvesPublic(current.hostname, resolveHostname);

  for (let redirectCount = 0; ; redirectCount += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/html, text/plain;q=0.9, */*;q=0.1',
          'User-Agent': 'AccessRelayVenueResearch/1.0 (+https://accessrelay.dev)',
        },
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        'DEPENDENCY_UNAVAILABLE',
        `Failed to fetch ${current.href}: ${error instanceof Error ? error.message : String(error)}`,
        502,
      );
    } finally {
      clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (redirectCount >= maxRedirects) {
        throw new ApiError('BAD_REQUEST', 'Too many redirects while fetching URL.', 400, {
          code: 'SSRF_TOO_MANY_REDIRECTS',
        });
      }
      const location = response.headers.get('location');
      if (!location) {
        throw new ApiError('BAD_REQUEST', 'Redirect missing Location header.', 400);
      }
      const next = assertPublicHttpUrl(new URL(location, current).href);
      await assertHostnameResolvesPublic(next.hostname, resolveHostname);
      current = next;
      continue;
    }

    if (!response.ok) {
      throw new ApiError(
        'DEPENDENCY_UNAVAILABLE',
        `Upstream returned HTTP ${response.status} for ${current.href}.`,
        502,
      );
    }

    const contentType = response.headers.get('content-type');
    if (!contentTypeAllowed(contentType)) {
      throw new ApiError(
        'BAD_REQUEST',
        `Content-Type not allowed (${contentType ?? 'missing'}).`,
        400,
        { code: 'CONTENT_TYPE_REJECTED' },
      );
    }

    const bodyText = await readBodyLimited(response, maxBytes);
    return {
      finalUrl: current.href,
      contentType: contentType ?? 'text/plain',
      bodyText,
      status: response.status,
    };
  }
}

/** Strip tags to plain text for grounded extraction (lossy, intentional). */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;|&#8217;|&lsquo;|&#8216;/gi, "'")
    .replace(/&rdquo;|&#8221;|&ldquo;|&#8220;/gi, '"')
    .replace(/&ndash;|&#8211;|&mdash;|&#8212;/gi, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function accessLinkScore(href: string, raw: string): number {
  const s = `${href} ${raw}`.toLowerCase();
  if (/accessib/.test(s)) return 100;
  if (/wheelchair|disability/.test(s)) return 80;
  if (/visit|plan[-_\s]?your[-_\s]?visit/.test(s)) return 60;
  if (/faq/.test(s)) return 40;
  if (/contact/.test(s)) return 30;
  if (/facilit|visitor/.test(s)) return 20;
  return 10;
}

export function discoverSameOriginAccessLinks(
  html: string,
  baseUrl: string,
  limit = 5,
): string[] {
  const base = assertPublicHttpUrl(baseUrl);
  const hrefRe = /href\s*=\s*["']([^"']+)["']/gi;
  const keywords = /accessib|visit|plan[-_\s]?your[-_\s]?visit|facilit|faq|contact|visitor|disability|wheelchair/i;
  const scored: Array<{ href: string; score: number }> = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('tel:')) continue;
    let absolute: URL;
    try {
      absolute = new URL(raw, base);
    } catch {
      continue;
    }
    if (absolute.origin !== base.origin) continue;
    if (!keywords.test(absolute.pathname) && !keywords.test(raw)) continue;
    const href = absolute.href;
    if (seen.has(href)) continue;
    seen.add(href);
    scored.push({ href, score: accessLinkScore(href, raw) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((item) => item.href);
}
