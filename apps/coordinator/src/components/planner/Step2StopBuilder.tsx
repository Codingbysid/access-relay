import { useRef, useState } from 'react';
import type { PlaceResult } from '../../lib/places-api.js';
import { areaForSearch, CURRENT_LOCATION_AREA, getPlaceDetails, searchPlaces, type SearchLocation } from '../../lib/places-api.js';
import { placesAttributionNote } from '../../lib/places-evidence.js';
import type { PlannerStop } from '../../types.js';

type Props = {
  area: string;
  /** Approximate coordinates when the visitor shared their location. */
  location?: SearchLocation | null;
  stops: PlannerStop[];
  onStopsChange: (stops: PlannerStop[]) => void;
  onNext: () => void;
  onBack: () => void;
};

type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'results'; places: PlaceResult[]; attribution: { provider: string; termsOfServiceUrl: string; note: string } }
  | { status: 'empty' }
  | { status: 'error'; error: string; code: string };

type AddMode = 'search' | 'website';

function newStop(overrides: Partial<PlannerStop>): PlannerStop {
  return {
    id: `stop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    label: '',
    useOfficialWebsite: false,
    ...overrides,
  };
}

export function Step2StopBuilder({ area, location = null, stops, onStopsChange, onNext, onBack }: Props) {
  const [query, setQuery] = useState(location || area === CURRENT_LOCATION_AREA ? '' : area);
  const [searchState, setSearchState] = useState<SearchState>({ status: 'idle' });
  const [addMode, setAddMode] = useState<AddMode>('search');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [websiteLabel, setWebsiteLabel] = useState('');
  const [websiteUrlError, setWebsiteUrlError] = useState<string | null>(null);
  const [addingPlaceId, setAddingPlaceId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function handleSearch() {
    const q = query.trim();
    if (!q) return;
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    setSearchState({ status: 'loading' });

    const result = await searchPlaces(q, abort.signal, {
      area: areaForSearch(area, location),
      location,
    });
    if (abort.signal.aborted) return;

    if (!result.ok) {
      setSearchState({ status: 'error', error: result.error, code: result.code });
      return;
    }
    if (result.places.length === 0) {
      setSearchState({ status: 'empty' });
      return;
    }
    setSearchState({ status: 'results', places: result.places, attribution: result.attribution });
  }

  async function addPlaceAsStop(place: PlaceResult) {
    if (isStopAdded(place.placeId) || addingPlaceId !== null) return;
    setAddingPlaceId(place.placeId);
    try {
      const details = await getPlaceDetails(place.placeId);
      const merged = details.ok ? details.place : place;
      if (details.ok) {
        setSearchState((prev) =>
          prev.status === 'results'
            ? {
                ...prev,
                places: prev.places.map((item) =>
                  item.placeId === merged.placeId ? merged : item,
                ),
              }
            : prev,
        );
      }
      const stop: PlannerStop = {
        id: `stop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label: merged.displayName ?? place.displayName ?? 'Unknown venue',
        address: merged.formattedAddress ?? place.formattedAddress ?? undefined,
        placeId: merged.placeId,
        officialWebsiteUrl: merged.websiteUri ?? undefined,
        websiteIsBrandWide: merged.websiteUri ? merged.websiteIsBrandWide : undefined,
        googleMapsUri: merged.googleMapsUri ?? undefined,
        openingHours: merged.regularOpeningHours?.weekdayDescriptions,
        accessibilityOptions: merged.accessibilityOptions,
        useOfficialWebsite: false,
      };
      onStopsChange([...stops, stop]);
    } finally {
      setAddingPlaceId(null);
    }
  }

  function addWebsiteStop() {
    const url = websiteUrl.trim();
    const label = websiteLabel.trim();
    if (!url) {
      setWebsiteUrlError('Enter a website URL.');
      return;
    }
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      setWebsiteUrlError('Enter a full URL starting with https:// or http://');
      return;
    }
    if (!label) {
      setWebsiteUrlError('Enter a name for this venue.');
      return;
    }
    setWebsiteUrlError(null);
    const stop: PlannerStop = {
      id: `stop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      officialWebsiteUrl: url,
      useOfficialWebsite: true,
    };
    onStopsChange([...stops, stop]);
    setWebsiteUrl('');
    setWebsiteLabel('');
  }

  function removeStop(id: string) {
    onStopsChange(stops.filter((s) => s.id !== id));
  }

  function moveStop(id: string, direction: 'up' | 'down') {
    const idx = stops.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const next = [...stops];
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= next.length) return;
    const tmp = next[idx]!;
    next[idx] = next[swapIdx]!;
    next[swapIdx] = tmp;
    onStopsChange(next);
  }

  const isStopAdded = (placeId: string) => stops.some((s) => s.placeId === placeId);
  const canContinue = stops.length > 0;

  return (
    <div className="step-panel">
      <div className="step-panel__content">
        <p className="eyebrow">Step 2 of 6</p>
        <h1 className="step-panel__headline">Build your itinerary</h1>
        <p className="step-panel__lede">
          Search for venues {location || area === CURRENT_LOCATION_AREA ? <strong>near your location</strong> : <>near <strong>{area}</strong></>}{' '}
          or enter an official venue website directly.
          Add up to 8 stops and reorder them as you like.
        </p>

        {/* Add mode toggle */}
        <div className="add-mode-tabs" role="tablist" aria-label="How to add a stop">
          <button
            role="tab"
            type="button"
            aria-selected={addMode === 'search'}
            className={`add-mode-tab${addMode === 'search' ? ' add-mode-tab--active' : ''}`}
            onClick={() => setAddMode('search')}
          >
            Search places
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={addMode === 'website'}
            className={`add-mode-tab${addMode === 'website' ? ' add-mode-tab--active' : ''}`}
            onClick={() => setAddMode('website')}
          >
            Enter official venue website
          </button>
        </div>

        {addMode === 'search' ? (
          <div className="search-panel" role="tabpanel" aria-label="Search places">
            <div className="search-row">
              <input
                type="text"
                className="search-input"
                placeholder="e.g. British Museum, London"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSearch(); }}
                aria-label="Search for a venue"
              />
              <button
                type="button"
                className="btn-primary"
                disabled={!query.trim() || searchState.status === 'loading'}
                onClick={() => void handleSearch()}
              >
                {searchState.status === 'loading' ? 'Searching…' : 'Search'}
              </button>
            </div>

            {searchState.status === 'error' &&
            (searchState.code === 'PROVIDER_NOT_CONFIGURED' ||
              searchState.code === 'PLACES_DISABLED' ||
              searchState.code === 'PLACES_QUOTA_EXCEEDED' ||
              searchState.code === 'RATE_LIMITED') ? (
              <div className="search-notice search-notice--warn" role="status">
                <p>
                  <strong>
                    {searchState.code === 'PLACES_QUOTA_EXCEEDED' || searchState.code === 'RATE_LIMITED'
                      ? 'Place search limit reached for now'
                      : 'Place search is not available'}
                  </strong>
                  — you can still enter any venue&rsquo;s official website directly.
                </p>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setAddMode('website')}
                >
                  Enter venue website instead
                </button>
              </div>
            ) : searchState.status === 'error' ? (
              <div className="search-notice search-notice--error" role="alert">
                <p>{searchState.error}</p>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => void handleSearch()}
                >
                  Retry
                </button>
              </div>
            ) : searchState.status === 'empty' ? (
              <p className="search-empty" role="status">
                No results for &ldquo;{query}&rdquo;. Try a different search term.
              </p>
            ) : searchState.status === 'results' ? (
              <div className="search-results">
                <ul className="search-result-list" aria-label="Search results">
                  {searchState.places.map((place) => {
                    const added = isStopAdded(place.placeId);
                    return (
                      <li key={place.placeId} className="search-result-item">
                        <div className="search-result-info">
                          <span className="search-result-name">
                            {place.displayName ?? place.placeId}
                          </span>
                          {place.formattedAddress ? (
                            <span className="search-result-address">{place.formattedAddress}</span>
                          ) : null}
                          {place.websiteUri && place.websiteIsBrandWide ? (
                            <span className="search-result-warning">
                              This is a brand-wide homepage, not necessarily this branch&rsquo;s page.
                            </span>
                          ) : null}
                          {place.websiteUri ? (
                            <a
                              className="search-result-website"
                              href={place.websiteUri}
                              target="_blank"
                              rel="noreferrer noopener"
                            >
                              {place.websiteUri}
                            </a>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          className={added ? 'btn-secondary btn-sm' : 'btn-primary btn-sm'}
                          disabled={added || addingPlaceId !== null || stops.length >= 8}
                          onClick={() => void addPlaceAsStop(place)}
                          aria-label={
                            added
                              ? `${place.displayName ?? 'Venue'} already added`
                              : `Add ${place.displayName ?? 'venue'} to itinerary`
                          }
                        >
                          {addingPlaceId === place.placeId
                            ? 'Adding…'
                            : added
                              ? 'Added ✓'
                              : '+ Add stop'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="search-attribution">
                  Results provided by{' '}
                  <a
                    href={searchState.attribution.termsOfServiceUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {searchState.attribution.provider}
                  </a>
                  . {placesAttributionNote(searchState.attribution.note)}
                </p>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="website-panel" role="tabpanel" aria-label="Enter official venue website">
            <div className="field">
              <label htmlFor="website-label" className="field-label">
                Venue name
              </label>
              <input
                id="website-label"
                type="text"
                placeholder="e.g. The National Gallery"
                value={websiteLabel}
                onChange={(e) => setWebsiteLabel(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="website-url" className="field-label">
                Official venue website URL
              </label>
              <input
                id="website-url"
                type="url"
                placeholder="https://www.venue.example.com"
                value={websiteUrl}
                onChange={(e) => {
                  setWebsiteUrl(e.target.value);
                  setWebsiteUrlError(null);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') addWebsiteStop(); }}
                aria-invalid={Boolean(websiteUrlError)}
                aria-describedby={websiteUrlError ? 'website-url-error' : undefined}
              />
              {websiteUrlError ? (
                <p id="website-url-error" className="inline-error" role="alert">
                  {websiteUrlError}
                </p>
              ) : null}
              <p className="field-hint">
                Enter the venue&rsquo;s own accessibility page if available.
              </p>
            </div>
            <button type="button" className="btn-primary" onClick={addWebsiteStop}>
              + Add this venue
            </button>
          </div>
        )}

        {/* Added stops */}
        {stops.length > 0 ? (
          <div className="added-stops">
            <h2 className="added-stops__heading">
              Your itinerary ({stops.length} stop{stops.length !== 1 ? 's' : ''})
            </h2>
            <ol className="added-stops__list" aria-label="Your itinerary stops">
              {stops.map((stop, idx) => (
                <li key={stop.id} className="added-stop-item">
                  <span className="added-stop-number" aria-hidden="true">
                    {idx + 1}
                  </span>
                  <div className="added-stop-info">
                    <span className="added-stop-name">{stop.label}</span>
                    {stop.address ? (
                      <span className="added-stop-address">{stop.address}</span>
                    ) : null}
                    {stop.officialWebsiteUrl ? (
                      <>
                        <a
                          className="added-stop-website"
                          href={stop.officialWebsiteUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          {stop.officialWebsiteUrl}
                        </a>
                        {stop.websiteIsBrandWide ? (
                          <span className="search-result-warning">
                            Brand-wide homepage: findings may describe the organisation, not this
                            branch. Use the branch&rsquo;s own accessibility page if you can.
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="added-stop-no-website">No official website found</span>
                    )}
                  </div>
                  <div className="added-stop-actions">
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      disabled={idx === 0}
                      onClick={() => moveStop(stop.id, 'up')}
                      aria-label={`Move ${stop.label} up`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      disabled={idx === stops.length - 1}
                      onClick={() => moveStop(stop.id, 'down')}
                      aria-label={`Move ${stop.label} down`}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => removeStop(stop.id)}
                      aria-label={`Remove ${stop.label} from itinerary`}
                    >
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="no-stops-hint" role="status">
            No stops added yet. Search for a venue above to begin.
          </p>
        )}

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
            Set dates &amp; needs →
          </button>
        </div>
      </div>
    </div>
  );
}
