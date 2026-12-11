import { useState } from 'react';

type Props = {
  area: string;
  onAreaChange: (area: string) => void;
  onNext: () => void;
};

export function Step1Welcome({ area, onAreaChange, onNext }: Props) {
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
      (pos) => {
        // Reverse-geocode not available without an API key; fill coordinates as fallback text.
        const lat = pos.coords.latitude.toFixed(4);
        const lng = pos.coords.longitude.toFixed(4);
        onAreaChange(`Near ${lat}, ${lng}`);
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
