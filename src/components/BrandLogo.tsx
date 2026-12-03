export function BrandLogo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="36" height="36" rx="8" fill="#4338CA" />
      <path
        d="M9.5 11.5L18 25.5L26.5 11.5"
        stroke="#FFFFFF"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18 25.5V16.5"
        stroke="#2DD4BF"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="9.5" cy="11.5" r="2.2" fill="#FFFFFF" />
      <circle cx="26.5" cy="11.5" r="2.2" fill="#FFFFFF" />
      <circle cx="18" cy="15.5" r="2.2" fill="#2DD4BF" />
      <circle cx="18" cy="25.5" r="2.2" fill="#FFFFFF" />
    </svg>
  );
}
