import { useEffect, useState } from 'react';
import type { CheckStatus } from '@accessrelay/contracts';
import { labelForStoredPath } from '../../lib/agent-trace.js';
import type { ResearchPath } from '../../lib/planner-runtime.js';
import { StatusBadge } from '../StatusBadge.js';

export function ResearchTimer({ startedAt }: { startedAt: string }) {
  const [seconds, setSeconds] = useState(() =>
    Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)),
  );
  useEffect(() => {
    const id = window.setInterval(() => {
      setSeconds(Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);
  const stage =
    seconds < 4 ? 'Fetching official website…' : 'Checking published access facts…';
  return (
    <div className="research-loading" role="status" aria-live="polite">
      <span className="status-dot status-dot--busy" aria-hidden="true" />
      <span>
        {stage} ({seconds}s)
      </span>
    </div>
  );
}

/** `AI grounded` is only shown when verified Gemini claims exist; everything else is labelled honestly. */
export function extractionBadgeLabel(mode: string): string {
  switch (mode) {
    case 'gemini_grounded':
      return 'AI grounded';
    case 'mixed':
      return 'AI grounded + keyword fallback';
    case 'heuristic_fallback':
      return 'Keyword fallback';
    case 'ai_disabled':
      return 'Keyword matching (AI off)';
    case 'none':
      return 'No claims extracted';
    default:
      return 'Keyword fallback';
  }
}

export function ResearchErrorBanner({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="research-error">
      <span className="badge badge--conflicts">
        <span aria-hidden="true" className="badge__icon">✕</span>
        <span>Research failed</span>
      </span>
      <p className="inline-error" style={{ margin: '0.5rem 0' }}>
        {error}
      </p>
      <button type="button" className="btn-secondary btn-sm" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

export function ResearchStatusRow({
  status,
  researchPath,
  extractionMode,
}: {
  status: CheckStatus;
  researchPath: ResearchPath;
  extractionMode: string;
}) {
  return (
    <div className="research-status-row">
      <StatusBadge status={status} />
      <span className="source-type-badge">{labelForStoredPath(researchPath)}</span>
      <span className="source-type-badge">{extractionBadgeLabel(extractionMode)}</span>
    </div>
  );
}
