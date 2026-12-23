"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { ChatWorkspaceDefinition } from "@/lib/workspace-area";

function measureRelativeBox(container: HTMLElement, target: HTMLElement) {
  let top = 0;
  let node: HTMLElement | null = target;
  while (node && node !== container) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  if (node !== container) {
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    return { top: targetRect.top - containerRect.top, height: targetRect.height };
  }
  return { top, height: target.offsetHeight };
}

export function WorkspaceSlidingList({
  workspace,
  className,
  activeKey,
  orderKey,
  open = true,
  children,
}: {
  workspace: ChatWorkspaceDefinition;
  className?: string;
  activeKey: string | null;
  orderKey: string;
  open?: boolean;
  children: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const hadActiveRef = useRef(false);
  const { slidingListBaseClass, slidingItemSelector } = workspace.policy;
  const indicatorYVar = workspace.indicatorYVar;
  const indicatorHVar = workspace.indicatorHVar;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !open) {
      if (list) {
        list.dataset.indicatorActive = "false";
        list.dataset.indicatorAnimated = "false";
      }
      hadActiveRef.current = false;
      return;
    }

    const active = list.querySelector<HTMLElement>(slidingItemSelector);
    if (!active) {
      list.dataset.indicatorActive = "false";
      list.dataset.indicatorAnimated = "false";
      hadActiveRef.current = false;
      return;
    }

    const { top, height } = measureRelativeBox(list, active);
    const shouldSlide = hadActiveRef.current;

    list.dataset.indicatorAnimated = shouldSlide ? "true" : "false";
    list.style.setProperty(indicatorYVar, `${top}px`);
    list.style.setProperty(indicatorHVar, `${height}px`);
    list.dataset.indicatorReady = "true";
    list.dataset.indicatorActive = "true";
    hadActiveRef.current = true;

    let frameId = 0;
    if (!shouldSlide) {
      frameId = window.requestAnimationFrame(() => {
        if (listRef.current === list && list.dataset.indicatorActive === "true") {
          list.dataset.indicatorAnimated = "true";
        }
      });
    }
    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
    };
  }, [activeKey, orderKey, open, slidingItemSelector, indicatorYVar, indicatorHVar]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver !== "function") return;
    let firstObservation = true;
    const observer = new ResizeObserver(() => {
      if (firstObservation) {
        firstObservation = false;
        return;
      }
      const active = list.querySelector<HTMLElement>(slidingItemSelector);
      if (!active) return;
      const { top, height } = measureRelativeBox(list, active);
      list.style.setProperty(indicatorYVar, `${top}px`);
      list.style.setProperty(indicatorHVar, `${height}px`);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [slidingItemSelector, indicatorYVar, indicatorHVar]);

  return (
    <div
      ref={listRef}
      className={className ? `${slidingListBaseClass} ${className}` : slidingListBaseClass}
    >
      {children}
    </div>
  );
}
