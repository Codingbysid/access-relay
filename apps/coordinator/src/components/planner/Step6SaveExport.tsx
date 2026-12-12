import { useEffect, useState } from 'react';
import type { PlannerNeed, PlannerStop, SavedOuting, StopEmailDraft, StopVisit } from '../../types.js';
import { hoursForVisitDay } from '../../lib/opening-hours.js';
import { buildSavedOuting, loadSavedOutings, persistOuting, removeOuting } from '../../lib/saved-outings.js';
import type { StopResult } from './Step4ConsentResearch.js';

type Props = {
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  emailDrafts: StopEmailDraft[];
  onBack: () => void;
  onStartOver: () => void;
  onRestore?: (outing: SavedOuting) => void;
};

function claimLines(result: Extract<StopResult, { status: 'success' }>): string[] {
  return result.record.claims
    .filter((c) => c.state === 'known')
    .map((c) => {
      const quote = c.supportingQuote ? ` “${c.supportingQuote}”` : '';
      return `   - ${c.property}: ${String(c.value)} (${c.sourceType}) ${c.sourceUrl}${quote}`;
    });
}

function buildExportJson(input: {
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  emailDrafts: StopEmailDraft[];
  exportedAt: string;
}): unknown {
  return {
    schemaVersion: 'accessrelay-outing-export/1',
    exportedAt: input.exportedAt,
    warnings: [
      'Travel between venues is not checked.',
      'Accessibility information was retrieved from public venue websites and has not been independently verified.',
      'Email drafts were not sent automatically.',
      'Private access notes stay in this browser unless you opted in to include them in a staff email.',
    ],
    area: input.area,
    stops: input.stops.map((stop, idx) => {
      const result = input.researchResults[stop.id];
      const visit = input.stopVisits[idx];
      const hours = visit
        ? hoursForVisitDay(stop.openingHours, visit.date, visit.timeZone)
        : null;
      return {
        stopId: stop.id,
        label: stop.label,
        address: stop.address ?? null,
        placeId: stop.placeId ?? null,
        officialWebsiteUrl: stop.officialWebsiteUrl ?? null,
        openingHoursOnVisitDay: hours,
        visit: visit
          ? { date: visit.date, startTime: visit.startTime, endTime: visit.endTime, timeZone: visit.timeZone }
          : null,
        researchStatus: result?.status ?? 'idle',
        overallAssessment: result?.status === 'success' ? result.assessment.status : null,
        caveats: result?.status === 'success' ? result.assessment.caveats : [],
        contactEmail: result?.status === 'success' ? result.contactEmail : null,
        perNeed:
          result?.status === 'success'
            ? result.assessment.checks.map((check) => {
                const claim = result.record.claims[check.claimIndices[0] ?? -1];
                return {
                  requirementId: check.requirementId,
                  status: check.status,
                  reasonCode: check.reasonCode,
                  quote: claim?.supportingQuote ?? null,
                  sourceUrl: claim?.sourceUrl ?? null,
                  sourceType: claim?.sourceType ?? null,
                };
              })
            : [],
        claims:
          result?.status === 'success'
            ? result.record.claims.map((c) => ({
                property: c.property,
                value: c.value,
                sourceType: c.sourceType,
                sourceUrl: c.sourceUrl,
                supportingQuote: c.supportingQuote,
                retrievedAt: c.retrievedAt,
                observedOrPublishedAt: c.observedOrPublishedAt,
              }))
            : [],
      };
    }),
    needs: input.needs.map((n) => ({
      id: n.id,
      kind: n.kind,
      level: n.level,
      value: n.kind === 'min_clear_width_cm' ? n.value : undefined,
      feature: n.feature,
    })),
  };
}

function buildExportTxt(input: {
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  exportedAt: string;
}): string {
  const lines: string[] = [
    'AccessRelay Outing Report',
    `Exported: ${input.exportedAt}`,
    `Area: ${input.area}`,
    '',
    'WARNINGS:',
    '- Travel between venues is not checked.',
    '- Accessibility information has not been independently verified.',
    '',
    'STOPS:',
  ];

  input.stops.forEach((stop, idx) => {
    const result = input.researchResults[stop.id];
    const visit = input.stopVisits[idx];
    const hours = visit ? hoursForVisitDay(stop.openingHours, visit.date, visit.timeZone) : null;
    lines.push(`\n${idx + 1}. ${stop.label}`);
    if (stop.address) lines.push(`   Address: ${stop.address}`);
    if (visit) {
      lines.push(`   Visit: ${visit.date} ${visit.startTime}–${visit.endTime} ${visit.timeZone}`);
    }
    if (hours) lines.push(`   Hours: ${hours}`);
    if (result?.status === 'success') {
      lines.push(`   Assessment: ${result.assessment.status.toUpperCase()}`);
      if (result.contactEmail) lines.push(`   Contact: ${result.contactEmail}`);
      result.assessment.checks.forEach((check) => {
        const claim = result.record.claims[check.claimIndices[0] ?? -1];
        lines.push(`   Need ${check.requirementId}: ${check.status} (${check.reasonCode})`);
        if (claim?.supportingQuote) lines.push(`     Quote: ${claim.supportingQuote}`);
        if (claim?.sourceUrl) lines.push(`     Source: ${claim.sourceUrl}`);
      });
      const quotes = claimLines(result);
      if (quotes.length > 0) {
        lines.push('   Findings:');
        lines.push(...quotes);
      }
      if (result.assessment.caveats.length > 0) {
        lines.push('   Unresolved:');
        result.assessment.caveats.forEach((c) => lines.push(`   - ${c}`));
      }
    } else if (result?.status === 'error') {
      lines.push(`   Research failed: ${result.error}`);
    } else {
      lines.push('   Not researched');
    }
  });

  return lines.join('\n');
}

function downloadFile(filename: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function Step6SaveExport({
  area,
  stops,
  stopVisits,
  needs,
  researchResults,
  emailDrafts,
  onBack,
  onStartOver,
  onRestore,
}: Props) {
  const [savedOutings, setSavedOutings] = useState<SavedOuting[]>(() => loadSavedOutings());
  const [justSaved, setJustSaved] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'accessrelay-saved-outings') setSavedOutings(loadSavedOutings());
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  function saveCurrentOuting() {
    const outing = buildSavedOuting({
      area,
      stops,
      stopVisits,
      needs,
      researchResults,
      emailDrafts,
    });
    persistOuting(outing);
    setSavedOutings(loadSavedOutings());
    setJustSaved(true);
    setStatusMessage('Outing saved in this browser.');
    setTimeout(() => setJustSaved(false), 2500);
  }

  function handleDelete(id: string) {
    removeOuting(id);
    setSavedOutings(loadSavedOutings());
    setStatusMessage('Saved outing deleted.');
  }

  function exportJson() {
    const exportedAt = new Date().toISOString();
    const payload = buildExportJson({
      area,
      stops,
      stopVisits,
      needs,
      researchResults,
      emailDrafts,
      exportedAt,
    });
    downloadFile(
      `accessrelay-outing-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
  }

  function exportTxt() {
    const exportedAt = new Date().toISOString();
    const content = buildExportTxt({
      area,
      stops,
      stopVisits,
      needs,
      researchResults,
      exportedAt,
    });
    downloadFile(
      `accessrelay-outing-${new Date().toISOString().slice(0, 10)}.txt`,
      content,
      'text/plain',
    );
  }

  return (
    <div className="step-panel">
      <div className="step-panel__content">
        <p className="eyebrow">Step 6 of 6</p>
        <h1 className="step-panel__headline">Save &amp; export</h1>
        <p className="step-panel__lede">
          Save your outing locally or export it as JSON / plain text. Saved outings are kept in
          your browser&rsquo;s local storage and never uploaded.
        </p>
        <p className="sr-only" role="status" aria-live="polite">
          {statusMessage}
        </p>

        <div className="export-summary card">
          <div>
            <span className="eyebrow">Your outing</span>
            <span className="stop-name" style={{ display: 'block', marginTop: '0.2rem' }}>
              {area}
            </span>
            <span className="stop-sub">
              {stops.length} stop{stops.length !== 1 ? 's' : ''}
            </span>
          </div>

          <div className="export-stop-list">
            {stops.map((stop, idx) => {
              const result = researchResults[stop.id];
              const status = result?.status === 'success' ? result.assessment.status : null;
              return (
                <div key={stop.id} className="export-stop-row">
                  <span className="stop-sub">{idx + 1}. {stop.label}</span>
                  {status ? (
                    <span className={`badge badge--${status}`} style={{ fontSize: '0.72rem' }}>
                      <span>
                        {status === 'meets'
                          ? 'Meets requirements'
                          : status === 'conflicts'
                            ? 'Conflicts'
                            : 'Needs confirmation'}
                      </span>
                    </span>
                  ) : (
                    <span className="stop-sub">Not researched yet</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="export-actions">
          <button type="button" className="btn-primary" onClick={saveCurrentOuting}>
            {justSaved ? 'Saved ✓' : 'Save to browser storage'}
          </button>
          <button type="button" className="btn-secondary" onClick={exportJson}>
            Export JSON
          </button>
          <button type="button" className="btn-secondary" onClick={exportTxt}>
            Export TXT
          </button>
        </div>

        {savedOutings.length > 0 ? (
          <div className="saved-outings">
            <h2 className="saved-outings__heading">Saved outings ({savedOutings.length})</h2>
            <ul className="saved-outings-list" aria-label="Saved outings">
              {savedOutings.map((outing) => (
                <li key={outing.id} className="saved-outing-item">
                  <div className="saved-outing-info">
                    <span className="stop-name">{outing.area}</span>
                    <span className="stop-sub">
                      {outing.stops.length} stop{outing.stops.length !== 1 ? 's' : ''} ·{' '}
                      Saved {new Date(outing.savedAt).toLocaleString()}
                    </span>
                    <span className="stop-sub">
                      {outing.stops.map((s) => s.label).join(', ')}
                    </span>
                  </div>
                  {onRestore ? (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => onRestore(outing)}
                    >
                      Open / Restore
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => handleDelete(outing.id)}
                    aria-label={`Delete saved outing: ${outing.area}`}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="step-panel__actions">
          <button type="button" className="btn-secondary" onClick={onBack}>
            ← Back
          </button>
          <button type="button" className="btn-secondary" onClick={onStartOver}>
            Plan another outing
          </button>
        </div>
      </div>
    </div>
  );
}
