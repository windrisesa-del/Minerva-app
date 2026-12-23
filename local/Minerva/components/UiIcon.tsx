import type { LucideIcon, LucideProps } from "lucide-react";

interface UiIconProps extends LucideProps {
  icon: LucideIcon;
}

/** Shared sizing and decorative semantics for the application's Lucide icons. */
export function UiIcon({ icon: Icon, className, ...props }: UiIconProps) {
  return (
    <Icon
      strokeWidth={1.8}
      aria-hidden="true"
      focusable="false"
      {...props}
      className={["minerva-ui-icon", className].filter(Boolean).join(" ")}
    />
  );
}
