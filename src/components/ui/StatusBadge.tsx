import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Eye,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface StatusBadgeProps {
  status: string;
  tone?: 'slate' | 'success' | 'warning' | 'error' | 'info' | 'neutral';
  variant?: 'light' | 'dark';
}

const LABELS: Record<string, { label: string; tone: NonNullable<StatusBadgeProps['tone']> }> = {
  LOST: { label: 'Lost · Active', tone: 'warning' },
  FOUND: { label: 'FOUND', tone: 'success' },
  OWNER_ARCHIVE: { label: 'Owner Archive', tone: 'neutral' },
  ARCHIVED: { label: 'Archived', tone: 'neutral' },
  lost: { label: 'Lost Report', tone: 'warning' },
  found: { label: 'Found Report', tone: 'info' },
  active: { label: 'Lost · Active', tone: 'warning' },
  investigating: { label: 'Investigating', tone: 'slate' },
  matched: { label: 'Match Found', tone: 'info' },
  recovered: { label: 'Item Found ✓', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
  flagged: { label: 'Flagged', tone: 'error' },
  duplicate_merged: { label: 'Merged', tone: 'neutral' },
  pending: { label: 'Pending', tone: 'warning' },
  verifying: { label: 'Verifying', tone: 'info' },
  verified: { label: 'Verified', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'error' },
  additional_information_required: { label: 'More Info Needed', tone: 'warning' },
  review_required: { label: 'Review Required', tone: 'warning' },
  provisionally_verified: { label: 'Provisionally Verified', tone: 'slate' },
  confirmed_by_human: { label: 'Confirmed by Human', tone: 'success' },
  with_finder: { label: 'With Finder', tone: 'info' },
  security_desk: { label: 'Security Desk', tone: 'success' },
  authorized_office: { label: 'Authorized Office', tone: 'success' },
  other_safe_custody: { label: 'Safe Custody', tone: 'info' },
  owner_seeking: { label: 'Owner Seeking', tone: 'warning' },
};

export function formatStatusLabel(status: string): string {
  return (
    LABELS[status]?.label ??
    status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

export function StatusIndicator({ status, tone, variant = 'light' }: StatusBadgeProps) {
  const mapped = LABELS[status] ?? {
    label: formatStatusLabel(status),
    tone: tone ?? 'neutral',
  };
  const activeTone = tone ?? mapped.tone;

  const badgeStyle =
    variant === 'dark'
      ? activeTone === 'success'
        ? 'bg-[#438C78]/25 text-[#9EE0CC] border-[#438C78]/50'
        : activeTone === 'warning'
          ? 'bg-[#D5A65B]/20 text-[#F2D196] border-[#D5A65B]/45'
          : activeTone === 'error'
            ? 'bg-[#C86D72]/25 text-[#F4B6B9] border-[#C86D72]/45'
            : activeTone === 'info'
              ? 'bg-[#638AAE]/25 text-[#BDD8F0] border-[#638AAE]/45'
              : 'bg-[#1A2D42] text-[#D4D8DD] border-[#3B4D60]'
      : activeTone === 'success'
        ? 'bg-[#438C78]/12 text-[#296354] border-[#438C78]/45'
        : activeTone === 'slate'
          ? 'bg-[#2E4156]/10 text-[#1A2D42] border-[#2E4156]/30'
          : activeTone === 'warning'
            ? 'bg-[#D5A65B]/16 text-[#7B591E] border-[#D5A65B]/55'
            : activeTone === 'error'
              ? 'bg-[#C86D72]/14 text-[#8B353B] border-[#C86D72]/50'
              : activeTone === 'info'
                ? 'bg-[#638AAE]/14 text-[#2E4E6E] border-[#638AAE]/45'
                : 'bg-[#D4D8DD]/70 text-[#64717D] border-[#C5CDD1]';

  const Icon =
    status === 'ARCHIVED' || status === 'OWNER_ARCHIVE'
      ? Archive
      : activeTone === 'success'
        ? CheckCircle2
        : activeTone === 'warning'
          ? Clock
          : activeTone === 'error'
            ? XCircle
            : activeTone === 'slate'
              ? ShieldCheck
              : activeTone === 'info'
                ? Eye
                : AlertTriangle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[8px] border text-xs font-medium whitespace-nowrap shrink-0 ${badgeStyle}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{mapped.label}</span>
    </span>
  );
}
