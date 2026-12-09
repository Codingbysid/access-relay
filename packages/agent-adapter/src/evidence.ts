import {
  validateAccessSnapshot,
  type AccessSnapshot,
} from '@accessrelay/contracts';

export type CapturedEvidence = {
  runId: string;
  action: string;
  origin: string;
  venueId: string;
  revision: number | null;
  capturedAt: string;
  snapshot: AccessSnapshot;
};

export type EvidenceStore = {
  captureActionResult: (input: {
    runId: string;
    action: string;
    origin: string;
    result: unknown;
    evaluationTime: string;
  }) => CapturedEvidence;
  list: (runId: string) => CapturedEvidence[];
  clear: (runId: string) => void;
};

export function createEvidenceStore(): EvidenceStore {
  const byRun = new Map<string, CapturedEvidence[]>();

  return {
    captureActionResult({ runId, action, origin, result, evaluationTime }) {
      const validated = validateAccessSnapshot(result);
      if (!validated.ok) {
        throw new Error(`Action result failed snapshot validation: ${validated.issues.join('; ')}`);
      }
      const snapshot = validated.value;
      const entry: CapturedEvidence = {
        runId,
        action,
        origin,
        venueId: snapshot.venueId,
        revision: snapshot.revision,
        capturedAt: evaluationTime,
        snapshot,
      };
      const list = byRun.get(runId) ?? [];
      list.push(entry);
      byRun.set(runId, list);
      return entry;
    },
    list(runId) {
      return [...(byRun.get(runId) ?? [])];
    },
    clear(runId) {
      byRun.delete(runId);
    },
  };
}
