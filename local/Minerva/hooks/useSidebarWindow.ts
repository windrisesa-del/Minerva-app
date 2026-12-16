"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import {
  clampPanelWidth,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "@/lib/panel-layout";

type Separator = "width" | "height" | "left" | "top";
type ResizeHandle = Separator | "corner";
type Handle = "move" | ResizeHandle;

interface Drag {
  pointerId: number;
  target: HTMLDivElement;
  handle: Handle;
  startX: number;
  startY: number;
  bounds: DOMRect;
  limits: ReturnType<typeof getLimits> | null;
  moved: boolean;
}

interface SizeRange {
  value: number;
  min: number;
  max: number;
}

const MIN_HEIGHT = 240;
const SNAP_DISTANCE = 32;
const WIDTH_PROPERTY = "--sidebar-width";
const HEIGHT_PROPERTY = "--sidebar-preferred-height";
const WIDTH_KEY = "pi-sidebar-width";
const HEIGHT_KEY = "pi-sidebar-height";

function moveWindow(panel: HTMLDivElement, left: number, top: number) {
  panel.style.setProperty("--sidebar-window-left", `${left}px`);
  panel.style.setProperty("--sidebar-window-top", `${top}px`);
}

function getLimits(panel: HTMLDivElement, bounds: DOMRect) {
  const viewportHeight = panel.parentElement?.clientHeight ?? window.innerHeight;
  const gap = Number.parseFloat(getComputedStyle(panel).getPropertyValue("--sidebar-float-gap"));
  const rightDocked = panel.dataset.sidebarDock === "right";
  const availableWidth = rightDocked
    ? bounds.right - gap
    : document.documentElement.clientWidth - gap - bounds.left;
  const maxHeight = Math.max(0, Math.floor(viewportHeight - gap - bounds.top));
  return {
    maxWidth: clampPanelWidth(availableWidth, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH),
    maxLeftWidth: clampPanelWidth(bounds.right - gap, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH),
    minHeight: Math.min(MIN_HEIGHT, maxHeight),
    maxHeight,
    maxTopHeight: Math.max(0, Math.floor(bounds.bottom - gap)),
    widthDirection: rightDocked ? -1 : 1,
  };
}

function isWidthHandle(handle: Separator) {
  return handle === "width" || handle === "left";
}

function applyResize(panel: HTMLDivElement, bounds: DOMRect, handle: ResizeHandle, width?: number, height?: number) {
  const left = handle === "left" && width !== undefined ? bounds.right - width : bounds.left;
  const top = handle === "top" && height !== undefined ? bounds.bottom - height : bounds.top;
  if (handle === "left" && Math.abs(left - bounds.left) >= 1) delete panel.dataset.sidebarDock;
  moveWindow(panel, left, top);
  if (width !== undefined) panel.style.setProperty(WIDTH_PROPERTY, `${width}px`);
  if (height !== undefined) panel.style.setProperty(HEIGHT_PROPERTY, `${height}px`);
}

function saveSize(panel: HTMLDivElement, handle: ResizeHandle) {
  const dimension = handle === "corner" ? "corner" : isWidthHandle(handle) ? "width" : "height";
  try {
    for (const [axis, property, key] of [
      ["width", WIDTH_PROPERTY, WIDTH_KEY],
      ["height", HEIGHT_PROPERTY, HEIGHT_KEY],
    ] as const) {
      if (dimension !== axis && dimension !== "corner") continue;
      const value = panel.style.getPropertyValue(property);
      if (value) window.localStorage.setItem(key, String(Number.parseFloat(value)));
      else window.localStorage.removeItem(key);
    }
  } catch {
    // The window can still be resized when storage is unavailable.
  }
}

export function useSidebarWindow(enabled: boolean, chatColumnRef: RefObject<HTMLDivElement | null>) {
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [sizes, setSizes] = useState<Partial<Record<Separator, SizeRange>>>({});

  function updateSizes(panel: HTMLDivElement) {
    const bounds = panel.getBoundingClientRect();
    const { maxWidth, maxLeftWidth, minHeight, maxHeight, maxTopHeight } = getLimits(panel, bounds);
    const width = Math.round(bounds.width);
    const height = Math.round(bounds.height);
    setSizes({
      width: { value: width, min: SIDEBAR_MIN_WIDTH, max: maxWidth },
      left: { value: width, min: SIDEBAR_MIN_WIDTH, max: maxLeftWidth },
      height: { value: height, min: minHeight, max: maxHeight },
      top: { value: height, min: Math.min(MIN_HEIGHT, maxTopHeight), max: maxTopHeight },
    });
  }

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    try {
      const rawWidth = window.localStorage.getItem(WIDTH_KEY);
      const width = Number.parseInt(rawWidth ?? "", 10);
      const height = Number.parseInt(window.localStorage.getItem(HEIGHT_KEY) ?? "", 10);
      if (Number.isFinite(width)) {
        panel.style.setProperty(WIDTH_PROPERTY, `${clampPanelWidth(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH)}px`);
      }
      if (height >= MIN_HEIGHT) panel.style.setProperty(HEIGHT_PROPERTY, `${height}px`);
    } catch {
      // Use the default dimensions if storage is unavailable.
    }
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !enabled) return;
    const onResize = () => updateSizes(panel);
    onResize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      panel.removeAttribute("data-sidebar-dragging");
      panel.removeAttribute("data-sidebar-resizing");
      if (drag.moved && drag.handle !== "move") saveSize(panel, drag.handle);
      if (drag.target.hasPointerCapture(drag.pointerId)) drag.target.releasePointerCapture(drag.pointerId);
    };
  }, [enabled]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const column = chatColumnRef.current;
    if (!enabled || !panel || !column) return;

    const updateWelcomeInsets = () => {
      const sidebar = panel.getBoundingClientRect();
      const chat = column.getBoundingClientRect();
      const spaceLeft = Math.max(0, sidebar.left - chat.left);
      const spaceRight = Math.max(0, chat.right - sidebar.right);
      // Preserve room for the composer when both panels crowd a narrow column.
      const maxInset = Math.max(0, chat.width - 160);
      const leftInset = spaceRight >= spaceLeft ? Math.min(maxInset, Math.max(0, chat.width - spaceRight)) : 0;
      const rightInset = spaceLeft > spaceRight ? Math.min(maxInset, Math.max(0, chat.width - spaceLeft)) : 0;
      column.style.setProperty("--welcome-sidebar-left", `${leftInset}px`);
      column.style.setProperty("--welcome-sidebar-right", `${rightInset}px`);
    };

    updateWelcomeInsets();
    const resizeObserver = new ResizeObserver(updateWelcomeInsets);
    resizeObserver.observe(panel);
    resizeObserver.observe(column);
    const positionObserver = new MutationObserver(updateWelcomeInsets);
    positionObserver.observe(panel, { attributes: true, attributeFilter: ["style", "data-sidebar-dock"] });
    return () => {
      resizeObserver.disconnect();
      positionObserver.disconnect();
      column.style.removeProperty("--welcome-sidebar-left");
      column.style.removeProperty("--welcome-sidebar-right");
    };
  }, [enabled, chatColumnRef]);

  function startDrag(event: PointerEvent<HTMLDivElement>, handle: Handle) {
    const panel = panelRef.current;
    if (!enabled || !panel || !event.isPrimary || event.button !== 0 || dragRef.current) return;
    if (handle === "move" && (event.target as Element).closest("button, a, input, select, textarea")) return;

    const target = event.currentTarget;
    const bounds = panel.getBoundingClientRect();
    target.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      target,
      handle,
      startX: event.clientX,
      startY: event.clientY,
      bounds,
      limits: handle === "move" ? null : getLimits(panel, bounds),
      moved: false,
    };
    if (handle === "move") {
      panel.setAttribute("data-sidebar-dragging", "");
    } else {
      event.preventDefault();
      panel.dataset.sidebarResizing = handle;
    }
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const panel = panelRef.current;
    if (!panel || drag?.pointerId !== event.pointerId) return;
    const { bounds, handle, limits } = drag;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && dx === 0 && dy === 0) return;
    drag.moved = true;

    if (handle === "move") {
      const left = bounds.left + dx;
      const rightDistance = document.documentElement.clientWidth - (left + bounds.width);
      if (left <= SNAP_DISTANCE) panel.dataset.sidebarDock = "left";
      else if (rightDistance <= SNAP_DISTANCE) panel.dataset.sidebarDock = "right";
      else delete panel.dataset.sidebarDock;
      moveWindow(panel, left, bounds.top + dy);
      return;
    }

    if (!limits) return;
    const width = handle === "left"
      ? clampPanelWidth(bounds.width - dx, SIDEBAR_MIN_WIDTH, limits.maxLeftWidth)
      : handle === "width" || handle === "corner"
        ? clampPanelWidth(bounds.width + dx * limits.widthDirection, SIDEBAR_MIN_WIDTH, limits.maxWidth)
        : undefined;
    const height = handle === "top"
      ? clampPanelWidth(bounds.height - dy, Math.min(MIN_HEIGHT, limits.maxTopHeight), limits.maxTopHeight)
      : handle === "height" || handle === "corner"
        ? clampPanelWidth(bounds.height + dy, limits.minHeight, limits.maxHeight)
        : undefined;
    applyResize(panel, bounds, handle, width, height);
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const panel = panelRef.current;
    if (!panel || drag?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    panel.removeAttribute("data-sidebar-dragging");
    panel.removeAttribute("data-sidebar-resizing");
    if (!drag.moved) return;

    const bounds = panel.getBoundingClientRect();
    moveWindow(panel, bounds.left, bounds.top);
    if (drag.handle !== "move") saveSize(panel, drag.handle);
    updateSizes(panel);
  }

  function onMoveKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const panel = panelRef.current;
    if (!enabled || !panel || event.target !== event.currentTarget) return;
    const { left, top } = panel.getBoundingClientRect();
    const step = event.shiftKey ? 48 : 16;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        delete panel.dataset.sidebarDock;
        moveWindow(panel, left + (event.key === "ArrowLeft" ? -step : step), top);
        break;
      case "ArrowUp":
      case "ArrowDown":
        moveWindow(panel, left, top + (event.key === "ArrowUp" ? -step : step));
        break;
      case "Home":
        delete panel.dataset.sidebarDock;
        panel.style.removeProperty("--sidebar-window-left");
        panel.style.removeProperty("--sidebar-window-top");
        break;
      default:
        return;
    }
    event.preventDefault();
    updateSizes(panel);
  }

  function resetSize(handle: ResizeHandle) {
    const panel = panelRef.current;
    if (!enabled || !panel) return;
    if (handle === "corner" || isWidthHandle(handle)) panel.style.removeProperty(WIDTH_PROPERTY);
    if (handle === "corner" || !isWidthHandle(handle)) panel.style.removeProperty(HEIGHT_PROPERTY);
    saveSize(panel, handle);
    updateSizes(panel);
  }

  function onResizeKeyDown(event: KeyboardEvent<HTMLDivElement>, handle: Separator) {
    const panel = panelRef.current;
    if (!enabled || !panel) return;
    if (event.key === "Enter") {
      event.preventDefault();
      resetSize(handle);
      return;
    }
    const bounds = panel.getBoundingClientRect();
    const limits = getLimits(panel, bounds);
    const horizontal = isWidthHandle(handle);
    const max = {
      width: limits.maxWidth, left: limits.maxLeftWidth, height: limits.maxHeight, top: limits.maxTopHeight,
    }[handle];
    const min = horizontal ? SIDEBAR_MIN_WIDTH : Math.min(MIN_HEIGHT, max);
    const direction = handle === "width" ? limits.widthDirection : handle === "height" ? 1 : -1;
    const step = (event.shiftKey ? 32 : 12) * direction;
    const forwardKey = horizontal ? "ArrowRight" : "ArrowDown";
    const backwardKey = horizontal ? "ArrowLeft" : "ArrowUp";
    let value: number;

    const dimension = horizontal ? bounds.width : bounds.height;
    if (event.key === forwardKey) value = dimension + step;
    else if (event.key === backwardKey) value = dimension - step;
    else if (event.key === "Home") value = min;
    else if (event.key === "End") value = max;
    else return;

    event.preventDefault();
    const size = clampPanelWidth(value, min, max);
    applyResize(panel, bounds, handle, horizontal ? size : undefined, horizontal ? undefined : size);
    saveSize(panel, handle);
    updateSizes(panel);
  }

  function pointerProps(handle: Handle) {
    return {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => startDrag(event, handle),
      onPointerMove: updateDrag,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
      onLostPointerCapture: finishDrag,
    };
  }

  function separatorProps(handle: Separator) {
    const range = sizes[handle];
    return {
      ...pointerProps(handle),
      role: "separator" as const,
      tabIndex: 0,
      "aria-orientation": isWidthHandle(handle) ? "vertical" as const : "horizontal" as const,
      "aria-valuenow": range?.value,
      "aria-valuemin": range?.min,
      "aria-valuemax": range?.max,
      "aria-valuetext": range && `${range.value} px`,
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => onResizeKeyDown(event, handle),
      onDoubleClick: () => resetSize(handle),
    };
  }

  return {
    panelRef,
    moveProps: { ...pointerProps("move"), onKeyDown: onMoveKeyDown },
    widthProps: separatorProps("width"),
    heightProps: separatorProps("height"),
    leftProps: separatorProps("left"),
    topProps: separatorProps("top"),
    cornerProps: { ...pointerProps("corner"), onDoubleClick: () => resetSize("corner") },
  };
}
