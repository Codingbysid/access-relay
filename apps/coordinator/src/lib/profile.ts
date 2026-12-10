import type { Requirement, RequirementProfile } from '@accessrelay/contracts';
import type { RequirementDraft } from '../types.js';

export const DEFAULT_REQUIREMENT_DRAFTS: RequirementDraft[] = [
  { id: 'req-step', kind: 'step_free', required: true, enabled: true },
  { id: 'req-width', kind: 'min_clear_width_cm', required: true, value: 85, enabled: true },
  { id: 'req-toilet', kind: 'toilet_feature', required: true, feature: 'present', enabled: true },
  { id: 'req-grab', kind: 'toilet_feature', required: false, feature: 'grab_rails', enabled: false },
  {
    id: 'req-unassessed',
    kind: 'unassessed',
    required: false,
    text: 'Quiet room near galleries',
    enabled: false,
  },
];

const BASE_TIME_ZONES = [
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Asia/Kolkata',
  'Asia/Tokyo',
] as const;

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || !timeZone.trim()) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function getCommonTimeZones(): string[] {
  const zones: string[] = [...BASE_TIME_ZONES];
  try {
    const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (localZone && isValidTimeZone(localZone) && !zones.includes(localZone)) {
      zones.push(localZone);
    }
  } catch {
    // Fallback to base list when resolvedOptions is unavailable.
  }
  return zones;
}

export const COMMON_TIME_ZONES: readonly string[] = getCommonTimeZones();

export function todayLocalDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function validateVisitFields(visit: {
  date: string;
  startTime: string;
  endTime: string;
  timeZone: string;
}): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(visit.date) || Number.isNaN(Date.parse(`${visit.date}T00:00:00.000Z`))) {
    return 'Enter a valid visit date (YYYY-MM-DD).';
  }
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(visit.startTime)) {
    return 'Enter a valid start time (HH:MM).';
  }
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(visit.endTime)) {
    return 'Enter a valid end time (HH:MM).';
  }
  if (visit.endTime <= visit.startTime) {
    return 'End time must be after start time.';
  }
  if (!isValidTimeZone(visit.timeZone)) {
    return `Select a valid IANA time zone (received "${visit.timeZone}").`;
  }
  return null;
}

export function validateRequirementDrafts(drafts: RequirementDraft[]): string | null {
  for (const draft of drafts) {
    if (!draft.enabled) continue;
    if (draft.kind === 'min_clear_width_cm') {
      if (draft.value === undefined || !Number.isFinite(draft.value) || draft.value <= 0) {
        return 'Enter a positive clear doorway width in cm.';
      }
    }
  }
  return null;
}

export function buildProfile(
  drafts: RequirementDraft[],
  visit: { date: string; startTime: string; endTime: string; timeZone: string },
): RequirementProfile {
  const requirements: Requirement[] = [];
  for (const draft of drafts) {
    if (!draft.enabled) continue;
    if (draft.kind === 'step_free') {
      requirements.push({ id: draft.id, kind: 'step_free', required: draft.required });
    } else if (draft.kind === 'min_clear_width_cm') {
      requirements.push({
        id: draft.id,
        kind: 'min_clear_width_cm',
        value: draft.value ?? 85,
        required: draft.required,
      });
    } else if (draft.kind === 'toilet_feature') {
      requirements.push({
        id: draft.id,
        kind: 'toilet_feature',
        feature: draft.feature ?? 'present',
        required: draft.required,
      });
    } else {
      requirements.push({
        id: draft.id,
        kind: 'unassessed',
        text: draft.text?.trim() || 'Unspecified need',
        required: draft.required,
      });
    }
  }

  return {
    schemaVersion: '1.0',
    requirements,
    visit: {
      startsAt: `${visit.date}T${visit.startTime}:00.000Z`,
      endsAt: `${visit.date}T${visit.endTime}:00.000Z`,
      timeZone: visit.timeZone,
    },
  };
}
