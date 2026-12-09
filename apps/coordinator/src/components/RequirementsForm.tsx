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
  onDraftsChange: (next: RequirementDraft[]) => void;
  onVisitChange: (next: VisitFields) => void;
};

export function RequirementsForm({
  drafts,
  visit,
  visitError,
  onDraftsChange,
  onVisitChange,
}: Props) {
  const required = drafts.filter((item) => item.required);
  const optional = drafts.filter((item) => !item.required);
  const timeZoneOptions = COMMON_TIME_ZONES.includes(visit.timeZone)
    ? COMMON_TIME_ZONES
    : [...COMMON_TIME_ZONES, visit.timeZone];

  function update(id: string, patch: Partial<RequirementDraft>) {
    onDraftsChange(drafts.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  return (
    <section className="panel" aria-labelledby="requirements-heading">
      <h2 id="requirements-heading">Access requirements</h2>
      <p className="lede">
        Required needs are always evaluated. Optional needs stay local until you enable them.
      </p>

      <fieldset className="visit-fields" aria-describedby={visitError ? 'visit-error' : undefined}>
        <legend>Visit window</legend>
        <label>
          Date
          <input
            type="date"
            value={visit.date}
            aria-invalid={Boolean(visitError)}
            onChange={(event) => onVisitChange({ ...visit, date: event.target.value })}
          />
        </label>
        <label>
          Starts
          <input
            type="time"
            value={visit.startTime}
            aria-invalid={Boolean(visitError)}
            onChange={(event) => onVisitChange({ ...visit, startTime: event.target.value })}
          />
        </label>
        <label>
          Ends
          <input
            type="time"
            value={visit.endTime}
            aria-invalid={Boolean(visitError)}
            onChange={(event) => onVisitChange({ ...visit, endTime: event.target.value })}
          />
        </label>
        <label>
          Time zone
          <select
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
        </label>
      </fieldset>
      {visitError ? (
        <p id="visit-error" className="error" role="alert">
          {visitError}
        </p>
      ) : null}

      <fieldset aria-describedby="required-hint">
        <legend>Required</legend>
        <p id="required-hint" className="muted">
          Always evaluated against loaded venue snapshots.
        </p>
        <ul className="req-list">
          {required.map((item) => (
            <li key={item.id}>
              <RequirementRow item={item} onChange={(patch) => update(item.id, patch)} />
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset aria-describedby="optional-hint">
        <legend>Optional</legend>
        <p id="optional-hint" className="muted">
          Enable only the optional needs you want included in this plan.
        </p>
        <ul className="req-list">
          {optional.map((item) => (
            <li key={item.id}>
              <RequirementRow item={item} onChange={(patch) => update(item.id, patch)} />
            </li>
          ))}
        </ul>
      </fieldset>
    </section>
  );
}

function RequirementRow({
  item,
  onChange,
}: {
  item: RequirementDraft;
  onChange: (patch: Partial<RequirementDraft>) => void;
}) {
  const label =
    item.kind === 'step_free'
      ? 'Step-free route'
      : item.kind === 'min_clear_width_cm'
        ? 'Minimum clear width'
        : item.kind === 'toilet_feature'
          ? item.feature === 'grab_rails'
            ? 'Toilet grab rails'
            : 'Accessible toilet present'
          : 'Unassessed need';

  return (
    <div className="req-row">
      <label className="req-enable">
        <input
          type="checkbox"
          checked={item.enabled}
          onChange={(event) => onChange({ enabled: event.target.checked })}
        />
        <span>{label}</span>
      </label>
      {item.kind === 'min_clear_width_cm' ? (
        <label className="req-extra">
          cm
          <input
            type="number"
            min={60}
            max={200}
            value={item.value ?? 85}
            disabled={!item.enabled}
            onChange={(event) => onChange({ value: Number(event.target.value) })}
          />
        </label>
      ) : null}
      {item.kind === 'unassessed' ? (
        <label className="req-extra">
          Description
          <input
            type="text"
            value={item.text ?? ''}
            disabled={!item.enabled}
            onChange={(event) => onChange({ text: event.target.value })}
          />
        </label>
      ) : null}
    </div>
  );
}
