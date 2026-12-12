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
  const existing = loadSavedOutings();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(existing.filter((o) => o.id !== id)));
}

export function buildSavedOuting(input: {
  area: string;
  stops: PlannerStop[];
  stopVisits: StopVisit[];
  needs: PlannerNeed[];
  researchResults: Record<string, unknown>;
  emailDrafts: StopEmailDraft[];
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
  };
}
