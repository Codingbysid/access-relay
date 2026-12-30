/**
 * PlannerApp — the user-first empty-start multi-step planner.
 * Rendered for all visitors who do NOT have ?demo=1 in the URL.
 *
 * State is kept here and passed down to each step component.
 * Personal requirements (needs/stopVisits) stay in browser memory only.
 * Only public venue identifiers are sent to the research API.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { StaffReplyLog } from '@accessrelay/contracts';
import type { AgentExecutionTrace } from '../../lib/agent-trace.js';
import { ProtocolInspector } from '../ProtocolInspector.js';
import type { PlannerNeed, PlannerStop, StopEmailDraft, StopVisit } from '../../types.js';
import { canonicalTimeZone, todayLocalDate, COMMON_TIME_ZONES } from '../../lib/profile.js';
import type { SearchLocation } from '../../lib/places-api.js';
import { loadSavedOutings } from '../../lib/saved-outings.js';
import { deriveAssessments } from '../../lib/stop-assessment.js';
import { parseStoredStaffReplies } from '../../lib/staff-replies.js';
import {
  toggleWebFindingDecision,
  type WebFallbackDecision,
  type WebFallbackDecisionMap,
} from '../../lib/web-fallback-decisions.js';
import { Step1Welcome } from './Step1Welcome.js';
import { Step2StopBuilder } from './Step2StopBuilder.js';
import { Step3DatesNeeds } from './Step3DatesNeeds.js';
import { Step4ConsentResearch, type StopResult } from './Step4ConsentResearch.js';
import { Step5EmailDraft } from './Step5EmailDraft.js';
import { Step6SaveExport } from './Step6SaveExport.js';

type PlannerStep = 1 | 2 | 3 | 4 | 5 | 6;

const DEFAULT_NEEDS: PlannerNeed[] = [
  { id: 'need-step', kind: 'step_free', level: 'unknown' },
  { id: 'need-width', kind: 'min_clear_width_cm', level: 'unknown', value: 85 },
  { id: 'need-toilet', kind: 'toilet', level: 'unknown', feature: 'present' },
  { id: 'need-grab', kind: 'toilet', level: 'unknown', feature: 'grab_rails' },
  { id: 'need-lift', kind: 'lift', level: 'unknown' },
  { id: 'need-parking', kind: 'parking', level: 'unknown' },
  { id: 'need-ramp', kind: 'ramp', level: 'unknown' },
  { id: 'need-other', kind: 'unassessed', level: 'unknown', text: '' },
];

function makeDefaultVisit(stopId: string): StopVisit {
  return {
    stopId,
    date: todayLocalDate(),
    startTime: '10:00',
    endTime: '12:00',
    timeZone: (() => {
      try {
        const local = canonicalTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
        return (COMMON_TIME_ZONES as readonly string[]).includes(local) ? local : 'Asia/Kolkata';
      } catch {
        return 'UTC';
      }
    })(),
  };
}

const STEP_LABELS: Record<PlannerStep, string> = {
  1: 'Destination',
  2: 'Stops',
  3: 'Dates & needs',
  4: 'Research',
  5: 'Emails',
  6: 'Save',
};

export function PlannerApp() {
  const [step, setStep] = useState<PlannerStep>(1);
  /** Highest step the visitor has actually opened. Future steps stay unchecked until then. */
  const [furthestStep, setFurthestStep] = useState<PlannerStep>(1);
  const [area, setArea] = useState('');
  const [searchLocation, setSearchLocation] = useState<SearchLocation | null>(null);
  const [stops, setStops] = useState<PlannerStop[]>([]);
  const [stopVisits, setStopVisits] = useState<StopVisit[]>([]);
  const [needs, setNeeds] = useState<PlannerNeed[]>(DEFAULT_NEEDS);
  const [researchResults, setResearchResults] = useState<Record<string, StopResult>>({});
  const [emailDrafts, setEmailDrafts] = useState<StopEmailDraft[]>([]);
  const [staffReplies, setStaffReplies] = useState<StaffReplyLog[]>([]);
  const [webFallbackDecisions, setWebFallbackDecisions] = useState<WebFallbackDecisionMap>({});
  const [agentTraces, setAgentTraces] = useState<Record<string, AgentExecutionTrace>>({});
  const [protocolOpen, setProtocolOpen] = useState(false);
  const handleTraceChange = useCallback((stopId: string, trace: AgentExecutionTrace) => {
    setAgentTraces((prev) => ({ ...prev, [stopId]: trace }));
  }, []);
  const handleWebFallbackDecisionChange = useCallback(
    (stopId: string, needKey: string, next: WebFallbackDecision) => {
      setWebFallbackDecisions((prev) => toggleWebFindingDecision(prev, stopId, needKey, next));
    },
    [],
  );

  // Keep stopVisits in sync with stops list (add default entries for new stops).
  function handleStopsChange(next: PlannerStop[]) {
    setStops(next);
    setStopVisits((prev) => {
      const updated: StopVisit[] = next.map((stop) => {
        const existing = prev.find((v) => v.stopId === stop.id);
        if (existing) return existing;
        const created = makeDefaultVisit(stop.id);
        const inherited = prev[0];
        return inherited ? { ...created, date: inherited.date, timeZone: inherited.timeZone } : created;
      });
      return updated;
    });
    setStaffReplies((prev) => prev.filter((r) => next.some((s) => s.id === r.stopId)));
    // Clear research results for removed stops
    setResearchResults((prev) => {
      const nextIds = new Set(next.map((s) => s.id));
      const updated: Record<string, StopResult> = {};
      for (const [id, result] of Object.entries(prev)) {
        if (nextIds.has(id)) updated[id] = result;
      }
      return updated;
    });
  }

  const handleStaffReplyAdd = useCallback((reply: StaffReplyLog) => {
    setStaffReplies((prev) => [...prev, reply]);
  }, []);
  const handleStaffReplyRemove = useCallback((replyId: string) => {
    setStaffReplies((prev) => prev.filter((r) => r.id !== replyId));
  }, []);

  useEffect(() => {
    setFurthestStep((prev) => (step > prev ? step : prev));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  function handleStartOver() {
    setStep(1);
    setFurthestStep(1);
    setArea('');
    setSearchLocation(null);
    setStops([]);
    setStopVisits([]);
    setNeeds(DEFAULT_NEEDS);
    setResearchResults({});
    setEmailDrafts([]);
    setStaffReplies([]);
    setWebFallbackDecisions({});
    setAgentTraces({});
  }

  // Decisions are derived from the CURRENT needs and visit windows, never stored, so editing
  // Step 3 after research updates Steps 4–6 immediately.
  const assessments = useMemo(
    () =>
      deriveAssessments({
        stops,
        stopVisits,
        needs,
        researchResults,
        staffReplies,
        evaluationTime: new Date().toISOString(),
      }),
    [stops, stopVisits, needs, researchResults, staffReplies],
  );

  const completedSteps = useMemo<Set<PlannerStep>>(() => {
    const done = new Set<PlannerStep>();
    // A step is complete only after the visitor has moved past it.
    for (const s of [1, 2, 3, 4, 5, 6] as PlannerStep[]) {
      if (furthestStep > s) done.add(s);
    }
    return done;
  }, [furthestStep]);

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
              <span className="brand-tagline">Check venue accessibility before you go</span>
            </div>
          </div>

          <div className="privacy-pill">
            <span aria-hidden="true">🔒</span>
            <span>
              <strong>Private by design</strong> · Requirements stay in your browser
            </span>
          </div>
        </div>
      </header>

      {/* Step nav */}
      <nav className="planner-step-nav" aria-label="Planner steps">
        <ol className="planner-step-list">
          {([1, 2, 3, 4, 5, 6] as PlannerStep[]).map((s) => (
            <li key={s} className={`planner-step-item${step === s ? ' planner-step-item--active' : ''}${completedSteps.has(s) ? ' planner-step-item--done' : ''}`}>
              <button
                type="button"
                className="planner-step-btn"
                aria-current={step === s ? 'step' : undefined}
                disabled={s > step && !completedSteps.has(s)}
                onClick={() => {
                  if (s <= step || completedSteps.has(s)) setStep(s);
                }}
              >
                <span className="planner-step-num" aria-hidden="true">
                  {completedSteps.has(s) && s !== step ? '✓' : s}
                </span>
                <span className="planner-step-label">{STEP_LABELS[s]}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <main id="main-content" tabIndex={-1} className="workspace">
        {step === 1 ? (
          <Step1Welcome
            area={area}
            onAreaChange={setArea}
            location={searchLocation}
            onLocationChange={setSearchLocation}
            onNext={() => setStep(2)}
            savedOutings={loadSavedOutings()}
            onRestore={(outing) => {
              setArea(outing.area);
              setStops(outing.stops);
              setStopVisits(outing.stopVisits);
              setNeeds(outing.needs);
              setResearchResults((outing.researchResults ?? {}) as Record<string, StopResult>);
              setEmailDrafts(outing.emailDrafts ?? []);
              setStaffReplies(parseStoredStaffReplies(outing.staffReplies));
              setStep(outing.researchResults && Object.keys(outing.researchResults).length > 0 ? 4 : 2);
            }}
          />
        ) : step === 2 ? (
          <Step2StopBuilder
            area={area}
            location={searchLocation}
            stops={stops}
            onStopsChange={handleStopsChange}
            onNext={() => setStep(3)}
            onBack={() => setStep(1)}
          />
        ) : step === 3 ? (
          <Step3DatesNeeds
            stops={stops}
            stopVisits={stopVisits}
            needs={needs}
            onStopVisitsChange={setStopVisits}
            onNeedsChange={setNeeds}
            onNext={() => setStep(4)}
            onBack={() => setStep(2)}
          />
        ) : step === 4 ? (
          <Step4ConsentResearch
            stops={stops}
            stopVisits={stopVisits}
            needs={needs}
            researchResults={researchResults}
            assessments={assessments}
            onResultsChange={setResearchResults}
            traces={agentTraces}
            onTraceChange={handleTraceChange}
            staffReplies={staffReplies}
            onStaffReplyAdd={handleStaffReplyAdd}
            onStaffReplyRemove={handleStaffReplyRemove}
            webFallbackDecisions={webFallbackDecisions}
            onWebFallbackDecisionChange={handleWebFallbackDecisionChange}
            onProtocolOpen={() => setProtocolOpen(true)}
            onNext={() => setStep(5)}
            onBack={() => setStep(3)}
          />
        ) : step === 5 ? (
          <Step5EmailDraft
            stops={stops}
            needs={needs}
            researchResults={researchResults}
            assessments={assessments}
            emailDrafts={emailDrafts}
            onEmailDraftsChange={setEmailDrafts}
            staffReplies={staffReplies}
            onStaffReplyAdd={handleStaffReplyAdd}
            onStaffReplyRemove={handleStaffReplyRemove}
            webFallbackDecisions={webFallbackDecisions}
            onNext={() => setStep(6)}
            onBack={() => setStep(4)}
          />
        ) : (
          <Step6SaveExport
            area={area}
            stops={stops}
            stopVisits={stopVisits}
            needs={needs}
            researchResults={researchResults}
            assessments={assessments}
            emailDrafts={emailDrafts}
            staffReplies={staffReplies}
            onStaffReplyAdd={handleStaffReplyAdd}
            onStaffReplyRemove={handleStaffReplyRemove}
            onBack={() => setStep(5)}
            onStartOver={handleStartOver}
            onRestore={(outing) => {
              setArea(outing.area);
              setStops(outing.stops);
              setStopVisits(outing.stopVisits);
              setNeeds(outing.needs);
              setResearchResults((outing.researchResults ?? {}) as Record<string, StopResult>);
              setEmailDrafts(outing.emailDrafts ?? []);
              setStaffReplies(parseStoredStaffReplies(outing.staffReplies));
              setStep(4);
            }}
          />
        )}
      </main>
      <ProtocolInspector
        open={protocolOpen}
        onClose={() => setProtocolOpen(false)}
        evidence={[]}
        traces={Object.values(agentTraces)}
      />
    </div>
  );
}
