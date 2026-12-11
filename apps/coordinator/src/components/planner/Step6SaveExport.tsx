import { useEffect, useState } from 'react';
import type { PlannerNeed, PlannerStop, SavedOuting, StopEmailDraft, StopVisit } from '../../types.js';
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
};

const STORAGE_KEY = 'accessrelay-saved-outings';

function loadSavedOutings(): SavedOuting[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as SavedOuting[];
  } catch {
    return [];
  }
}

function persistOuting(outing: SavedOuting): void {
  const existing = loadSavedOutings();
  const updated = [outing, ...existing].slice(0, 20);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
}

function removeOuting(id: string): void {
  const existing = loadSavedOutings();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(existing.filter((o) => o.id !== id)));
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
  const warnings = [
    'Travel between venues is not checked.',
    'Accessibility information was retrieved from public venue websites and has not been independently verified.',
    'Email drafts were not sent automatically.',
  ];

  const stops = input.stops.map((stop, idx) => {
    const result = input.researchResults[stop.id];
    const visit = input.stopVisits[idx];
    return {
      stopId: stop.id,
      label: stop.label,
      address: stop.address ?? null,
      placeId: stop.placeId ?? null,
      officialWebsiteUrl: stop.officialWebsiteUrl ?? null,
      visit: visit
        ? { date: visit.date, startTime: visit.startTime, endTime: visit.endTime, timeZone: visit.timeZone }
        : null,
      researchStatus: result?.status ?? 'idle',
      overallAssessment: result?.status === 'success' ? result.assessment.status : null,
      caveats: result?.status === 'success' ? result.assessment.caveats : [],
      claimsCount: result?.status === 'success' ? result.record.claims.length : 0,
    };
  });

  // Redact free-text needs
  const safeNeeds = input.needs.map((n) => ({
    id: n.id,
    kind: n.kind,
    level: n.level,
    value: n.kind === 'min_clear_width_cm' ? n.value : undefined,
    feature: n.feature,
    // text redacted — stays in browser only
  }));

  return {
    schemaVersion: 'accessrelay-outing-export/1',
    exportedAt: input.exportedAt,
    warnings,
    area: input.area,
    stops,
    needs: safeNeeds,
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
    lines.push(`\n${idx + 1}. ${stop.label}`);
    if (stop.address) lines.push(`   Address: ${stop.address}`);
    if (visit) {
      lines.push(`   Visit: ${visit.date} ${visit.startTime}–${visit.endTime} ${visit.timeZone}`);
    }
    if (result?.status === 'success') {
      lines.push(`   Assessment: ${result.assessment.status.toUpperCase()}`);
      if (result.assessment.caveats.length > 0) {
        lines.push('   Caveats:');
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
}: Props) {
  const [savedOutings, setSavedOutings] = useState<SavedOuting[]>(() => loadSavedOutings());
  const [justSaved, setJustSaved] = useState(false);

  // Keep local list in sync when storage changes in another tab
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setSavedOutings(loadSavedOutings());
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  function saveCurrentOuting() {
    const outing: SavedOuting = {
      id: `outing-${Date.now().toString(36)}`,
      savedAt: new Date().toISOString(),
      area,
      stops,
      stopVisits,
      needs,
    };
    persistOuting(outing);
    setSavedOutings(loadSavedOutings());
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2500);
  }

  function handleDelete(id: string) {
    removeOuting(id);
    setSavedOutings(loadSavedOutings());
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

        {/* Summary */}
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
                    <span
                      className={`badge badge--${status}`}
                      style={{ fontSize: '0.72rem' }}
                    >
                      <span aria-hidden="true" className="badge__icon">
                        {status === 'meets' ? '✓' : status === 'conflicts' ? '✕' : '!'}
                      </span>
                      <span>
                        {status === 'meets'
                          ? 'Meets requirements'
                          : status === 'conflicts'
                            ? 'Conflicts'
                            : 'Needs confirmation'}
                      </span>
                    </span>
                  ) : (
                    <span className="stop-sub">Not researched</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Save + export actions */}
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

        {/* Saved outings list */}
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
