interface FindigoLogoProps {
  variant?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export function FindigoLogo({
  variant = 'light',
  size = 'md',
  showWordmark = true,
}: FindigoLogoProps) {
  const iconDims = size === 'sm' ? 'w-6 h-6' : size === 'lg' ? 'w-9 h-9' : 'w-7 h-7';
  const textSize = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-xl' : 'text-lg';
  const badgeBg = variant === 'dark' ? '#2E4156' : '#1A2D42';
  const badgeStroke = variant === 'dark' ? '#3B4D60' : '#2E4156';
  const ringStroke = variant === 'dark' ? '#D4D8DD' : '#C0C8CA';
  const arcStroke = variant === 'dark' ? '#AAB7B7' : '#AAB7B7';
  const pinFill = '#FFFFFF';
  const pinCore = variant === 'dark' ? '#2E4156' : '#1A2D42';
  const wordmarkColor = variant === 'dark' ? 'text-white' : 'text-[#1A2D42]';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${iconDims} shrink-0`}
        aria-hidden="true"
      >
        <rect
          x="0.75"
          y="0.75"
          width="34.5"
          height="34.5"
          rx="9"
          fill={badgeBg}
          stroke={badgeStroke}
          strokeWidth="1.5"
        />
        <path
          d="M16.5 8C12.0817 8 8.5 11.5817 8.5 16C8.5 20.4183 12.0817 24 16.5 24C18.5568 24 20.432 23.2239 21.8492 21.9497L26.2 26.3"
          stroke={ringStroke}
          strokeWidth="2.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M24.25 18.2C24.4143 17.4937 24.5 16.757 24.5 16C24.5 12.3514 22.0574 9.27245 18.72 8.31086"
          stroke={arcStroke}
          strokeWidth="2.35"
          strokeLinecap="round"
        />
        <path
          d="M16.5 11.5C14.7051 11.5 13.25 12.9253 13.25 14.6833C13.25 17.07 16.5 20.25 16.5 20.25C16.5 20.25 19.75 17.07 19.75 14.6833C19.75 12.9253 18.2949 11.5 16.5 11.5Z"
          fill={pinFill}
        />
        <circle cx="16.5" cy="14.65" r="1.35" fill={pinCore} />
      </svg>

      {showWordmark && (
        <span
          className={`font-display ${textSize} font-bold tracking-[0.03em] leading-none ${wordmarkColor}`}
        >
          FINDIGO
        </span>
      )}
    </span>
  );
}
