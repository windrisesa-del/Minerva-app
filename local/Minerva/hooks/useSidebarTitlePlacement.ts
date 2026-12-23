import { useLayoutEffect, type RefObject } from "react";

const TITLE_GAP = 12;
const TITLE_VERTICAL_CLEARANCE = 8;
const TITLE_SLIDE_MS = 240;

export function useSidebarTitlePlacement(
  sidebarRef: RefObject<HTMLDivElement | null>,
  titleRef: RefObject<HTMLHeadingElement | null>,
  enabled: boolean,
  titleText: string | null,
) {
  useLayoutEffect(() => {
    const sidebar = sidebarRef.current;
    const title = titleRef.current;
    const label = title?.firstElementChild;
    if (!enabled || !sidebar || !title || !label || !titleText) return;

    const titleTextRange = document.createRange();
    titleTextRange.selectNodeContents(label);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let slide: Animation | undefined;

    const update = () => {
      const panel = sidebar.getBoundingClientRect();
      const heading = title.getBoundingClientRect();
      const { paddingLeft, paddingRight } = getComputedStyle(title);
      const contentLeft = heading.left + Number.parseFloat(paddingLeft);
      const contentRight = heading.right - Number.parseFloat(paddingRight);
      const contentWidth = Math.max(0, contentRight - contentLeft);
      const defaultLeft = Number.parseFloat(getComputedStyle(sidebar).getPropertyValue("--sidebar-float-gap"));
      const leftMoved = Math.abs(panel.left - defaultLeft) >= 1;
      const coversTitleRow = panel.top < heading.bottom + TITLE_VERTICAL_CLEARANCE && panel.bottom > heading.top;
      let position = "left";
      let startInset = 0;
      let endInset = 0;

      if (coversTitleRow && panel.right > contentLeft && panel.left < contentRight) {
        const spaceToRight = Math.max(0, contentRight - panel.right - TITLE_GAP);
        const spaceToLeft = Math.max(0, panel.left - TITLE_GAP - contentLeft);
        const readableWidth = Math.min(titleTextRange.getBoundingClientRect().width, 96);
        if (!leftMoved || (spaceToLeft < readableWidth && spaceToRight > spaceToLeft)) {
          position = "beside";
          startInset = contentWidth - Math.min(contentWidth, spaceToRight);
        } else {
          endInset = contentWidth - Math.min(contentWidth, spaceToLeft);
        }
      }

      const returningLeft = position === "left" && title.dataset.sidebarTitlePosition === "beside";
      const slideFrom = returningLeft && !reducedMotion.matches ? label.getBoundingClientRect().left : null;
      if (position === "beside") slide?.cancel();

      title.dataset.sidebarTitlePosition = position;
      title.style.setProperty("--sidebar-title-start", `${startInset}px`);
      title.style.setProperty("--sidebar-title-end", `${endInset}px`);

      if (slideFrom !== null) {
        const offset = slideFrom - label.getBoundingClientRect().left;
        if (offset > 1) {
          slide = label.animate(
            [{ transform: `translateX(${offset}px)` }, { transform: "translateX(0)" }],
            { duration: TITLE_SLIDE_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" },
          );
        }
      }
    };

    update();
    const resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(sidebar);
    resizeObserver.observe(title);
    const positionObserver = new MutationObserver(update);
    positionObserver.observe(sidebar, { attributes: true, attributeFilter: ["style", "data-sidebar-dock"] });
    const stopSlideForReducedMotion = () => { if (reducedMotion.matches) slide?.cancel(); };
    reducedMotion.addEventListener("change", stopSlideForReducedMotion);
    return () => {
      resizeObserver.disconnect();
      positionObserver.disconnect();
      reducedMotion.removeEventListener("change", stopSlideForReducedMotion);
      slide?.cancel();
      delete title.dataset.sidebarTitlePosition;
      title.style.removeProperty("--sidebar-title-start");
      title.style.removeProperty("--sidebar-title-end");
    };
  }, [sidebarRef, titleRef, enabled, titleText]);
}
