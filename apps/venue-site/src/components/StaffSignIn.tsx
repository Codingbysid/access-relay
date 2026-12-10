import { useState, type FormEvent, type ReactNode } from 'react';

interface StaffSignInProps {
  onSignIn: (email: string, password: string) => Promise<void>;
  plannerUrl?: string;
  error?: string | null;
  loading?: boolean;
  supabaseConfigured?: boolean;
  devSection?: ReactNode;
}

export function StaffSignIn({
  onSignIn,
  plannerUrl = 'https://coordinator-peach.vercel.app',
  error,
  loading = false,
  supabaseConfigured = true,
  devSection,
}: StaffSignInProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await onSignIn(email.trim(), password);
  }

  return (
    <div className="staff-auth-page">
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
              <span className="brand-tagline">
                Plan an outing using access facts published by the venues themselves.
              </span>
            </div>
          </div>

          <div className="top-bar__right">
            <span className="privacy-pill">
              <span aria-hidden="true">🔒</span>
              <span>Your needs stay on this device</span>
            </span>
            <a href={plannerUrl} className="back-link">
              ← Back to planner
            </a>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="staff-auth-main">
        <p className="eyebrow-pill">
          <span className="eyebrow__dot" aria-hidden="true" />
          VENUE PARTNER PORTAL
        </p>
        <h1 className="staff-auth-title">Venue access facts</h1>
        <p className="staff-auth-subtitle">
          Keep your published information current so visitors can plan with confidence.
        </p>

        <section className="auth-card" aria-labelledby="signin-heading">
          <div className="auth-card__icon" aria-hidden="true">
            🔒
          </div>
          <h2 id="signin-heading" className="auth-card__title">
            Staff sign in
          </h2>
          <p className="auth-card__desc">
            Sign in with your authorized venue account to edit and publish live snapshots.
          </p>

          {!supabaseConfigured ? (
            <div role="alert" className="inline-error">
              Supabase authentication is not configured for this build (missing{' '}
              <code>VITE_SUPABASE_URL</code> or <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>).
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="auth-form">
              <div className="field">
                <label htmlFor="staff-email">Work email</label>
                <input
                  id="staff-email"
                  type="email"
                  autoComplete="email"
                  required
                  disabled={loading}
                  placeholder="you@citymuseum.org"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="staff-password">Password</label>
                <input
                  id="staff-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  disabled={loading}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              {error ? (
                <div role="alert" className="inline-error">
                  {error}
                </div>
              ) : null}

              <button type="submit" className="btn-primary btn-full" disabled={loading}>
                {loading ? 'Signing in…' : 'Sign in →'}
              </button>
            </form>
          )}

          <p className="auth-card__footnote">
            Authenticated via Supabase. Staff tokens are never shared with public agent bridges.
          </p>
        </section>

        {devSection}
      </main>
    </div>
  );
}
