import { useMemo } from 'react';
import { isValidCalendarDate, isValidTimeZone } from '../../lib/zoned-time.js';
import { COMMON_TIME_ZONES, canonicalTimeZone, todayLocalDate } from '../../lib/profile.js';
import type { AccessNeedLevel, PlannerNeed, PlannerStop, StopVisit } from '../../types.js';

type Props = {
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  onStopVisitsChange: (visits: StopVisit[]) => void;
  onNeedsChange: (needs: PlannerNeed[]) => void;
  onNext: () => void;
  onBack: () => void;
};

const NEED_LABELS: Record<PlannerNeed['kind'], { label: string; hint?: string }> = {
  step_free: { label: 'Step-free access', hint: 'No steps or stairs on the route' },
  min_clear_width_cm: { label: 'Clear doorway width', hint: 'Minimum doorway/corridor width' },
  toilet: { label: 'Accessible toilet' },
  lift: {
    label: 'Lift access',
    hint: 'Checked against official venue pages and listings when published',
  },
  parking: {
    label: 'Accessible parking',
    hint: 'Checked against official venue pages and listings when published',
  },
  ramp: {
    label: 'Ramp access',
    hint: 'Checked against official venue pages and listings when published',
  },
  unassessed: { label: 'Other / free text', hint: 'Noted but not automatically assessed' },
};

const LEVEL_OPTIONS: Array<{ value: AccessNeedLevel; label: string }> = [
  { value: 'required', label: 'Required' },
  { value: 'preference', label: 'Preference' },
  { value: 'unknown', label: "I don't know" },
];

function validateStopVisit(visit: StopVisit): string | null {
  if (!isValidCalendarDate(visit.date)) return 'Enter a valid date (YYYY-MM-DD).';
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(visit.startTime)) return 'Enter a valid start time.';
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(visit.endTime)) return 'Enter a valid end time.';
  if (visit.endTime <= visit.startTime) return 'End time must be after start time.';
  if (!isValidTimeZone(visit.timeZone)) return 'Select a valid time zone.';
  return null;
}

export function Step3DatesNeeds({
  stops,
  stopVisits,
  needs,
  onStopVisitsChange,
  onNeedsChange,
  onNext,
  onBack,
}: Props) {
  const visitErrors = useMemo(
    () => stopVisits.map((v) => validateStopVisit(v)),
    [stopVisits],
  );

  const anyVisitError = visitErrors.some(Boolean);

  const widthNeed = needs.find((n) => n.kind === 'min_clear_width_cm');
  const unassessedNeed = needs.find((n) => n.kind === 'unassessed');

  function updateNeed(id: string, patch: Partial<PlannerNeed>) {
    onNeedsChange(needs.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  }

  function updateVisit(stopId: string, patch: Partial<StopVisit>) {
    onStopVisitsChange(
      stopVisits.map((v) => (v.stopId === stopId ? { ...v, ...patch } : v)),
    );
  }

  const timeZoneOptions = (zone: string) => {
    const canonical = canonicalTimeZone(zone);
    return COMMON_TIME_ZONES.includes(canonical)
      ? COMMON_TIME_ZONES
      : [...COMMON_TIME_ZONES, canonical];
  };

  const canContinue = !anyVisitError;

  return (
    <div className="step-panel">
      <div className="step-panel__content">
        <p className="eyebrow">Step 3 of 6</p>
        <h1 className="step-panel__headline">Dates &amp; access needs</h1>
        <p className="step-panel__lede">
          Set your arrival and departure for each stop, then tell us what access you need.
          Everything stays in your browser.
        </p>

        {/* Per-stop visit windows */}
        {stops.map((stop, idx) => {
          const visit = stopVisits[idx];
          const visitError = visitErrors[idx];
          if (!visit) return null;
          const tzOpts = timeZoneOptions(visit.timeZone);

          return (
            <fieldset
              key={stop.id}
              className="form-section stop-visit-fieldset"
              aria-describedby={visitError ? `visit-error-${stop.id}` : undefined}
            >
              <legend className="form-section__title">
                <span>
                  Stop {idx + 1}: {stop.label}
                </span>
              </legend>

              <div className="field">
                <label htmlFor={`date-${stop.id}`}>Date</label>
                <input
                  id={`date-${stop.id}`}
                  type="date"
                  value={visit.date}
                  min={todayLocalDate()}
                  onChange={(e) => updateVisit(stop.id, { date: e.target.value })}
                  aria-invalid={Boolean(visitError)}
                  aria-describedby={visitError ? `visit-error-${stop.id}` : undefined}
                />
              </div>

              <div className="time-grid">
                <div className="field">
                  <label htmlFor={`start-${stop.id}`}>Arrival time</label>
                  <input
                    id={`start-${stop.id}`}
                    type="time"
                    value={visit.startTime}
                    onChange={(e) => updateVisit(stop.id, { startTime: e.target.value })}
                    aria-invalid={Boolean(visitError)}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`end-${stop.id}`}>Departure time</label>
                  <input
                    id={`end-${stop.id}`}
                    type="time"
                    value={visit.endTime}
                    onChange={(e) => updateVisit(stop.id, { endTime: e.target.value })}
                    aria-invalid={Boolean(visitError)}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor={`tz-${stop.id}`}>
                  Time zone <span className="field-hint-inline">(IANA)</span>
                </label>
                <select
                  id={`tz-${stop.id}`}
                  value={visit.timeZone}
                  onChange={(e) => updateVisit(stop.id, { timeZone: e.target.value })}
                >
                  {tzOpts.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              {visitError ? (
                <p id={`visit-error-${stop.id}`} className="inline-error" role="alert">
                  {visitError}
                </p>
              ) : null}
            </fieldset>
          );
        })}

        {/* Global access needs */}
        <fieldset className="form-section">
          <legend className="form-section__title">
            <span>Access needs</span>
            <span className="form-section__hint">applied to all stops</span>
          </legend>
          <p className="sidebar-lede">
            Select Required, Preference, or &ldquo;I don&rsquo;t know&rdquo; for each. These
            never leave your browser.
          </p>

          {needs
            .filter((n) => n.kind !== 'unassessed')
            .map((need) => {
              const meta = NEED_LABELS[need.kind];
              return (
                <div key={need.id} className="need-row">
                  <div className="need-row__label">
                    <span className="need-row__name">
                      {need.kind === 'toilet' && need.feature === 'grab_rails'
                        ? 'Toilet grab rails'
                        : meta.label}
                    </span>
                    {meta.hint ? (
                      <span className="need-row__hint">{meta.hint}</span>
                    ) : null}
                    {need.kind === 'min_clear_width_cm' && need.level !== 'unknown' ? (
                      <div className="input-with-unit" style={{ maxWidth: '10rem', marginTop: '0.4rem' }}>
                        <input
                          type="number"
                          min={60}
                          max={200}
                          aria-label="Minimum clear width in cm"
                          value={need.value ?? ''}
                          onChange={(e) =>
                            updateNeed(need.id, {
                              value: e.target.value === '' ? undefined : Number(e.target.value),
                            })
                          }
                        />
                        <span className="input-unit" aria-hidden="true">
                          cm
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <div
                    className="need-level-group"
                    role="group"
                    aria-label={`Level for ${need.kind === 'toilet' && need.feature === 'grab_rails' ? 'Toilet grab rails' : meta.label}`}
                  >
                    {LEVEL_OPTIONS.map((opt) => (
                      <label
                        key={opt.value}
                        className={`need-level-option${need.level === opt.value ? ' need-level-option--selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name={`need-${need.id}`}
                          value={opt.value}
                          checked={need.level === opt.value}
                          onChange={() => updateNeed(need.id, { level: opt.value })}
                          className="sr-only"
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}

          {/* Unassessed / free-text need */}
          {unassessedNeed ? (
            <div className="need-row need-row--unassessed">
              <div className="field" style={{ width: '100%' }}>
                <label htmlFor="unassessed-text" className="field-label">
                  Other access needs{' '}
                  <span className="badge badge--unknown" style={{ verticalAlign: 'middle', fontSize: '0.72rem' }}>
                    <span aria-hidden="true" className="badge__icon">!</span>
                    <span>Needs confirmation</span>
                  </span>
                </label>
                <textarea
                  id="unassessed-text"
                  placeholder="e.g. Quiet space near exit, hearing loop required…"
                  value={unassessedNeed.text ?? ''}
                  onChange={(e) =>
                    updateNeed(unassessedNeed.id, {
                      text: e.target.value,
                      level: e.target.value.trim() ? 'preference' : 'unknown',
                    })
                  }
                />
                <p className="field-hint">
                  Not automatically assessed — kept for your own checklist and flagged as Needs
                  confirmation.
                </p>
              </div>
            </div>
          ) : null}

          <p className="sidebar-lede" style={{ marginTop: '1rem', fontSize: '0.78rem' }}>
            <strong>No medical questions asked.</strong> AccessRelay only uses access feature
            information — not diagnosis or personal details.
          </p>
        </fieldset>

        <div className="step-panel__actions">
          <button type="button" className="btn-secondary" onClick={onBack}>
            ← Back
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!canContinue}
            onClick={onNext}
          >
            Review &amp; research →
          </button>
        </div>

        {anyVisitError ? (
          <p className="inline-error" role="alert">
            Fix the date/time errors above before continuing.
          </p>
        ) : null}
      </div>
    </div>
  );
}
