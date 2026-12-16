import type { CSSProperties, Ref } from "react";

export const TOP_BAR_ROW_HEIGHT = 44;
export const sessionTopBarRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  position: "relative",
  borderBottom: "none",
  height: `calc(${TOP_BAR_ROW_HEIGHT}px + env(safe-area-inset-top))`,
  paddingTop: "env(safe-area-inset-top)",
};

export function SessionTopBarTitle({ title, titleRef }: { title: string; titleRef?: Ref<HTMLHeadingElement> }) {
  return (
    <h1 ref={titleRef} className="minerva-topbar-title" title={title}>
      <span>{title}</span>
    </h1>
  );
}
