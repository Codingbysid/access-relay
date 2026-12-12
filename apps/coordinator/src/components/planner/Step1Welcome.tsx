import { useState } from 'react';
import type { SavedOuting } from '../../types.js';

type Props = {
  area: string;
  onAreaChange: (area: string) => void;
  onNext: () => void;
  savedOutings?: SavedOuting[];
  onRestore?: (outing: SavedOuting) => void;
};

export function Step1Welcome({ area, onAreaChange, onNext, savedOutings = [], onRestore }: Props) {
  const [geoStatus, setGeoStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [geoError, setGeoError] = useState<string | null>(null);

  function handleUseLocation() {
    if (!navigator.geolocation) {
      setGeoError('Geolocation is not supported by your browser. Please type your area or city.');
      return;
    }
    setGeoStatus('loading');
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      () => {
        onAreaChange('Using your current location');
        setGeoStatus('idle');
      },
      (err) => {
        setGeoStatus('error');
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied. Please type your area or city.'
            : 'Could not determine your location. Please type your area or city.',
        );
      },
      { timeout: 8000 },
    );
  }

  const canContinue = area.trim().length > 0;

  return (
    <div className="step-panel">
      <div className="step-panel__content">
        <p className="eyebrow">Step 1 of 6</p>
        <h1 className="step-panel__headline">Where would you like to go?</h1>
        <p className="step-panel__lede">
          Enter a city, neighbourhood, or address to start building your accessible itinerary.
          Your requirements stay private in this browser.
        </p>

        {savedOutings.length > 0 && onRestore ? (
          <div className="resume-outings" aria-label="Resume saved outing">
            <h2 className="resume-outings__heading">Resume saved outing</h2>
            <ul className="saved-outings-list">
              {savedOutings.map((outing) => (
                <li key={outing.id} className="saved-outing-item">
                  <div className="saved-outing-info">
                    <span className="stop-name">{outing.area}</span>
                    <span className="stop-sub">
                      {outing.stops.map((s) => s.label).join(', ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => onRestore(outing)}
                  >
                    Resume saved outing
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="field step-panel__field">
          <label htmlFor="area-input" className="field-label">
            Area or city
          </label>
          <div className="area-input-row">
            <input
              id="area-input"
              type="text"
              className="area-input"
              placeholder="e.g. London, Edinburgh, Manchester city centre"
              value={area}
              autoComplete="off"
              onChange={(e) => onAreaChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canContinue) onNext();
              }}
            />
            <button
              type="button"
              className="btn-secondary btn-geo"
              disabled={geoStatus === 'loading'}
              onClick={handleUseLocation}
              aria-label="Use my current location"
            >
              {geoStatus === 'loading' ? (
                <span aria-live="polite">Locating…</span>
              ) : (
                <>
                  <span aria-hidden="true">⊙</span> Use my location
                </>
              )}
            </button>
          </div>

          {geoError ? (
            <p className="inline-error" role="alert">
              {geoError}
            </p>
          ) : null}
        </div>

        <div className="step-panel__actions">
          <button
            type="button"
            className="btn-primary"
            disabled={!canContinue}
            onClick={onNext}
          >
            Find stops →
          </button>
        </div>

        <p className="sidebar-lede">
          <a href="?demo=1">Try multi-origin agentic venue demo</a>
        </p>

        <div className="step-panel__privacy-note">
          <span aria-hidden="true">🔒</span>
          <span>
            <strong>Private by design.</strong> Your access requirements stay in your browser and
            are never sent to venues during this step.
          </span>
        </div>
      </div>
    </div>
  );
}
