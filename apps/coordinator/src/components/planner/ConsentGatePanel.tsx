import type { PlannerStop } from '../../types.js';

type Props = {
  stopsWithWebsite: PlannerStop[];
  stopsWithoutWebsite: PlannerStop[];
  consentDenied: boolean;
  onDeny: () => void;
  onApprove: () => void;
};

export function ConsentGatePanel({
  stopsWithWebsite,
  stopsWithoutWebsite,
  consentDenied,
  onDeny,
  onApprove,
}: Props) {
  return (
    <div className="consent-panel" aria-labelledby="consent-panel-heading">
      <h2 id="consent-panel-heading" className="consent-panel__heading">
        Websites to contact
      </h2>
      {stopsWithWebsite.length > 0 ? (
        <ul className="consent-url-list">
          {stopsWithWebsite.map((stop) => (
            <li key={stop.id} className="consent-url-item">
              <strong>{stop.label}</strong>
              <br />
              <code>{stop.officialWebsiteUrl}</code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="sidebar-lede">
          None of your stops have an official website URL. You can still continue and add
          notes manually.
        </p>
      )}

      {stopsWithoutWebsite.length > 0 ? (
        <p className="sidebar-lede" style={{ marginTop: '0.75rem' }}>
          <strong>{stopsWithoutWebsite.map((s) => s.label).join(', ')}</strong> will be
          skipped (no website URL). You can go back to Step 2 to add one.
        </p>
      ) : null}

      <div className="consent-payload-preview">
        <p className="eyebrow" style={{ marginBottom: '0.35rem' }}>
          What is sent
        </p>
        <ul className="consent-payload-list">
          <li>Official venue website URL</li>
          <li>Google Place ID (if available)</li>
          <li>Venue name</li>
          <li>Visit date (not personal)</li>
        </ul>
        <p className="consent-payload-not-sent">
          <strong>Not sent:</strong> doorway widths, toilet requirements, medical information,
          or any personal data.
        </p>
      </div>

      {stopsWithWebsite.length > 0 ? (
        <div className="step-panel__actions">
          <button type="button" className="btn-secondary" onClick={onDeny}>
            Do not contact these sites
          </button>
          <button type="button" className="btn-primary" onClick={onApprove}>
            Approve &amp; start research
          </button>
        </div>
      ) : null}
      {consentDenied ? (
        <p className="sidebar-lede" role="status">
          No research requests were sent. You can still go back and edit stops.
        </p>
      ) : null}
    </div>
  );
}
