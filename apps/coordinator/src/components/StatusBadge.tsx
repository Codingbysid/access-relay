import type { CheckStatus } from '@accessrelay/contracts';

const STATUS_META: Record<
  CheckStatus,
  { label: string; icon: string; className: string }
> = {
  meets: {
    label: 'Meets stated requirements',
    icon: '✓',
    className: 'badge badge--meets',
  },
  conflicts: {
    label: 'Conflicts with a requirement',
    icon: '✕',
    className: 'badge badge--conflicts',
  },
  unknown: {
    label: 'Needs confirmation',
    icon: '!',
    className: 'badge badge--unknown',
  },
};

export function StatusBadge({ status }: { status: CheckStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={meta.className} data-status={status}>
      <span aria-hidden="true" className="badge__icon">
        {meta.icon}
      </span>
      <span>{meta.label}</span>
    </span>
  );
}
