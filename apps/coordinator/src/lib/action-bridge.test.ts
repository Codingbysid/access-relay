import { describe, expect, it, vi } from 'vitest';
import { ActionBridgeClient } from './action-bridge.js';

describe('ActionBridgeClient.request abort handling', () => {
  it('rejects immediately when signal is already aborted', async () => {
    const client = new ActionBridgeClient('https://museum.example/bridge/action-bridge.html');
    const abort = new AbortController();
    abort.abort();

    await expect(client.request('execute', { name: 'get_access_snapshot' }, abort.signal)).rejects.toThrow(
      /cancelled/i,
    );
  });

  it('aborts an in-flight request immediately and disposes the bridge', async () => {
    const client = new ActionBridgeClient('https://museum.example/bridge/action-bridge.html');
    const channel = new MessageChannel();
    const disposeSpy = vi.spyOn(client, 'dispose');
    (client as unknown as { port: MessagePort }).port = channel.port1;

    const abort = new AbortController();
    const pending = client.request('execute', { name: 'get_access_snapshot' }, abort.signal);
    abort.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    channel.port1.close();
    channel.port2.close();
  });
});
