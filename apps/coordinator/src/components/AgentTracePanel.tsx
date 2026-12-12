import type { AgentExecutionTrace, AgentTraceEntry } from '../lib/agent-trace.js';

type Props = {
  traces: AgentExecutionTrace[];
  /** Heading level offset: sections inside a drawer use h4, inside the inspector h3. */
  headingLevel?: 3 | 4;
};

const STATUS_LABEL: Record<AgentTraceEntry['status'], string> = {
  running: 'running',
  ok: 'ok',
  error: 'error',
  cancelled: 'cancelled',
};

const KIND_LABEL: Record<AgentTraceEntry['kind'], string> = {
  path: 'path',
  agent: 'agent node',
  model_call: 'model call',
  tool: 'tool / action',
  peer_fetch: 'peer fetch',
  peer_call: 'peer network',
  peer_receipt: 'bridge receipt',
  raw_evidence: 'raw evidence',
  limit: 'limit',
  info: 'info',
};

function detailText(detail: AgentTraceEntry['detail']): string {
  if (!detail) return '';
  return Object.entries(detail)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) =>
      `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`,
    )
    .join(' · ');
}

function TraceBlock({ trace, headingLevel }: { trace: AgentExecutionTrace; headingLevel: 3 | 4 }) {
  const Heading = headingLevel === 3 ? 'h3' : 'h4';
  return (
    <article className="protocol-snapshot-card" data-testid="agent-execution-trace" data-path={trace.path}>
      <header>
        <Heading>{trace.scope}</Heading>
        <span className="source-type-badge">{trace.pathLabel}</span>
      </header>
      {trace.fallbackReason ? (
        <p className="caveat-item" role="note">
          Why not the agent graph: {trace.fallbackReason}
        </p>
      ) : null}
      <p className="meta-line tabular-nums">
        run {trace.runId} · {trace.startedAt} → {trace.finishedAt}
        {trace.limits
          ? ` · limits: ${trace.limits.maxAgentCalls} agent calls, ${trace.limits.maxModelCalls} model calls, ${trace.limits.maxRemoteCalls} partner calls, ${Math.round(trace.limits.deadlineMs / 1000)}s`
          : ''}
      </p>
      <ol aria-label={`Execution steps for ${trace.scope}`}>
        {trace.entries.map((entry) => (
          <li key={entry.id} style={{ marginLeft: `${Math.min(entry.depth, 6) * 12}px` }}>
            <strong>{KIND_LABEL[entry.kind]}</strong> {entry.label}{' '}
            <span className="stop-sub">
              [{STATUS_LABEL[entry.status]}
              {entry.durationMs !== undefined ? `, ${entry.durationMs} ms` : ''}
              {entry.origin ? `, ${entry.origin}` : ''}]
            </span>
            {detailText(entry.detail) ? (
              <div className="meta-line">{detailText(entry.detail)}</div>
            ) : null}
          </li>
        ))}
      </ol>
      {trace.rawEvidence.map((capture, index) => (
        <details key={`${capture.action}-${index}`}>
          <summary>
            Captured raw evidence: {capture.action} ({capture.bytes} bytes, {capture.status})
          </summary>
          <p className="meta-line">
            {capture.argsOverridden
              ? 'The browser replaced the model\u2019s arguments with the exact public values below.'
              : 'Arguments matched the exact public values.'}{' '}
            Sent: <code>{JSON.stringify(capture.sentArgs)}</code>
          </p>
          <pre>{JSON.stringify(capture.payload, null, 2)}</pre>
        </details>
      ))}
      {trace.attemptedGraph ? (
        <details>
          <summary>Failed agent graph attempt (kept for transparency)</summary>
          <TraceBlock trace={trace.attemptedGraph} headingLevel={headingLevel} />
        </details>
      ) : null}
    </article>
  );
}

export function AgentTracePanel({ traces, headingLevel = 4 }: Props) {
  if (traces.length === 0) {
    return <p className="sidebar-lede">No agent execution yet.</p>;
  }
  return (
    <div className="protocol-panel" data-testid="agent-trace-panel">
      {traces.map((trace) => (
        <TraceBlock key={`${trace.runId}-${trace.scope}`} trace={trace} headingLevel={headingLevel} />
      ))}
    </div>
  );
}
