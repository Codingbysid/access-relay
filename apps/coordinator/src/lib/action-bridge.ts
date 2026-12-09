/** Minimal nsdeploy-actions-v1 bridge client (read path). */

const PROTOCOL = 'nsdeploy-actions-v1';

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanup?: () => void;
};

export class ActionBridgeClient {
  private readonly url: string;
  private readonly brand: string | undefined;
  private port: MessagePort | null = null;
  private frame: HTMLIFrameElement | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private handshakeCleanup: (() => void) | null = null;
  private rejectHandshake: ((error: Error) => void) | null = null;

  constructor(url: string, brand?: string) {
    this.url = url;
    this.brand = brand;
  }

  async connect(signal?: AbortSignal): Promise<void> {
    if (this.port) return;
    const origin = new URL(this.url).origin;
    let peer: WindowProxy | null = null;

    const ready = new Promise<void>((resolve, reject) => {
      this.rejectHandshake = reject;
      const receive = (event: MessageEvent) => {
        if (event.source !== peer || event.origin !== origin) return;
        if (event.data?.protocol !== PROTOCOL || event.data?.type !== 'ready') return;
        const channel = new MessageChannel();
        this.port = channel.port1;
        this.port.onmessage = ({ data }) => {
          const entry = this.pending.get(data?.id);
          if (!entry) return;
          this.pending.delete(data.id);
          clearTimeout(entry.timer);
          entry.cleanup?.();
          if (data.ok) entry.resolve(data.value);
          else entry.reject(new Error(String(data.error || 'Action failed')));
        };
        peer?.postMessage({ protocol: PROTOCOL, type: 'connect' }, origin, [channel.port2]);
        this.handshakeCleanup?.();
        this.rejectHandshake = null;
        resolve();
      };
      const timer = setTimeout(() => {
        this.handshakeCleanup?.();
        reject(
          new Error(
            'Action bridge unavailable. Check framing policy, callerOrigins and login; no action was sent.',
          ),
        );
      }, 10000);
      const onAbort = () => {
        this.handshakeCleanup?.();
        reject(new DOMException('Action was cancelled.', 'AbortError'));
      };
      this.handshakeCleanup = () => {
        clearTimeout(timer);
        window.removeEventListener('message', receive);
        signal?.removeEventListener('abort', onAbort);
      };
      window.addEventListener('message', receive);
      signal?.addEventListener('abort', onAbort, { once: true });
    });

    ready.catch(() => {});
    try {
      this.frame = document.createElement('iframe');
      this.frame.hidden = true;
      this.frame.title = this.brand ? `${this.brand} action bridge` : 'Site action bridge';
      this.frame.sandbox.add('allow-scripts', 'allow-same-origin');
      this.frame.src = this.url;
      document.body.append(this.frame);
      peer = this.frame.contentWindow;
      await ready;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  request(
    type: string,
    payload: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Action was cancelled.', 'AbortError'));
    }
    if (!this.port) return Promise.reject(new Error('Action bridge is not connected.'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        clearTimeout(entry.timer);
        entry.cleanup?.();
        this.dispose();
        reject(new DOMException('Action was cancelled.', 'AbortError'));
      };
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };
      const timer = setTimeout(() => {
        this.pending.delete(id);
        cleanup();
        reject(new Error('Action response timed out; outcome unknown.'));
      }, type === 'execute' ? 180000 : 15000);
      this.pending.set(id, { resolve, reject, timer, cleanup });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.port?.postMessage({ ...structuredClone(payload), id, type });
    });
  }

  dispose(): void {
    this.rejectHandshake?.(new Error('Action bridge closed.'));
    this.rejectHandshake = null;
    this.handshakeCleanup?.();
    this.handshakeCleanup = null;
    this.port?.close();
    this.port = null;
    this.frame?.remove();
    this.frame = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.cleanup?.();
      entry.reject(new Error('Action bridge closed; outcome unknown.'));
    }
    this.pending.clear();
  }
}
