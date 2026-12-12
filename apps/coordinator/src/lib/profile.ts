import type { Requirement, RequirementProfile } from '@accessrelay/contracts';
import type { RequirementDraft } from '../types.js';
import {
  isValidCalendarDate,
  isValidTimeZone,
  zonedLocalToUtcIso,
} from './zoned-time.js';

export { isValidTimeZone } from './zoned-time.js';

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

const TZ_ALIASES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
};

export function canonicalTimeZone(zone: string): string {
  return TZ_ALIASES[zone] ?? zone;
}

const BASE_TIME_ZONES = [
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Asia/Kolkata',
  'Asia/Tokyo',
] as const;

export function getCommonTimeZones(): string[] {
  const zones: string[] = [...BASE_TIME_ZONES];
  try {
    const localZone = canonicalTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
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
  if (!isValidCalendarDate(visit.date)) {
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
  try {
    zonedLocalToUtcIso(visit.date, visit.startTime, visit.timeZone);
    zonedLocalToUtcIso(visit.date, visit.endTime, visit.timeZone);
  } catch {
    return 'Visit window is not a valid local civil time in the selected time zone.';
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
        ...(draft.facility ? { facility: draft.facility } : {}),
      });
    }
  }

  return {
    schemaVersion: '1.0',
    requirements,
    visit: {
      startsAt: zonedLocalToUtcIso(visit.date, visit.startTime, visit.timeZone),
      endsAt: zonedLocalToUtcIso(visit.date, visit.endTime, visit.timeZone),
      timeZone: visit.timeZone,
    },
  };
}
