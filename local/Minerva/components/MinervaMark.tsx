/** Minerva brand mark: a warm four-point star with a smaller companion star. */
export function MinervaMark({ size = 30, className = "minerva-mark" }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path
        fill="var(--accent)"
        d="M14 5C15.44 15.56 15.44 15.56 26 17C15.44 18.44 15.44 18.44 14 29C12.56 18.44 12.56 18.44 2 17C12.56 15.56 12.56 15.56 14 5Z"
      />
      <path
        fill="var(--accent)"
        opacity="0.55"
        d="M26 2.4C26.43 5.57 26.43 5.57 29.6 6C26.43 6.43 26.43 6.43 26 9.6C25.57 6.43 25.57 6.43 22.4 6C25.57 5.57 25.57 5.57 26 2.4Z"
      />
    </svg>
  );
}
