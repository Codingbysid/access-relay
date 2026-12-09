export type RunState =
  | 'idle'
  | 'awaiting_consent'
  | 'loading'
  | 'running'
  | 'completed'
  | 'denied'
  | 'failed'
  | 'timed_out'
  | 'cancelled';

export type RunController = {
  start: () => { runId: string; signal: AbortSignal };
  setState: (runId: string, state: RunState) => void;
  state: (runId: string) => RunState | undefined;
  isActive: (runId: string) => boolean;
  cancel: (runId: string) => void;
  signal: (runId: string) => AbortSignal | undefined;
};

export function createRunController(createId: () => string = () => crypto.randomUUID()): RunController {
  const runs = new Map<string, { state: RunState; controller: AbortController }>();

  return {
    start() {
      const runId = createId();
      const controller = new AbortController();
      runs.set(runId, { state: 'idle', controller });
      return { runId, signal: controller.signal };
    },
    setState(runId, state) {
      const run = runs.get(runId);
      if (!run) return;
      if (run.state === 'cancelled') return;
      run.state = state;
    },
    state(runId) {
      return runs.get(runId)?.state;
    },
    isActive(runId) {
      const run = runs.get(runId);
      if (!run) return false;
      return !['cancelled', 'denied', 'failed', 'timed_out', 'completed'].includes(run.state);
    },
    cancel(runId) {
      const run = runs.get(runId);
      if (!run) return;
      run.state = 'cancelled';
      run.controller.abort(new DOMException('Run cancelled', 'AbortError'));
    },
    signal(runId) {
      return runs.get(runId)?.controller.signal;
    },
  };
}
