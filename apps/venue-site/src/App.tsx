import { useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { StaffSignIn } from './components/StaffSignIn.js';
import {
  fetchPublicSnapshot,
  liftFactValue,
  loadDraft,
  publishDraft,
  readFactNumber,
  saveDraft,
  setDoorwayWidths,
  setLiftStatus,
  VENUE_ID,
  type AuthCredential,
  type PublicSnapshot,
  type PublishResponse,
} from './lib/api.js';
import { getSupabaseClient, isSupabaseConfigured } from './lib/supabase.js';

const DEFAULT_TEST_SUBJECT = 'seed-museum-publisher';
const IS_DEV = import.meta.env.DEV;
const PLANNER_URL = 'https://coordinator-peach.vercel.app';

export function App() {
  const supabase = getSupabaseClient();
  const supabaseConfigured = isSupabaseConfigured();

  const [session, setSession] = useState<Session | null>(null);
  const [devAuthEnabled, setDevAuthEnabled] = useState(false);
  const [testSubject, setTestSubject] = useState(DEFAULT_TEST_SUBJECT);

  const [snapshot, setSnapshot] = useState<PublicSnapshot | null>(null);
  const [liftStatus, setLiftStatusState] = useState<'operational' | 'unavailable'>('operational');
  const [mainWidthCm, setMainWidthCm] = useState<string>('90');
  const [sideWidthCm, setSideWidthCm] = useState<string>('100');
  const [changeSummary, setChangeSummary] = useState<string>(
    'Main lift out of service; ground-floor route remains open.',
  );

  const [busy, setBusy] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [status, setStatus] = useState('Idle.');
  const [error, setError] = useState<string | null>(null);
  const [lastPublish, setLastPublish] = useState<PublishResponse | null>(null);
  const [log, setLog] = useState('No action yet.');

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setSession(data.session);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [supabase]);

  async function reloadSnapshot() {
    setBusy(true);
    setError(null);
    try {
      const next = await fetchPublicSnapshot();
      setSnapshot(next);
      const currentLift = liftFactValue(next);
      if (currentLift === 'operational' || currentLift === 'unavailable') {
        setLiftStatusState(currentLift);
      }
      const mainCm = readFactNumber(next, 'w-seg-main');
      const sideCm = readFactNumber(next, 'w-seg-side');
      if (mainCm !== null) setMainWidthCm(String(mainCm));
      if (sideCm !== null) setSideWidthCm(String(sideCm));

      setStatus(`Public snapshot revision ${next.revision}; lift=${currentLift}.`);
      setLog(JSON.stringify(next, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus('Failed to load public snapshot.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void reloadSnapshot();
  }, []);

  function activeCredential(): AuthCredential | null {
    if (session?.access_token) {
      return { mode: 'bearer', token: session.access_token };
    }
    if (IS_DEV && devAuthEnabled) {
      return { mode: 'test', subject: testSubject.trim() || DEFAULT_TEST_SUBJECT };
    }
    return null;
  }

  async function handleSignIn(email: string, password: string) {
    if (!supabase) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) throw signInError;
      setStatus('Signed in via Supabase Auth.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    setDevAuthEnabled(false);
    if (!supabase) {
      setStatus('Signed out of local dev auth.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await supabase.auth.signOut();
      setStatus('Signed out.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function publishChanges(event: FormEvent) {
    event.preventDefault();
    const credential = activeCredential();
    if (!credential) {
      setError('Sign in with a Supabase staff account before publishing.');
      return;
    }
    const mainVal = Number(mainWidthCm);
    const sideVal = Number(sideWidthCm);
    if (!Number.isFinite(mainVal) || mainVal <= 0 || !Number.isFinite(sideVal) || sideVal <= 0) {
      setError('Clear doorway widths must be positive numbers in cm.');
      return;
    }
    const summary = changeSummary.trim();
    if (!summary) {
      setError('Change summary is required.');
      return;
    }

    setBusy(true);
    setError(null);
    setLastPublish(null);
    try {
      setStatus('Loading draft…');
      const draft = await loadDraft(credential);
      let documentBody = setLiftStatus(draft.document, liftStatus);
      documentBody = setDoorwayWidths(documentBody, {
        mainWidthCm: mainVal,
        sideWidthCm: sideVal,
      });

      setStatus(`Saving draft with lift=${liftStatus}…`);
      const saved = await saveDraft(credential, draft.etag, documentBody);

      setStatus('Publishing server-backed revision…');
      const published = await publishDraft(credential, {
        draftVersion: saved.draftVersion,
        expectedPublishedRevision: draft.currentPublishedRevision ?? 0,
        changeSummary: summary,
        idempotencyKey: `staff-edit-${crypto.randomUUID()}`,
      });
      setLastPublish(published);
      setStatus(
        `Published revision ${published.revision} via POST /api/v1/admin/venues/${VENUE_ID}/publish.`,
      );
      setLog(JSON.stringify(published, null, 2));
      await reloadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus('Publish failed.');
    } finally {
      setBusy(false);
    }
  }

  const credential = activeCredential();

  if (!credential) {
    const devSection = IS_DEV ? (
      <div className="dev-auth-box">
        <p className="dev-auth-box__title">Local development only (not in production)</p>
        <div className="dev-auth-box__row">
          <label className="sr-only" htmlFor="dev-subject">
            Development staff subject
          </label>
          <input
            id="dev-subject"
            type="text"
            value={testSubject}
            onChange={(event) => setTestSubject(event.target.value)}
            placeholder="seed-museum-publisher"
          />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setDevAuthEnabled(true)}
          >
            Continue with dev subject
          </button>
        </div>
      </div>
    ) : null;

    return (
      <StaffSignIn
        onSignIn={handleSignIn}
        plannerUrl={PLANNER_URL}
        error={authError}
        loading={authBusy}
        supabaseConfigured={supabaseConfigured}
        devSection={devSection}
      />
    );
  }

  const previewLiftClass =
    liftStatus === 'operational' ? 'badge badge--meets' : 'badge badge--conflicts';
  const previewLiftLabel =
    liftStatus === 'operational' ? '✓ Operational' : '✕ Conflicts with step-free route';

  return (
    <div>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="top-bar">
        <div className="top-bar__inner">
          <div className="top-bar__brand">
            <span className="brand-mark" aria-hidden="true">
              AR
            </span>
            <div>
              <span className="brand-title">AccessRelay</span>
              <span className="brand-tagline">Plan with published access facts.</span>
            </div>
          </div>

          <nav className="top-bar__nav" aria-label="Workspace navigation">
            <a className="nav-tab" href={PLANNER_URL}>
              Plan outing
            </a>
            <a className="nav-tab nav-tab--active" href="#main-content">
              Venue staff
            </a>
          </nav>

          <div className="top-bar__right">
            <span className="privacy-pill">
              <span aria-hidden="true">🔒</span>
              <span>
                <strong>Private by design</strong> · Requirements stay in your browser
              </span>
            </span>
            <button type="button" className="btn-secondary btn-sm" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="workspace">
        <div className="editor-header">
          <div>
            <p className="eyebrow">Venue access editor</p>
            <h1 className="editor-title">{VENUE_ID}</h1>
            <p className="editor-subtitle">
              Keep public access information clear, specific, and current.
              {session?.user.email ? ` Signed in as ${session.user.email}.` : ''}
            </p>
          </div>

          {snapshot ? (
            <div className="live-status">
              <span className="badge badge--meets">✓ Live</span>
              <div>
                <div className="live-status__rev tabular-nums">
                  Published: Revision {snapshot.revision}
                </div>
                <div className="live-status__time tabular-nums">
                  Updated {snapshot.publishedAt}
                  {lastPublish ? ` · last publish → r${lastPublish.revision}` : ''}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="editor-layout">
          <section className="card" aria-labelledby="editor-heading">
            <div className="card-head">
              <div>
                <h2 id="editor-heading" className="card-title">
                  Update access facts
                </h2>
                <p className="card-desc">
                  Changes become public when you publish a new immutable revision.
                </p>
              </div>
              <span className="status-chip">{busy ? 'Saving…' : 'Ready'}</span>
            </div>

            <form onSubmit={(event) => void publishChanges(event)}>
              <fieldset className="editor-section">
                <legend className="section-label-row">
                  <span>Main lift status (f-lift-main)</span>
                  <span className="muted-tag">Required</span>
                </legend>

                <div className="radio-cards">
                  <label
                    className={`radio-card${
                      liftStatus === 'operational' ? ' radio-card--operational' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="lift-status"
                      value="operational"
                      checked={liftStatus === 'operational'}
                      disabled={busy}
                      onChange={() => setLiftStatusState('operational')}
                    />
                    <span className="radio-card__icon" aria-hidden="true">
                      ✓
                    </span>
                    <div>
                      <span className="radio-card__title">Operational</span>
                      <span className="radio-card__sub">Available for visitors</span>
                    </div>
                  </label>

                  <label
                    className={`radio-card${
                      liftStatus === 'unavailable' ? ' radio-card--unavailable' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="lift-status"
                      value="unavailable"
                      checked={liftStatus === 'unavailable'}
                      disabled={busy}
                      onChange={() => setLiftStatusState('unavailable')}
                    />
                    <span className="radio-card__icon" aria-hidden="true">
                      ✕
                    </span>
                    <div>
                      <span className="radio-card__title">Unavailable</span>
                      <span className="radio-card__sub">Not currently in service</span>
                    </div>
                  </label>
                </div>
              </fieldset>

              <fieldset className="editor-section">
                <legend className="section-label-row">
                  <span>Doorway widths</span>
                  <span className="muted-tag">Clear opening in centimetres</span>
                </legend>

                <div className="width-grid">
                  <div className="width-box">
                    <label htmlFor="main-width-cm">Main entrance (w-seg-main)</label>
                    <div className="input-with-unit">
                      <input
                        id="main-width-cm"
                        type="number"
                        min={40}
                        max={300}
                        step={1}
                        value={mainWidthCm}
                        disabled={busy}
                        onChange={(event) => setMainWidthCm(event.target.value)}
                      />
                      <span className="input-unit" aria-hidden="true">
                        cm
                      </span>
                    </div>
                    <span className="field-hint">Measured at narrowest point</span>
                  </div>

                  <div className="width-box">
                    <label htmlFor="side-width-cm">Side entrance (w-seg-side)</label>
                    <div className="input-with-unit">
                      <input
                        id="side-width-cm"
                        type="number"
                        min={40}
                        max={300}
                        step={1}
                        value={sideWidthCm}
                        disabled={busy}
                        onChange={(event) => setSideWidthCm(event.target.value)}
                      />
                      <span className="input-unit" aria-hidden="true">
                        cm
                      </span>
                    </div>
                    <span className="field-hint">Measured at narrowest point</span>
                  </div>
                </div>
              </fieldset>

              <div className="editor-section">
                <label className="field-label" htmlFor="change-summary">
                  Change summary
                </label>
                <textarea
                  id="change-summary"
                  required
                  value={changeSummary}
                  disabled={busy}
                  onChange={(event) => setChangeSummary(event.target.value)}
                />
                <p className="field-hint">
                  Briefly tell visitors what changed and which alternatives remain available.
                </p>
              </div>

              {error ? (
                <div className="inline-error" role="alert">
                  {error}
                </div>
              ) : null}

              <p className="status-line" role="status" aria-live="polite">
                {status}
              </p>

              <div className="editor-footer">
                <span className="field-hint">ⓘ This creates a permanent public snapshot.</span>
                <button type="submit" className="btn-primary" disabled={busy}>
                  {busy ? 'Publishing…' : 'Save & publish new revision →'}
                </button>
              </div>
            </form>
          </section>

          <aside className="editor-sidebar" aria-label="Public preview and publishing guidance">
            <section className="card" aria-labelledby="preview-heading">
              <p className="eyebrow">Public preview</p>
              <h2 id="preview-heading" className="preview-title">
                What visitors will see
              </h2>

              <dl className="preview-list">
                <div className="preview-row">
                  <dt>Main lift</dt>
                  <dd>
                    <span className={previewLiftClass}>{previewLiftLabel}</span>
                  </dd>
                </div>
                <div className="preview-row">
                  <dt>Main entrance</dt>
                  <dd className="tabular-nums">{mainWidthCm || '—'} cm</dd>
                </div>
                <div className="preview-row">
                  <dt>Side entrance</dt>
                  <dd className="tabular-nums">{sideWidthCm || '—'} cm</dd>
                </div>
              </dl>

              <button
                type="button"
                className="btn-secondary btn-full"
                disabled={busy}
                onClick={() => void reloadSnapshot()}
              >
                Reload public snapshot
              </button>

              <details className="raw-preview">
                <summary>View raw snapshot JSON</summary>
                <pre id="log">{log}</pre>
              </details>
            </section>

            <section className="guidance-card" aria-labelledby="guidance-heading">
              <p className="guidance-icon" aria-hidden="true">
                ⓘ
              </p>
              <h2 id="guidance-heading" className="guidance-title">
                Be precise, not promising
              </h2>
              <p className="guidance-body">
                Publish measurements and observed facts. Visitors decide whether those facts match
                their own requirements.
              </p>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
