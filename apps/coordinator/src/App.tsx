/**
 * App — top-level router.
 *
 * ?demo=1  → DemoApp (peer-bridge planner, used by automated e2e tests)
 * otherwise → PlannerApp (user-first empty-start multi-step planner)
 *
 * In DEV mode without ?demo=1, the PlannerApp is shown with an optional
 * "Load demo itinerary" link so developers can opt into the demo without
 * auto-loading it.
 */
import { DemoApp } from './components/DemoApp.js';
import { PlannerApp } from './components/planner/PlannerApp.js';

function isDemoMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).has('demo');
}

export function App() {
  if (isDemoMode()) {
    return <DemoApp />;
  }

  return (
    <>
      <PlannerApp />
      {import.meta.env.DEV ? (
        <div
          style={{
            position: 'fixed',
            bottom: '1rem',
            right: '1rem',
            zIndex: 999,
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.5rem 0.75rem',
            fontSize: '0.78rem',
            color: 'var(--text-muted)',
          }}
        >
          DEV:{' '}
          <a href="?demo=1" style={{ color: 'var(--brand-primary)' }}>
            Load demo itinerary
          </a>
        </div>
      ) : null}
    </>
  );
}
