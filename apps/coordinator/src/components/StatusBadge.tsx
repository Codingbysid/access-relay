import type { CheckStatus } from '@accessrelay/contracts';

const LABELS: Record<CheckStatus, string> = {
  meets: 'Meets stated requirements',
  conflicts: 'Conflicts with a requirement',
  unknown: 'Needs confirmation',
};

export function StatusBadge({ status }: { status: CheckStatus }) {
  return (
    <span className={`status status-${status}`} data-status={status}>
      {LABELS[status]}
    </span>
  );
}
