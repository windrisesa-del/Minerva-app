import type { ReactNode } from "react";

/** Keep content mounted so closing and interrupted transitions stay smooth. */
export function AnimatedCollapse({ open, id, children }: {
  open: boolean;
  id: string;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      className="minerva-collapse"
      data-open={open ? "true" : "false"}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="minerva-collapse-content">{children}</div>
    </div>
  );
}
