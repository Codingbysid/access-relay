import React from 'react';
import type { WebFallbackFinding } from '@accessrelay/contracts';
import type { WebFallbackDecision } from '../../lib/web-fallback-decisions.js';

interface WebFallbackFindingCardProps {
  needLabel: string;
  finding: WebFallbackFinding;
  decision: WebFallbackDecision;
  onDecisionChange: (next: WebFallbackDecision) => void;
}

export const WebFallbackFindingCard: React.FC<WebFallbackFindingCardProps> = ({
  needLabel,
  finding,
  decision,
  onDecisionChange,
}) => {
  const isAccepted = decision === 'accept_skip_email';

  return (
    <div
      className="finding-card finding-card--web-fallback"
      data-testid={`web-fallback-card-${finding.needKey}`}
    >
      <div className="finding-card__header">
        <strong>{needLabel}</strong>
        <span className="status-badge status-badge--needs-confirmation">
          {isAccepted ? 'Accepted by you' : 'Needs confirmation'}
        </span>
      </div>

      <p className="finding-card__summary">{finding.summary}</p>

      <div className="finding-card__meta">
        <span className="source-pill source-pill--third-party">
          WEB SEARCH · THIRD-PARTY
        </span>
        <span
          className="source-age-pill"
          data-testid={`web-fallback-age-${finding.needKey}`}
        >
          {finding.source.ageLabel}
        </span>
        <a
          href={finding.source.url}
          target="_blank"
          rel="noopener noreferrer"
          className="source-link"
        >
          {finding.source.domain} ↗
        </a>
      </div>

      <div
        className="web-fallback-actions"
        role="group"
        aria-label={`Decision for ${needLabel} web search result`}
      >
        <button
          type="button"
          className={`btn-chip ${!isAccepted ? 'btn-chip--active' : ''}`}
          aria-pressed={!isAccepted}
          onClick={() => onDecisionChange('ask_venue')}
          data-testid={`web-fallback-ask-${finding.needKey}`}
        >
          Still ask venue
        </button>
        <button
          type="button"
          className={`btn-chip ${isAccepted ? 'btn-chip--active' : ''}`}
          aria-pressed={isAccepted}
          onClick={() => onDecisionChange('accept_skip_email')}
          data-testid={`web-fallback-accept-${finding.needKey}`}
        >
          Accept &amp; skip email
        </button>
      </div>

      {isAccepted && (
        <p className="finding-card__accepted-note">
          Accepted by you — omitted from the Step 5 venue email draft.
        </p>
      )}
    </div>
  );
};

interface SearchEntryPointChipProps {
  html: string | null | undefined;
}

export const SearchEntryPointChip: React.FC<SearchEntryPointChipProps> = ({ html }) => {
  if (!html) return null;
  return (
    <div className="search-entry-point-wrap" data-testid="google-search-suggestions">
      <iframe
        title="Google Search Suggestions"
        srcDoc={html}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        className="search-entry-point-frame"
        style={{ width: '100%', height: '56px', border: 0 }}
      />
    </div>
  );
};
