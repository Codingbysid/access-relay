import {
  computeSourceAgeLabel,
  type WebFallbackFinding,
  type WebFallbackResult,
} from '@accessrelay/contracts';

interface GroundingChunk {
  web?: {
    uri?: string;
    title?: string;
    domain?: string;
  };
}

interface GeminiGroundingMetadata {
  groundingChunks?: GroundingChunk[];
  searchEntryPoint?: {
    renderedContent?: string;
  };
}

interface GeminiCandidate {
  content?: {
    parts?: Array<{ text?: string }>;
  };
  groundingMetadata?: GeminiGroundingMetadata;
}

interface RawModelFinding {
  needKey?: string;
  summary?: string;
  sourceIndex?: number;
  publishedDate?: string | null;
}

export interface RunWebFallbackInput {
  venueName: string;
  cityOrAddress?: string;
  missingNeeds: string[]; // Generic need keys only — never personal user data
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const MAX_SEARCH_ENTRY_POINT_BYTES = 32_768;

function extractDomain(url: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'web source';
  }
}

function parseJsonBlock(text: string): RawModelFinding[] {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? text).trim();
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? (parsed as RawModelFinding[]) : [];
  } catch {
    return [];
  }
}

export async function runTier2WebSearchFallback(
  input: RunWebFallbackInput,
): Promise<WebFallbackResult | null> {
  const {
    venueName,
    cityOrAddress,
    missingNeeds,
    apiKey,
    model = process.env.GEMINI_MODEL || 'gemini-3.8-flash',
    timeoutMs = 12_000,
    fetchImpl = fetch,
  } = input;

  if (!apiKey || !venueName.trim() || missingNeeds.length === 0) {
    return null;
  }

  const locationPart = cityOrAddress?.trim() ? ` in ${cityOrAddress.trim()}` : '';
  const needsList = missingNeeds.join(', ');

  const prompt = [
    `Search the web for public wheelchair accessibility information about "${venueName.trim()}"${locationPart}.`,
    `Focus ONLY on these specific items: ${needsList}.`,
    'Return ONLY a JSON array of objects for items where you find a real, factual web mention.',
    'Each object must have:',
    `- "needKey": one of [${missingNeeds.map((n) => `"${n}"`).join(', ')}]`,
    '- "summary": 1-2 concise factual sentences quoting or summarizing what the web source says',
    '- "sourceIndex": 0-based index of the most relevant web source used (or 0 if unsure)',
    '- "publishedDate": explicit publication/update date in "YYYY-MM-DD" or "YYYY-MM" format ONLY if clearly stated on the page, otherwise null.',
    'Do not invent facts or dates. If nothing factual is found for an item, omit it.',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ googleSearch: {} }],
        generationConfig: {
          temperature: 1.0,
        },
      }),
    });

    if (!res.ok) return null;

    const data = (await res.json()) as { candidates?: GeminiCandidate[] };
    const candidate = data.candidates?.[0];
    if (!candidate) return null;

    const chunks = (candidate.groundingMetadata?.groundingChunks ?? []).filter(
      (c): c is { web: { uri: string; title?: string; domain?: string } } =>
        Boolean(c?.web?.uri && /^https?:\/\//i.test(c.web.uri)),
    );

    // Strict anti-hallucination guard: if Google Search returned zero grounded web chunks, drop all claims.
    if (chunks.length === 0) return null;

    const rawText = (candidate.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('\n');

    const rawFindings = parseJsonBlock(rawText);
    const allowedNeeds = new Set(missingNeeds);
    const seenNeeds = new Set<string>();
    const findings: WebFallbackFinding[] = [];

    for (const item of rawFindings) {
      if (
        !item?.needKey ||
        !allowedNeeds.has(item.needKey) ||
        seenNeeds.has(item.needKey) ||
        !item.summary?.trim()
      ) {
        continue;
      }

      const idx =
        typeof item.sourceIndex === 'number' &&
        item.sourceIndex >= 0 &&
        item.sourceIndex < chunks.length
          ? item.sourceIndex
          : 0;

      const webChunk = chunks[idx]!.web;
      const publishedDate =
        typeof item.publishedDate === 'string' && item.publishedDate.trim()
          ? item.publishedDate.trim()
          : null;

      seenNeeds.add(item.needKey);
      findings.push({
        needKey: item.needKey,
        sourceTier: 'third_party_web',
        status: 'needs_confirmation',
        summary: item.summary.trim(),
        source: {
          title: webChunk.title?.trim() || extractDomain(webChunk.uri, webChunk.domain),
          url: webChunk.uri,
          domain: extractDomain(webChunk.uri, webChunk.domain),
          publishedDate,
          ageLabel: computeSourceAgeLabel(publishedDate),
        },
      });
    }

    if (findings.length === 0) return null;

    const rawChip = candidate.groundingMetadata?.searchEntryPoint?.renderedContent;
    const searchEntryPointHtml =
      typeof rawChip === 'string' &&
      rawChip.length > 0 &&
      rawChip.length <= MAX_SEARCH_ENTRY_POINT_BYTES
        ? rawChip
        : null;

    return {
      findings,
      searchEntryPointHtml,
      queriedAt: new Date().toISOString(),
    };
  } catch {
    // Graceful fallback: never break Tier-1 results if Tier-2 times out or fails
    return null;
  } finally {
    clearTimeout(timer);
  }
}
