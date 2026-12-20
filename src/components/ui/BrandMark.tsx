interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className = '' }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="32" height="32" rx="8" fill="#0F3D2E" />
      <circle cx="13.5" cy="16" r="6" stroke="#FFFFFF" strokeWidth="2.2" />
      <circle cx="18.5" cy="16" r="6" stroke="#86EFAC" strokeWidth="2.2" />
    </svg>
  );
}
