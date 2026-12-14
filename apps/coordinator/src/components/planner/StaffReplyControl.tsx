import { useState } from 'react';
import { STAFF_REPLY_PROPERTIES, type StaffReplyLog, type StaffReplyProperty } from '@accessrelay/contracts';
import { validateStaffReplyLog } from '@accessrelay/access-engine';
import { propertyLabel, STAFF_REPLY_BADGE, STAFF_REPLY_DISCLAIMER } from '../../lib/need-labels.js';
import { todayLocalDate } from '../../lib/profile.js';

type Props = {
  stopId: string;
  stopLabel: string;
  replies: StaffReplyLog[];
  onAdd: (reply: StaffReplyLog) => void;
  onRemove: (replyId: string) => void;
};

type Choice = '' | 'yes' | 'no';

const FACT_LABELS: Partial<Record<StaffReplyProperty, string>> = {
  clear_width_cm: 'Clear doorway width (cm)',
  lift_state: 'Lift operational for my visit',
};

function factLabel(property: StaffReplyProperty): string {
  return FACT_LABELS[property] ?? propertyLabel(property);
}

function describeFact(property: StaffReplyProperty, value: boolean | number | undefined): string {
  if (property === 'clear_width_cm') return `${String(value)} cm`;
  return value === true ? 'Yes' : 'No';
}

function newId(): string {
  return `reply-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Optional, collapsed-by-default control to log a staff email reply for one stop.
 * Everything typed here stays in this browser: it is never sent to research, peers or a server.
 */
export function StaffReplyControl({ stopId, stopLabel, replies, onAdd, onRemove }: Props) {
  const today = todayLocalDate();
  const [replyDate, setReplyDate] = useState(today);
  const [excerpt, setExcerpt] = useState('');
  const [choices, setChoices] = useState<Partial<Record<StaffReplyProperty, Choice>>>({});
  const [widthCm, setWidthCm] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const idBase = `staff-reply-${stopId}`;

  function save() {
    const facts: StaffReplyLog['facts'] = {};
    for (const property of STAFF_REPLY_PROPERTIES) {
      if (property === 'clear_width_cm') {
        const trimmed = widthCm.trim();
        if (trimmed !== '') facts.clear_width_cm = Number(trimmed);
      } else {
        const choice = choices[property];
        if (choice === 'yes') facts[property] = true;
        if (choice === 'no') facts[property] = false;
      }
    }
    const log: StaffReplyLog = {
      id: newId(),
      stopId,
      replyDate,
      excerpt,
      loggedAt: new Date().toISOString(),
      facts,
    };
    const result = validateStaffReplyLog(log, today);
    if (!result.ok) {
      setErrors(result.errors);
      setMessage('');
      return;
    }
    onAdd(log);
    setErrors([]);
    setExcerpt('');
    setChoices({});
    setWidthCm('');
    setMessage(`Staff reply for ${stopLabel} saved in this browser. The assessment has been updated.`);
  }

  return (
    <details className="staff-reply" data-testid={`staff-reply-${stopId}`}>
      <summary>
        <span>
          Record a staff reply{replies.length > 0 ? ` (${replies.length} logged)` : ''}
        </span>
      </summary>
      <div className="staff-reply__body">
        <p className="field-hint staff-reply__disclaimer" role="note">
          {STAFF_REPLY_DISCLAIMER}
        </p>

        {replies.length > 0 ? (
          <ul className="staff-reply__list" aria-label={`Staff replies logged for ${stopLabel}`}>
            {replies.map((reply) => (
              <li key={reply.id} className="staff-reply__item">
                <div className="staff-reply__item-head">
                  <span className="source-type-badge source-type-badge--sm">{STAFF_REPLY_BADGE}</span>
                  <span className="stop-sub">
                    Reply dated <time dateTime={reply.replyDate}>{reply.replyDate}</time>
                  </span>
                </div>
                <ul className="staff-reply__facts">
                  {STAFF_REPLY_PROPERTIES.filter((p) => reply.facts[p] !== undefined).map((p) => (
                    <li key={p}>
                      {factLabel(p)}: <strong>{describeFact(p, reply.facts[p])}</strong>
                    </li>
                  ))}
                </ul>
                <q className="claim-quote">{reply.excerpt}</q>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => onRemove(reply.id)}
                  aria-label={`Remove staff reply dated ${reply.replyDate} for ${stopLabel}`}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="field">
          <label htmlFor={`${idBase}-date`} className="field-label">
            Date of reply
          </label>
          <input
            id={`${idBase}-date`}
            className="input"
            type="date"
            max={today}
            value={replyDate}
            onChange={(e) => setReplyDate(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${idBase}-excerpt`} className="field-label">
            Paste the staff reply (or the relevant part)
          </label>
          <textarea
            id={`${idBase}-excerpt`}
            className="input"
            rows={5}
            maxLength={4000}
            value={excerpt}
            onChange={(e) => setExcerpt(e.target.value)}
            placeholder="Paste the reply text here. It is stored only in this browser."
          />
        </div>

        <fieldset className="staff-reply__facts-fieldset">
          <legend className="field-label">Facts the reply confirms</legend>
          <p className="field-hint">Leave anything the reply does not mention as “Not mentioned”.</p>
          {STAFF_REPLY_PROPERTIES.map((property) => (
            <div key={property} className="staff-reply__fact-row">
              <label htmlFor={`${idBase}-${property}`} className="staff-reply__fact-label">
                {factLabel(property)}
              </label>
              {property === 'clear_width_cm' ? (
                <input
                  id={`${idBase}-${property}`}
                  className="input staff-reply__fact-input"
                  type="number"
                  inputMode="decimal"
                  min={20}
                  max={300}
                  step="any"
                  placeholder="e.g. 92"
                  value={widthCm}
                  onChange={(e) => setWidthCm(e.target.value)}
                />
              ) : (
                <select
                  id={`${idBase}-${property}`}
                  className="input staff-reply__fact-input"
                  value={choices[property] ?? ''}
                  onChange={(e) =>
                    setChoices((prev) => ({ ...prev, [property]: e.target.value as Choice }))
                  }
                >
                  <option value="">Not mentioned</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              )}
            </div>
          ))}
        </fieldset>

        {errors.length > 0 ? (
          <ul className="inline-error staff-reply__errors" role="alert">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        ) : null}

        <div className="staff-reply__actions">
          <button type="button" className="btn-primary btn-sm" onClick={save}>
            Save staff reply
          </button>
        </div>
        <p className="sr-only" role="status" aria-live="polite">
          {message}
        </p>
        {message ? (
          <p className="field-hint" aria-hidden="true">
            {message}
          </p>
        ) : null}
      </div>
    </details>
  );
}
