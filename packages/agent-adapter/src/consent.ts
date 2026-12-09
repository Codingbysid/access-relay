import type { PublicResearchTask } from './public-task.js';

export type ConsentRequest = {
  runId: string;
  task: PublicResearchTask;
};

export type ConsentDecision = {
  allowed: boolean;
  decidedAt: string;
};

export type ConsentGate = {
  /**
   * Must resolve before any peer manifest fetch, frame load, or preconnect.
   * Displays the exact origin and the full allowlisted payload (not a 140-char preview).
   */
  requestConsent: (request: ConsentRequest) => Promise<ConsentDecision>;
  wasDenied: (origin: string) => boolean;
};

export function createConsentGate(options: {
  prompt: (request: ConsentRequest) => Promise<boolean>;
  now: () => string;
}): ConsentGate {
  const denied = new Set<string>();

  return {
    async requestConsent(request) {
      const allowed = await options.prompt(request);
      const decidedAt = options.now();
      if (!allowed) denied.add(request.task.destinationOrigin);
      return { allowed, decidedAt };
    },
    wasDenied(origin) {
      return denied.has(origin);
    },
  };
}
