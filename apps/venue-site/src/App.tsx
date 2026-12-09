import { useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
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

export function App() {
  const supabase = getSupabaseClient();
  const supabaseConfigured = isSupabaseConfigured();

  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [testSubject, setTestSubject] = useState(DEFAULT_TEST_SUBJECT);

  const [snapshot, setSnapshot] = useState<PublicSnapshot | null>(null);
  const [liftStatus, setLiftStatusState] = useState<'operational' | 'unavailable'>('unavailable');
  const [mainWidthCm, setMainWidthCm] = useState<string>('90');
  const [sideWidthCm, setSideWidthCm] = useState<string>('100');
  const [changeSummary, setChangeSummary] = useState<string>(
    'Updated lift status and entrance measurements.',
  );

  const [busy, setBusy] = useState(false);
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
        setLiftStatusState(currentLift === 'operational' ? 'unavailable' : 'operational');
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
    if (IS_DEV) {
      return { mode: 'test', subject: testSubject.trim() || DEFAULT_TEST_SUBJECT };
    }
    return null;
  }

  async function signInWithPassword(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) throw signInError;
      setPassword('');
      setStatus('Signed in via Supabase Auth.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus('Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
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

  const canPublish = Boolean(activeCredential());

  return (
    <div className="page">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="hero">
        <p className="eyebrow">Museum origin · staff editor</p>
        <h1>AccessRelay</h1>
        <p className="lede">
          Publish server-backed access revisions for <code>{VENUE_ID}</code>. Changes update the
          public snapshot consumed by coordinator peer bridges.
        </p>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="panel" aria-labelledby="auth-heading">
          <h2 id="auth-heading">Staff authentication</h2>
          {supabaseConfigured ? (
            session ? (
              <div>
                <p className="status-line">
                  Signed in as <strong>{session.user.email ?? session.user.id}</strong>.
                </p>
                <div className="actions">
                  <button type="button" disabled={busy} onClick={() => void signOut()}>
                    Sign out
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(event) => void signInWithPassword(event)}>
                <label>
                  Staff email
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    disabled={busy}
                    autoComplete="username"
                  />
                </label>
                <label>
                  Password
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={busy}
                    autoComplete="current-password"
                  />
                </label>
                <div className="actions">
                  <button type="submit" disabled={busy}>
                    Sign in
                  </button>
                </div>
              </form>
            )
          ) : !IS_DEV ? (
            <p className="error" role="alert">
              Supabase authentication is not configured for this build (missing{' '}
              <code>VITE_SUPABASE_URL</code> or <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>).
            </p>
          ) : (
            <p className="muted">
              Supabase browser env vars are not set; using local development test auth below.
            </p>
          )}

          {IS_DEV && !session ? (
            <label>
              Development staff subject (local test auth only)
              <input
                type="text"
                value={testSubject}
                onChange={(event) => setTestSubject(event.target.value)}
                disabled={busy}
                autoComplete="username"
              />
            </label>
          ) : null}
        </section>

        <section className="panel" aria-labelledby="editor-heading">
          <h2 id="editor-heading">Access facts editor</h2>
          <p className="lede">
            Update lift operational status (<code>f-lift-main</code>) and entrance clear widths, then
            save and publish a new immutable revision.
          </p>

          <form onSubmit={(event) => void publishChanges(event)}>
            <fieldset className="radio-group">
              <legend>Main lift status (f-lift-main)</legend>
              <label className="inline-choice">
                <input
                  type="radio"
                  name="lift-status"
                  value="operational"
                  checked={liftStatus === 'operational'}
                  disabled={busy}
                  onChange={() => setLiftStatusState('operational')}
                />
                <span>Operational</span>
              </label>
              <label className="inline-choice">
                <input
                  type="radio"
                  name="lift-status"
                  value="unavailable"
                  checked={liftStatus === 'unavailable'}
                  disabled={busy}
                  onChange={() => setLiftStatusState('unavailable')}
                />
                <span>Unavailable</span>
              </label>
            </fieldset>

            <div className="width-grid">
              <label>
                Main entrance clear width (cm · w-seg-main)
                <input
                  type="number"
                  min={40}
                  max={300}
                  step={1}
                  value={mainWidthCm}
                  disabled={busy}
                  onChange={(event) => setMainWidthCm(event.target.value)}
                />
              </label>
              <label>
                Side entrance clear width (cm · w-seg-side)
                <input
                  type="number"
                  min={40}
                  max={300}
                  step={1}
                  value={sideWidthCm}
                  disabled={busy}
                  onChange={(event) => setSideWidthCm(event.target.value)}
                />
              </label>
            </div>

            <label>
              Change summary
              <input
                type="text"
                required
                value={changeSummary}
                disabled={busy}
                onChange={(event) => setChangeSummary(event.target.value)}
              />
            </label>

            <div className="actions">
              <button type="submit" disabled={busy || !canPublish}>
                Publish revision
              </button>
              <button type="button" disabled={busy} onClick={() => void reloadSnapshot()}>
                Reload public snapshot
              </button>
            </div>
          </form>

          <p className="status-line" role="status" aria-live="polite">
            {status}
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {snapshot ? (
            <p className="meta">
              Current public revision <strong>{snapshot.revision}</strong> · lift={' '}
              <strong>{liftFactValue(snapshot)}</strong>
              {lastPublish ? ` · last publish → r${lastPublish.revision}` : ''}
            </p>
          ) : null}
          <pre id="log">{log}</pre>
        </section>
      </main>
    </div>
  );
}
