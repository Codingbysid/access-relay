import { useEffect, useRef, useState } from 'react';
import type { StaffReplyLog } from '@accessrelay/contracts';
import type { PlannerNeed, PlannerStop, SavedOuting, StopEmailDraft, StopVisit } from '../../types.js';
import {
  buildExportJson,
  buildExportTxt,
  PERSONAL_EXPORT_WARNING,
  type ExportInput,
} from '../../lib/outing-export.js';
import type { StopAssessmentView } from '../../lib/stop-assessment.js';
import { buildSavedOuting, loadSavedOutings, persistOuting, removeOuting } from '../../lib/saved-outings.js';
import { repliesForStop } from '../../lib/staff-replies.js';
import type { StopResult } from './Step4ConsentResearch.js';
import { StaffReplyControl } from './StaffReplyControl.js';

type Props = {
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, StopResult>;
  assessments: Record<string, StopAssessmentView>;
  emailDrafts: StopEmailDraft[];
  /** Staff replies logged locally by the visitor (never uploaded). */
  staffReplies?: StaffReplyLog[];
  onStaffReplyAdd?: (reply: StaffReplyLog) => void;
  onStaffReplyRemove?: (replyId: string) => void;
  onBack: () => void;
  onStartOver: () => void;
  onRestore?: (outing: SavedOuting) => void;
};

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
  assessments,
  emailDrafts,
  staffReplies = [],
  onStaffReplyAdd,
  onStaffReplyRemove,
  onBack,
  onStartOver,
  onRestore,
}: Props) {
  const [savedOutings, setSavedOutings] = useState<SavedOuting[]>(() => loadSavedOutings());
  const [justSaved, setJustSaved] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [redact, setRedact] = useState(false);
  const [confirmJson, setConfirmJson] = useState(false);
  const warningRef = useRef<HTMLDivElement | null>(null);
  const jsonButtonRef = useRef<HTMLButtonElement | null>(null);
  const warnedBefore = useRef(false);

  useEffect(() => {
    if (confirmJson) {
      warnedBefore.current = true;
      warningRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    } else if (warnedBefore.current) {
      jsonButtonRef.current?.focus();
    }
  }, [confirmJson]);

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
      staffReplies,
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

  function exportInput(): ExportInput {
    return {
      area,
      stops,
      stopVisits,
      needs,
      researchResults,
      assessments,
      staffReplies,
      exportedAt: new Date().toISOString(),
      redact,
    };
  }

  function fileStem(): string {
    return `accessrelay-outing${redact ? '-redacted' : ''}-${new Date().toISOString().slice(0, 10)}`;
  }

  function downloadJson() {
    downloadFile(`${fileStem()}.json`, JSON.stringify(buildExportJson(exportInput()), null, 2), 'application/json');
    setConfirmJson(false);
    setStatusMessage(redact ? 'Redacted JSON exported.' : 'JSON exported.');
  }

  function exportJson() {
    // Personal requirements are in the file: ask first. Redacted exports go straight through.
    if (redact) {
      downloadJson();
    } else {
      setConfirmJson(true);
    }
  }

  function exportTxt() {
    downloadFile(`${fileStem()}.txt`, buildExportTxt(exportInput()), 'text/plain');
    setStatusMessage(redact ? 'Redacted text report exported.' : 'Text report exported.');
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
              const status = result?.status === 'success' ? (assessments[stop.id]?.assessment.status ?? null) : null;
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
                  {status && onStaffReplyAdd && onStaffReplyRemove ? (
                    <div className="export-stop-row__reply">
                      <StaffReplyControl
                        stopId={stop.id}
                        stopLabel={stop.label}
                        replies={repliesForStop(staffReplies, stop.id)}
                        onAdd={onStaffReplyAdd}
                        onRemove={onStaffReplyRemove}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <label className="consent-checkbox">
          <input
            type="checkbox"
            checked={redact}
            onChange={(e) => {
              setRedact(e.target.checked);
              setConfirmJson(false);
            }}
          />
          <span>Export redacted (no personal needs)</span>
        </label>

        <div className="export-actions">
          <button type="button" className="btn-primary" onClick={saveCurrentOuting}>
            {justSaved ? 'Saved ✓' : 'Save to browser storage'}
          </button>
          <button type="button" ref={jsonButtonRef} className="btn-secondary" onClick={exportJson}>
            Export JSON
          </button>
          <button type="button" className="btn-secondary" onClick={exportTxt}>
            Export TXT
          </button>
        </div>

        {confirmJson ? (
          <div ref={warningRef} className="export-warning" role="alertdialog" aria-labelledby="export-warning-title" aria-describedby="export-warning-body">
            <p id="export-warning-title"><strong>This JSON includes your personal requirements</strong></p>
            <p id="export-warning-body">{PERSONAL_EXPORT_WARNING}</p>
            <div className="export-warning__actions">
              <button type="button" className="btn-primary btn-sm" onClick={downloadJson}>
                Download with my needs
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setRedact(true);
                  setConfirmJson(false);
                }}
              >
                Switch to redacted export
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmJson(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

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
