interface ConfidenceMeterProps {
  score: number;
  classification?: string;
  compact?: boolean;
  dark?: boolean;
}

export function ConfidenceMeter({
  score,
  classification,
  compact = false,
  dark = false,
}: ConfidenceMeterProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const barColor =
    clamped >= 85
      ? 'bg-[#438C78]'
      : clamped >= 70
        ? 'bg-[#638AAE]'
        : clamped >= 50
          ? 'bg-[#D5A65B]'
          : 'bg-[#AAB7B7]';

  const textColor = dark
    ? clamped >= 85
      ? 'text-[#86C9B6]'
      : clamped >= 70
        ? 'text-[#A5C4E0]'
        : clamped >= 50
          ? 'text-[#E7C281]'
          : 'text-[#C0C8CA]'
    : clamped >= 85
      ? 'text-[#296354]'
      : clamped >= 70
        ? 'text-[#2E4E6E]'
        : clamped >= 50
          ? 'text-[#7B591E]'
          : 'text-[#64717D]';

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className={`text-xs ${dark ? 'text-[#C0C8CA]' : 'text-[#64717D]'}`}>
          {classification ?? 'Match Confidence'}
        </span>
        <span className={`font-num tabular-nums font-semibold ${compact ? 'text-sm' : 'text-base'} ${textColor}`}>
          {clamped}%
        </span>
      </div>
      <div
        className={`w-full h-2 rounded-full overflow-hidden border ${
          dark ? 'bg-[#1A2D42] border-[#3B4D60]' : 'bg-[#D4D8DD]/75 border-[#C5CDD1]'
        }`}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
