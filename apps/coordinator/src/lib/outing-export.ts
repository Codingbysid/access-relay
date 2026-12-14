/**
 * Outing exports (JSON + TXT). Pure functions so privacy behaviour is unit-tested.
 *
 * - Full exports contain the visitor's personal requirements and say so.
 * - Redacted exports contain NO personal needs: no need list, no per-need verdicts, no visit
 *   times, no free-text notes, and only generic questions derived from published coverage.
 * - Internal ids (need-step, MISSING_EVIDENCE…) are replaced with human-readable labels.
 */
import type { EvidenceClaim, EvidenceProperty, StaffReplyLog, WebsiteFetchStatus } from '@accessrelay/contracts';
import { hoursForVisitDay } from './opening-hours.js';
import {
  needLabel,
  propertyLabel,
  reasonPlainEnglish,
  sourceLabel,
  STAFF_REPLY_BADGE,
  STAFF_REPLY_DISCLAIMER,
  statusLabel,
} from './need-labels.js';
import type { StopAssessmentView } from './stop-assessment.js';
import type { PlannerNeed, PlannerStop, StopVisit } from '../types.js';

export type ExportStopResult =
  | {
      status: 'success';
      record: { claims: EvidenceClaim[]; fetchStatus?: WebsiteFetchStatus };
      contactEmail: string | null;
      warnings?: string[];
    }
  | { status: 'error'; error: string }
  | { status: 'idle' | 'loading' };

export type ExportInput = {
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, ExportStopResult | undefined>;
  assessments: Record<string, StopAssessmentView | undefined>;
  /** Replies the visitor logged locally. Included in full exports only, never in redacted ones. */
  staffReplies?: StaffReplyLog[];
  exportedAt: string;
  /** Strip every personal requirement from the output. */
  redact: boolean;
};

export type VenueQuestion = { question: string; basis: string };

export const PERSONAL_EXPORT_WARNING =
  'This file contains your personal access requirements (including any doorway measurement and free-text notes) and the verdict for each. Only share it with people you trust. Use “Export redacted” to share without them.';

const GENERIC_QUESTIONS: Array<{ property: EvidenceProperty; question: string }> = [
  { property: 'step_free_entrance', question: 'Is there a step-free route from the street to the entrance and to the areas I plan to visit?' },
  { property: 'clear_width_cm', question: 'What is the minimum clear width of the doorways and corridors on that route?' },
  { property: 'accessible_toilet', question: 'Is there a wheelchair-accessible toilet, and where is it?' },
  { property: 'lift_state', question: 'If a lift is needed, is it working on the day of my visit?' },
  { property: 'accessible_parking', question: 'Is there accessible parking, and how far is it from the entrance?' },
];

function questionForNeed(need: PlannerNeed, visit: StopVisit | undefined): string | null {
  switch (need.kind) {
    case 'step_free':
      return 'Is there a step-free route from the street to the entrance and to the areas I plan to visit?';
    case 'min_clear_width_cm':
      return need.value
        ? `Is the clear width of every doorway and corridor on my route at least ${need.value} cm?`
        : 'What is the clear width of the doorways and corridors on my route?';
    case 'toilet':
      return need.feature === 'grab_rails'
        ? 'Does the accessible toilet have grab rails?'
        : 'Is there a wheelchair-accessible toilet, and where is it?';
    case 'lift':
      return visit
        ? `Is the lift working on ${visit.date}?`
        : 'Is the lift working on the day of my visit?';
    case 'parking':
      return 'Is there wheelchair-accessible parking, and how far is it from the entrance?';
    case 'ramp':
      return 'Is there a ramp as an alternative to steps?';
    case 'unassessed':
      return need.text?.trim() ? `Can you help with this: ${need.text.trim()}` : null;
    default:
      return null;
  }
}

/** Questions the visitor should put to venue staff. Redacted mode never derives them from needs. */
export function questionsForStop(
  stop: PlannerStop,
  input: Pick<ExportInput, 'needs' | 'stopVisits' | 'researchResults' | 'assessments' | 'redact'>,
): VenueQuestion[] {
  const result = input.researchResults[stop.id];
  if (!result || result.status !== 'success') return [];
  const visit = input.stopVisits.find((v) => v.stopId === stop.id);

  if (input.redact) {
    const covered = new Set(
      result.record.claims
        .filter((c) => c.state === 'known' && c.verificationState !== 'listing_flag')
        .map((c) => c.property),
    );
    return GENERIC_QUESTIONS.filter((q) => !covered.has(q.property)).map((q) => ({
      question: q.question,
      basis: `No published ${propertyLabel(q.property).toLowerCase()} information was found.`,
    }));
  }

  const view = input.assessments[stop.id];
  if (!view) return [];
  const out: VenueQuestion[] = [];
  const seen = new Set<string>();
  for (const check of view.assessment.checks) {
    if (check.status === 'meets') continue;
    const need = input.needs.find((n) => n.id === check.requirementId);
    if (!need) continue;
    const question = questionForNeed(need, visit);
    if (!question || seen.has(question)) continue;
    seen.add(question);
    out.push({ question, basis: reasonPlainEnglish(check, need, view.claims, view.fetchStatus) });
  }
  return out;
}

/** Claims behind a stop's verdict: researched claims plus (full exports only) logged staff replies. */
function claimsFor(
  result: Extract<ExportStopResult, { status: 'success' }>,
  view: StopAssessmentView | undefined,
  redact: boolean,
): EvidenceClaim[] {
  return redact || !view ? result.record.claims : view.claims;
}

function claimKind(c: EvidenceClaim): string {
  if (c.sourceType === 'staff_reply_logged_by_user') {
    return `${STAFF_REPLY_BADGE} — typed in by you; not received or verified by AccessRelay`;
  }
  return c.verificationState === 'listing_flag' ? 'Listing flag (not a measurement)' : 'Published statement';
}

function exportedClaims(claims: readonly EvidenceClaim[]) {
  return claims
    .filter((c) => c.state === 'known')
    .map((c) => ({
      feature: propertyLabel(c.property),
      value: c.value,
      source: sourceLabel(c.sourceType),
      sourceUrl: c.sourceUrl,
      quote: c.supportingQuote || null,
      retrievedAt: c.retrievedAt,
      ...(c.sourceType === 'staff_reply_logged_by_user' ? { replyDate: c.observedOrPublishedAt } : {}),
      kind: claimKind(c),
    }));
}

function staffRepliesForExport(
  stop: PlannerStop,
  replies: readonly StaffReplyLog[] | undefined,
) {
  return (replies ?? [])
    .filter((r) => r.stopId === stop.id)
    .map((r) => ({
      source: STAFF_REPLY_BADGE,
      replyDate: r.replyDate,
      loggedAt: r.loggedAt,
      pastedExcerpt: r.excerpt,
      confirmedFacts: Object.entries(r.facts).map(([property, value]) => ({
        feature: propertyLabel(property as EvidenceProperty),
        value,
      })),
    }));
}

export function buildExportJson(input: ExportInput): unknown {
  const warnings = [
    'Travel between venues is not checked.',
    'Accessibility information was retrieved from public venue websites and has not been independently verified.',
    'Email drafts were not sent automatically.',
    STAFF_REPLY_DISCLAIMER,
  ];
  if (input.redact) {
    warnings.push('Redacted export: personal access requirements, per-need verdicts and visit times are not included.');
    warnings.push('Redacted export: staff replies you logged locally are not included.');
  } else {
    warnings.push(PERSONAL_EXPORT_WARNING);
  }

  return {
    schemaVersion: 'accessrelay-outing-export/2',
    exportedAt: input.exportedAt,
    redacted: input.redact,
    warnings,
    area: input.area,
    stops: input.stops.map((stop) => {
      const result = input.researchResults[stop.id];
      const view = input.assessments[stop.id];
      const visit = input.stopVisits.find((v) => v.stopId === stop.id);
      const success = result?.status === 'success' ? result : null;
      const base = {
        label: stop.label,
        address: stop.address ?? null,
        officialWebsiteUrl: stop.officialWebsiteUrl ?? null,
        researchStatus: result?.status ?? 'idle',
        websiteFetchStatus: success ? (success.record.fetchStatus ?? 'ok') : null,
        contactEmail: success?.contactEmail ?? null,
        publishedFindings: success ? exportedClaims(claimsFor(success, view, input.redact)) : [],
        actionableQuestionsToAskVenueStaff: questionsForStop(stop, input),
      };
      if (input.redact) return base;
      const hours = visit ? hoursForVisitDay(stop.openingHours, visit.date, visit.timeZone) : null;
      return {
        ...base,
        visit: visit
          ? { date: visit.date, startTime: visit.startTime, endTime: visit.endTime, timeZone: visit.timeZone }
          : null,
        openingHoursOnVisitDay: hours,
        overallAssessment: view ? statusLabel(view.assessment.status) : null,
        staffReplies: staffRepliesForExport(stop, input.staffReplies),
        needsRefresh: view?.needsRefresh ?? false,
        caveats: view?.assessment.caveats ?? [],
        perNeed:
          view && success
            ? view.assessment.checks.map((check) => {
                const need = input.needs.find((n) => n.id === check.requirementId);
                const claim = claimsFor(success, view, false)[check.claimIndices[0] ?? -1];
                return {
                  need: need ? needLabel(need) : 'Requirement',
                  verdict: statusLabel(check.status),
                  explanation: need ? reasonPlainEnglish(check, need, view.claims, view.fetchStatus) : null,
                  quote: claim?.supportingQuote || null,
                  sourceUrl: claim?.sourceUrl ?? null,
                };
              })
            : [],
      };
    }),
    ...(input.redact
      ? {}
      : {
          yourRequirements: input.needs
            .filter((n) => n.level !== 'unknown')
            .map((n) => ({
              need: needLabel(n),
              importance: n.level === 'required' ? 'Required' : 'Preference',
              widthCm: n.kind === 'min_clear_width_cm' ? (n.value ?? null) : undefined,
              note: n.kind === 'unassessed' ? (n.text?.trim() || null) : undefined,
            })),
        }),
  };
}

export function buildExportTxt(input: ExportInput): string {
  const lines: string[] = [
    'AccessRelay Outing Report',
    `Exported: ${input.exportedAt}`,
    `Area: ${input.area}`,
    input.redact
      ? 'Redacted: personal access requirements, per-need verdicts and visit times are NOT included.'
      : 'Contains your personal access requirements. Share with care.',
    '',
    'WARNINGS:',
    '- Travel between venues is not checked.',
    '- Accessibility information has not been independently verified.',
    `- ${STAFF_REPLY_DISCLAIMER}`,
    '',
    'STOPS:',
  ];

  input.stops.forEach((stop, idx) => {
    const result = input.researchResults[stop.id];
    const view = input.assessments[stop.id];
    const visit = input.stopVisits.find((v) => v.stopId === stop.id);
    lines.push(`\n${idx + 1}. ${stop.label}`);
    if (stop.address) lines.push(`   Address: ${stop.address}`);
    if (!input.redact && visit) {
      lines.push(`   Visit: ${visit.date} ${visit.startTime}–${visit.endTime} ${visit.timeZone}`);
      const hours = hoursForVisitDay(stop.openingHours, visit.date, visit.timeZone);
      if (hours) lines.push(`   Hours: ${hours}`);
    }
    if (result?.status === 'success') {
      if (!input.redact && view) {
        lines.push(`   Overall: ${statusLabel(view.assessment.status)}`);
        if (view.needsRefresh) lines.push(`   Note: research may be out of date — ${view.staleReasons.join(' ')}`);
      }
      if (result.record.fetchStatus && result.record.fetchStatus !== 'ok') {
        lines.push(
          result.record.fetchStatus === 'blocked_by_site'
            ? '   Website: blocks automated access checks — nothing was read from it.'
            : '   Website: could not be reached automatically — nothing was read from it.',
        );
      }
      if (result.contactEmail) lines.push(`   Contact: ${result.contactEmail}`);
      if (!input.redact && view) {
        lines.push('   Your needs:');
        view.assessment.checks.forEach((check) => {
          const need = input.needs.find((n) => n.id === check.requirementId);
          const claim = claimsFor(result, view, false)[check.claimIndices[0] ?? -1];
          lines.push(`   - ${need ? needLabel(need) : 'Requirement'}: ${statusLabel(check.status)}`);
          if (need) lines.push(`     ${reasonPlainEnglish(check, need, view.claims, view.fetchStatus)}`);
          if (claim?.supportingQuote) lines.push(`     Quote: “${claim.supportingQuote}”`);
          if (claim?.sourceUrl) lines.push(`     Source: ${claim.sourceUrl}`);
        });
      }
      const claims = exportedClaims(claimsFor(result, view, input.redact));
      if (claims.length > 0) {
        lines.push('   Published findings:');
        claims.forEach((c) => {
          const quote = c.quote ? ` “${c.quote}”` : '';
          lines.push(`   - ${c.feature}: ${c.value === true ? 'yes' : c.value === false ? 'no' : String(c.value)} (${c.source}; ${c.kind})${quote}`);
          lines.push(`     ${c.sourceUrl}`);
        });
      }
      if (!input.redact) {
        const replies = staffRepliesForExport(stop, input.staffReplies);
        if (replies.length > 0) {
          lines.push(`   Staff replies you logged (${STAFF_REPLY_BADGE}):`);
          replies.forEach((r) => {
            lines.push(`   - Reply dated ${r.replyDate} (logged ${r.loggedAt})`);
            r.confirmedFacts.forEach((f) =>
              lines.push(`     ${f.feature}: ${f.value === true ? 'yes' : f.value === false ? 'no' : `${String(f.value)} cm`}`),
            );
            lines.push(`     Pasted excerpt: “${r.pastedExcerpt}”`);
          });
          lines.push(`   (${STAFF_REPLY_DISCLAIMER})`);
        }
      }
      const questions = questionsForStop(stop, input);
      lines.push('   Actionable Questions to Ask Venue Staff:');
      if (questions.length === 0) {
        lines.push('   - None outstanding from the published information.');
      } else {
        questions.forEach((q, i) => {
          lines.push(`   ${i + 1}. ${q.question}`);
          lines.push(`      Why: ${q.basis}`);
        });
      }
      if (!input.redact && view && view.assessment.caveats.length > 0) {
        lines.push('   Unresolved:');
        view.assessment.caveats.forEach((c) => lines.push(`   - ${c}`));
      }
    } else if (result?.status === 'error') {
      lines.push(`   Research failed: ${result.error}`);
    } else {
      lines.push('   Not researched');
    }
  });

  if (!input.redact) {
    const needs = input.needs.filter((n) => n.level !== 'unknown');
    if (needs.length > 0) {
      lines.push('', 'YOUR REQUIREMENTS:');
      needs.forEach((n) => {
        const extra =
          n.kind === 'min_clear_width_cm' && n.value ? ` (${n.value} cm)` : n.kind === 'unassessed' && n.text?.trim() ? `: ${n.text.trim()}` : '';
        lines.push(`- ${needLabel(n)}${extra} — ${n.level === 'required' ? 'Required' : 'Preference'}`);
      });
    }
  }
  return lines.join('\n');
}
