import type { StaffReplyLog } from '@accessrelay/contracts';
import type { PlannerNeed, PlannerStop, SavedOuting, StopEmailDraft, StopVisit } from '../types.js';

export const STORAGE_KEY = 'accessrelay-saved-outings';

/** Saved locally in this browser only; never uploaded. */
export function loadSavedOutings(): SavedOuting[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as SavedOuting[];
  } catch {
    return [];
  }
}

export function persistOuting(outing: SavedOuting): void {
  const existing = loadSavedOutings();
  const updated = [outing, ...existing.filter((item) => item.id !== outing.id)].slice(0, 20);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
}

export function removeOuting(id: string): void {
  const remaining = loadSavedOutings().filter((o) => o.id !== id);
  if (remaining.length === 0) {
    // Leave no empty key behind once the last saved outing is gone.
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
}

export function buildSavedOuting(input: {
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, unknown>;
  emailDrafts: StopEmailDraft[];
  staffReplies?: StaffReplyLog[];
}): SavedOuting {
  return {
    id: `outing-${Date.now().toString(36)}`,
    savedAt: new Date().toISOString(),
    area: input.area,
    stops: input.stops,
    stopVisits: input.stopVisits,
    needs: input.needs,
    researchResults: input.researchResults,
    emailDrafts: input.emailDrafts,
    ...(input.staffReplies && input.staffReplies.length > 0 ? { staffReplies: input.staffReplies } : {}),
  };
}
