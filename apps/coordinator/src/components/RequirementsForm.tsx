import { CAFE_BRANCH_OPTIONS, MUSEUM_ORIGIN, CAFES_ORIGIN, type CafeBranchId } from '../lib/config.js';
import { COMMON_TIME_ZONES } from '../lib/profile.js';
import type { RequirementDraft } from '../types.js';

type VisitFields = {
  date: string;
  startTime: string;
  endTime: string;
  timeZone: string;
};

type Props = {
  drafts: RequirementDraft[];
  visit: VisitFields;
  visitError?: string | null;
  draftError?: string | null;
  selectedCafeId: CafeBranchId;
  busy?: boolean;
  onCafeChange: (next: CafeBranchId) => void;
  onDraftsChange: (next: RequirementDraft[]) => void;
  onVisitChange: (next: VisitFields) => void;
};

export function RequirementsForm({
  drafts,
  visit,
  visitError,
  draftError,
  selectedCafeId,
  busy = false,
  onCafeChange,
  onDraftsChange,
  onVisitChange,
}: Props) {
  const stepDraft = drafts.find((item) => item.id === 'req-step');
  const widthDraft = drafts.find((item) => item.id === 'req-width');
  const toiletDraft = drafts.find((item) => item.id === 'req-toilet');
  const grabDraft = drafts.find((item) => item.id === 'req-grab');
  const unassessedDraft = drafts.find((item) => item.id === 'req-unassessed');

  const timeZoneOptions = COMMON_TIME_ZONES.includes(visit.timeZone)
    ? COMMON_TIME_ZONES
    : [...COMMON_TIME_ZONES, visit.timeZone];

  function update(id: string, patch: Partial<RequirementDraft>) {
    onDraftsChange(drafts.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  return (
    <section className="card" aria-labelledby="requirements-heading">
      <div className="sidebar-header">
        <div>
          <p className="eyebrow">Your plan</p>
          <h2 id="requirements-heading" className="sidebar-title">
            Requirements
          </h2>
        </div>
        <span className="local-pill">Local only</span>
      </div>
      <p className="sidebar-lede">
        Set what you need. These details never leave your browser.
      </p>

      <fieldset className="form-section" aria-describedby={visitError ? 'visit-error' : undefined}>
        <legend className="form-section__title">
          <span>Visit window</span>
          <span>01</span>
        </legend>

        <div className="field">
          <label htmlFor="visit-date">Date</label>
          <input
            id="visit-date"
            type="date"
            value={visit.date}
            aria-invalid={Boolean(visitError)}
            onChange={(event) => onVisitChange({ ...visit, date: event.target.value })}
          />
        </div>

        <div className="time-grid">
          <div className="field">
            <label htmlFor="visit-start">Start time</label>
            <input
              id="visit-start"
              type="time"
              value={visit.startTime}
              aria-invalid={Boolean(visitError)}
              onChange={(event) => onVisitChange({ ...visit, startTime: event.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="visit-end">End time</label>
            <input
              id="visit-end"
              type="time"
              value={visit.endTime}
              aria-invalid={Boolean(visitError)}
              onChange={(event) => onVisitChange({ ...visit, endTime: event.target.value })}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="visit-tz">Time zone</label>
          <select
            id="visit-tz"
            value={visit.timeZone}
            aria-invalid={Boolean(visitError)}
            onChange={(event) => onVisitChange({ ...visit, timeZone: event.target.value })}
          >
            {timeZoneOptions.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </div>

        {visitError ? (
          <p id="visit-error" className="inline-error" role="alert">
            {visitError}
          </p>
        ) : null}
      </fieldset>

      <fieldset className="form-section">
        <legend className="form-section__title">
          <span>Required needs</span>
          <span>02</span>
        </legend>

        {stepDraft ? (
          <div className="switch-row">
            <label className="switch-label" htmlFor="req-step-toggle">
              Step-free access
            </label>
            <input
              id="req-step-toggle"
              type="checkbox"
              role="switch"
              className="toggle-switch"
              checked={stepDraft.enabled}
              onChange={(event) => update(stepDraft.id, { enabled: event.target.checked })}
            />
          </div>
        ) : null}

        {widthDraft ? (
          <div className="field">
            <div className="switch-row">
              <label className="switch-label" htmlFor="req-width-cm">
                Minimum clear doorway width
              </label>
              <input
                type="checkbox"
                role="switch"
                aria-label="Enable minimum clear doorway width requirement"
                className="toggle-switch"
                checked={widthDraft.enabled}
                onChange={(event) => update(widthDraft.id, { enabled: event.target.checked })}
              />
            </div>
            <div className="input-with-unit">
              <input
                id="req-width-cm"
                type="number"
                min={60}
                max={200}
                aria-label="Minimum clear doorway width (cm)"
                aria-invalid={Boolean(draftError)}
                aria-describedby={draftError ? 'draft-width-error' : undefined}
                value={widthDraft.value ?? ''}
                disabled={!widthDraft.enabled}
                onChange={(event) => {
                  const raw = event.target.value;
                  update(widthDraft.id, { value: raw === '' ? undefined : Number(raw) });
                }}
              />
              <span className="input-unit" aria-hidden="true">
                cm
              </span>
            </div>
            {draftError ? (
              <p id="draft-width-error" className="inline-error" role="alert">
                {draftError}
              </p>
            ) : null}
          </div>
        ) : null}

        {toiletDraft ? (
          <div className="switch-row">
            <label className="switch-label" htmlFor="req-toilet-toggle">
              Accessible toilet
            </label>
            <input
              id="req-toilet-toggle"
              type="checkbox"
              role="switch"
              className="toggle-switch"
              checked={toiletDraft.enabled}
              onChange={(event) => update(toiletDraft.id, { enabled: event.target.checked })}
            />
          </div>
        ) : null}
      </fieldset>

      <fieldset className="form-section">
        <legend className="form-section__title">
          <span>Optional / unassessed</span>
          <span>03</span>
        </legend>

        {grabDraft ? (
          <div className="switch-row">
            <label className="switch-label" htmlFor="req-grab-toggle">
              Grab rails
              <span className="switch-sub">Optional preference</span>
            </label>
            <input
              id="req-grab-toggle"
              type="checkbox"
              role="switch"
              className="toggle-switch"
              checked={grabDraft.enabled}
              onChange={(event) => update(grabDraft.id, { enabled: event.target.checked })}
            />
          </div>
        ) : null}

        {unassessedDraft ? (
          <div className="field">
            <div className="switch-row">
              <label className="switch-label" htmlFor="req-unassessed-text">
                Additional needs
              </label>
              <input
                type="checkbox"
                role="switch"
                aria-label="Include additional unassessed need"
                className="toggle-switch"
                checked={unassessedDraft.enabled}
                onChange={(event) => update(unassessedDraft.id, { enabled: event.target.checked })}
              />
            </div>
            <textarea
              id="req-unassessed-text"
              placeholder="Add a note for your own checklist…"
              value={unassessedDraft.text ?? ''}
              onChange={(event) => {
                const text = event.target.value;
                update(unassessedDraft.id, {
                  text,
                  enabled: text.trim().length > 0 ? true : unassessedDraft.enabled,
                });
              }}
            />
            <p className="field-hint">
              Unassessed — kept local for your own checklist and flagged as needs confirmation.
            </p>
          </div>
        ) : null}
      </fieldset>

      <fieldset className="form-section">
        <legend className="form-section__title">
          <span>Your two stops</span>
          <span>04</span>
        </legend>

        <div className="field">
          <span className="field-label">1 · Museum</span>
          <div className="stop-readonly">
            Museum (museum-demo · {MUSEUM_ORIGIN})
          </div>
        </div>

        <div className="field">
          <label htmlFor="cafe-branch-select">2 · Café branch</label>
          <select
            id="cafe-branch-select"
            value={selectedCafeId}
            disabled={busy}
            onChange={(event) => onCafeChange(event.target.value as CafeBranchId)}
          >
            {CAFE_BRANCH_OPTIONS.map((branch) => (
              <option key={branch.venueId} value={branch.venueId}>
                {branch.label} ({branch.venueId} · {CAFES_ORIGIN})
              </option>
            ))}
          </select>
        </div>
      </fieldset>
    </section>
  );
}
