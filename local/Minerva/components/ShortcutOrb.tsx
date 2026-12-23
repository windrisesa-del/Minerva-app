"use client";

import { Check as LucideCheck, ChevronLeft as LucideChevronLeft, Languages as LucideLanguages, LoaderCircle as LucideLoaderCircle, RotateCcwClock as LucideRotateCcwClock, Sun as LucideSun, WandSparkles as LucideWandSparkles, Workflow as LucideWorkflow, Wrench as LucideWrench, X as LucideX } from "lucide-react";
import { UiIcon } from "./UiIcon";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { ThemePreference } from "@/hooks/useTheme";
import type { ToolPreset, ToolPresetControl } from "@/lib/tool-presets";

const STORAGE_KEY = "pi-web:shortcut-orb";
const ORB_SIZE = 46;
const INLINE_ORB_SIZE = 32;
const DRAG_THRESHOLD = 6;
const EDGE_PAD = 8;

interface Choice {
  id: string;
  label: string;
  hint?: string;
}

interface Props {
  placement?: "floating" | "inline";
  themeLabel: string;
  themePreference: ThemePreference;
  themeOptions: Choice[];
  languageLabel: string;
  locale: string;
  locales: Choice[];
  toolsLabel: string;
  toolControl?: ToolPresetControl | null;
  toolOptions: Choice[];
  titleLabel: string;
  titleHint: string;
  titleDisabled: boolean;
  titleBusy: boolean;
  titleSuccess: boolean;
  titleError: boolean;
  historyLabel: string;
  historyHint: string;
  historyDisabled: boolean;
  showSessionActions?: boolean;
  contextActionLabel?: string;
  contextActionHint?: string;
  sessionRecordsLabel?: string;
  openLabel: string;
  closeLabel: string;
  onSetTheme: (preference: ThemePreference, origin: { x: number; y: number }) => void;
  onSetLocale: (locale: string) => void;
  onGenerateTitle: () => void;
  onViewHistory: () => void;
  onContextAction?: () => void;
  onOpenSessionRecords?: () => void;
}

type Submenu = "theme" | "language" | "tools" | null;
type Point = { left: number; top: number };

function ThemeGlyph() {
  return (
    <UiIcon icon={LucideSun} aria-hidden="true" width="15" height="15" />
  );
}

function LanguageGlyph() {
  return (
    <UiIcon icon={LucideLanguages} aria-hidden="true" width="15" height="15" />
  );
}

function TitleGlyph({ busy, success }: { busy: boolean; success: boolean }) {
  if (busy) {
    return (
      <UiIcon icon={LucideLoaderCircle} className="minerva-shortcut-spin" aria-hidden="true" width="15" height="15" />
    );
  }
  if (success) {
    return (
      <UiIcon icon={LucideCheck} aria-hidden="true" width="15" height="15" />
    );
  }
  return (
    <UiIcon icon={LucideWandSparkles} aria-hidden="true" width="15" height="15" />
  );
}

function HistoryGlyph() {
  return (
    <UiIcon icon={LucideRotateCcwClock} aria-hidden="true" width="15" height="15" />
  );
}

function ProcessGlyph() {
  return (
    <UiIcon icon={LucideWorkflow} aria-hidden="true" width="15" height="15" />
  );
}

const ITEM_STRIDE = 52;
const MENU_WIDTH = 216;
const FLYOUT_WIDTH = 156;
const FLYOUT_GAP = 8;

function shouldOpenEnd(left: number, parentWidth: number): boolean {
  if (parentWidth <= 0) return false;
  const need = FLYOUT_WIDTH + FLYOUT_GAP + EDGE_PAD;
  const menuLeft = left + ORB_SIZE - MENU_WIDTH;
  const spaceLeft = menuLeft;
  const spaceRight = parentWidth - (left + MENU_WIDTH);
  if (spaceLeft >= need) return false;
  if (spaceRight >= need) return true;
  return spaceRight > spaceLeft;
}

function SideChevron({ end }: { end: boolean }) {
  return (
    <UiIcon icon={LucideChevronLeft} className={`minerva-shortcut-chevron${end ? " is-end" : ""}`} aria-hidden="true" width="12" height="12" />
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readStoredPosition(): Point | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const left = (parsed as { left?: unknown }).left;
    const top = (parsed as { top?: unknown }).top;
    if (typeof left !== "number" || typeof top !== "number" || !Number.isFinite(left) || !Number.isFinite(top)) return null;
    return { left, top };
  } catch {
    return null;
  }
}

function writeStoredPosition(point: Point): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(point));
  } catch {
    // Browser storage is best-effort.
  }
}

function defaultPosition(parent: DOMRect): Point {
  const right = parent.width >= 768 ? 52 : 16;
  return {
    left: Math.max(EDGE_PAD, parent.width - right - ORB_SIZE),
    top: Math.max(EDGE_PAD, parent.height * 0.62 - ORB_SIZE / 2),
  };
}

function clampToParent(point: Point, parent: DOMRect): Point {
  return {
    left: clamp(point.left, EDGE_PAD, Math.max(EDGE_PAD, parent.width - ORB_SIZE - EDGE_PAD)),
    top: clamp(point.top, EDGE_PAD, Math.max(EDGE_PAD, parent.height - ORB_SIZE - EDGE_PAD)),
  };
}

export function ShortcutOrb({
  placement = "floating",
  themeLabel,
  themePreference,
  themeOptions,
  languageLabel,
  locale,
  locales,
  toolsLabel,
  toolControl,
  toolOptions,
  titleLabel,
  titleHint,
  titleDisabled,
  titleBusy,
  titleSuccess,
  titleError,
  historyLabel,
  historyHint,
  historyDisabled,
  showSessionActions = true,
  contextActionLabel,
  contextActionHint,
  sessionRecordsLabel,
  openLabel,
  closeLabel,
  onSetTheme,
  onSetLocale,
  onGenerateTitle,
  onViewHistory,
  onContextAction,
  onOpenSessionRecords,
}: Props) {
  const inline = placement === "inline";
  const [open, setOpen] = useState(false);
  const [submenu, setSubmenu] = useState<Submenu>(null);
  const [position, setPosition] = useState<Point | null>(null);
  const [parentWidth, setParentWidth] = useState(0);
  const [parentHeight, setParentHeight] = useState(0);
  const [dragging, setDragging] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    moved: boolean;
  } | null>(null);

  const positioningParent = useCallback(() => {
    const root = rootRef.current;
    return inline ? root?.closest(".minerva-chat-welcome, .minerva-chat") : root?.offsetParent;
  }, [inline]);

  const parentRect = useCallback(() => positioningParent()?.getBoundingClientRect() ?? null, [positioningParent]);

  const updatePlacement = useCallback(() => {
    const parent = parentRect();
    const root = rootRef.current;
    if (!parent || !root || parent.width <= ORB_SIZE || parent.height <= ORB_SIZE) return;
    setParentWidth(parent.width);
    setParentHeight(parent.height);
    if (inline) {
      const anchor = root.getBoundingClientRect();
      setPosition({ left: anchor.left - parent.left, top: anchor.top - parent.top });
    } else {
      setPosition((current) => clampToParent(current ?? readStoredPosition() ?? defaultPosition(parent), parent));
    }
  }, [inline, parentRect]);

  useLayoutEffect(() => {
    const parent = positioningParent();
    if (!parent) return;
    updatePlacement();
    const observer = new ResizeObserver(updatePlacement);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [positioningParent, updatePlacement]);

  useEffect(() => {
    if (!open) setSubmenu(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const panel = rootRef.current?.querySelector(submenu ? ".minerva-shortcut-flyout" : ".minerva-shortcut-menu");
    panel?.querySelector<HTMLButtonElement>(submenu ? '[role="menuitemradio"]' : "button:not(:disabled)")?.focus({ preventScroll: true });
  }, [open, submenu]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.composedPath().includes(root)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (submenu) setSubmenu(null);
      else {
        setOpen(false);
        rootRef.current?.querySelector<HTMLButtonElement>(".minerva-shortcut-orb")?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, submenu]);

  const toggleSubmenu = (next: Submenu) => {
    setSubmenu((current) => current === next ? null : next);
  };

  const handleOrbPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (inline || event.button !== 0) return;
    const parent = parentRect();
    if (!parent || position === null) return;
    event.preventDefault();
    const orbEl = event.currentTarget;
    orbEl.focus({ preventScroll: true });
    const drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: position.left,
      originTop: position.top,
      moved: false,
    };
    dragRef.current = drag;
    try {
      orbEl.setPointerCapture(event.pointerId);
    } catch {
      // Untrusted or unsupported capture still allows window-level tracking.
    }

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== drag.pointerId) return;
      const nextParent = parentRect();
      if (!nextParent) return;
      const dx = moveEvent.clientX - drag.startX;
      const dy = moveEvent.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!drag.moved) {
        drag.moved = true;
        setDragging(true);
        setOpen(false);
      }
      setPosition(clampToParent({
        left: drag.originLeft + dx,
        top: drag.originTop + dy,
      }, nextParent));
    };

    const handleUp = (upEvent: PointerEvent | MouseEvent) => {
      if ("pointerId" in upEvent && upEvent.pointerId !== drag.pointerId) return;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      window.removeEventListener("mouseup", handleUp);
      dragRef.current = null;
      if ("pointerId" in upEvent && orbEl.hasPointerCapture?.(upEvent.pointerId)) {
        try {
          orbEl.releasePointerCapture(upEvent.pointerId);
        } catch {
          // Capture may already have been released.
        }
      }
      if (drag.moved || upEvent.type === "pointercancel") {
        setDragging(false);
        setPosition((current) => {
          if (current) writeStoredPosition(current);
          return current;
        });
        return;
      }
      setOpen((current) => !current);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    window.addEventListener("mouseup", handleUp);
  };

  const themeHint = themeOptions.find((option) => option.id === themePreference)?.label ?? themePreference;
  const languageHint = locales.find((option) => option.id === locale)?.label ?? locale;
  const orbSize = inline ? INLINE_ORB_SIZE : ORB_SIZE;
  const flyoutEnd = inline || Boolean(position && shouldOpenEnd(position.left, parentWidth));
  const hasSessionRecords = Boolean(sessionRecordsLabel && onOpenSessionRecords);
  const menuHeight = (2 + (toolControl ? 1 : 0) + (showSessionActions ? 2 : 0)
    + (hasSessionRecords ? 1 : 0) + (contextActionLabel && onContextAction ? 1 : 0)) * ITEM_STRIDE + 14;
  const spaceAbove = (position?.top ?? 0) - EDGE_PAD - 12;
  const spaceBelow = parentHeight - (position?.top ?? 0) - orbSize - EDGE_PAD - 12;
  const openBelow = spaceAbove < menuHeight && spaceBelow > spaceAbove;
  const compact = inline || parentWidth < MENU_WIDTH + FLYOUT_WIDTH + FLYOUT_GAP + EDGE_PAD * 2;
  const panelMinLeft = EDGE_PAD + (!compact && !flyoutEnd ? FLYOUT_WIDTH + FLYOUT_GAP : 0);
  const panelMaxLeft = parentWidth - MENU_WIDTH - EDGE_PAD - (!compact && flyoutEnd ? FLYOUT_WIDTH + FLYOUT_GAP : 0);
  const panelLeft = position ? clamp(flyoutEnd ? position.left : position.left + ORB_SIZE - MENU_WIDTH, panelMinLeft, Math.max(panelMinLeft, panelMaxLeft)) - position.left : undefined;
  const flyoutChoices = submenu === "theme" ? themeOptions : submenu === "language" ? locales : submenu === "tools" ? toolOptions : [];
  const flyoutSelected = submenu === "theme" ? themePreference : submenu === "tools" ? toolControl?.preset : locale;
  const submenuLabel = submenu === "theme" ? themeLabel : submenu === "tools" ? toolsLabel : languageLabel;
  const toolHint = toolOptions.find((option) => option.id === toolControl?.preset)?.label ?? toolControl?.preset;
  const panelHeight = Math.min(menuHeight, Math.max(52, openBelow ? spaceBelow : spaceAbove));
  const panelTop = openBelow ? (position?.top ?? 0) + orbSize + 12 : (position?.top ?? 0) - 12 - panelHeight;
  const flyoutHeight = Math.min(flyoutChoices.length * 40 + 12, Math.max(52, parentHeight - EDGE_PAD * 2));
  const flyoutTop = clamp(submenu === "theme" ? 0 : submenu === "tools" ? ITEM_STRIDE * 2 : ITEM_STRIDE, EDGE_PAD - panelTop, Math.max(EDGE_PAD - panelTop, parentHeight - EDGE_PAD - panelTop - flyoutHeight));
  const panelStyle = {
    left: panelLeft,
    right: "auto",
    "--shortcut-panel-max-height": `${Math.max(52, openBelow ? spaceBelow : spaceAbove)}px`,
  } as CSSProperties;

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const panel = (event.target as HTMLElement).closest('[role="menu"]');
    const buttons = Array.from(panel?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []).filter((button) => button.getClientRects().length > 0);
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: true });
  };

  return (
    <div
      ref={rootRef}
      className={`minerva-shortcut${inline ? " is-inline" : ""}${open ? " is-open" : ""}${dragging ? " is-dragging" : ""}`}
      style={!inline && position ? { left: position.left, top: position.top, right: "auto", bottom: "auto" } : undefined}
    >
      {open && (
        <div className={`minerva-shortcut-panels${flyoutEnd ? " is-end" : ""}${openBelow ? " is-below" : ""}${compact ? " is-compact" : ""}${submenu ? " has-submenu" : ""}`} style={panelStyle} onKeyDown={handleMenuKeyDown}>
          <div id={menuId} className="minerva-shortcut-menu" role="menu" aria-label={openLabel} hidden={compact && Boolean(submenu)}>
            <button
              type="button"
              role="menuitem"
              className={`minerva-shortcut-item${submenu === "theme" ? " is-expanded" : ""}`}
              aria-expanded={submenu === "theme"}
              aria-haspopup="menu"
              title={themeLabel}
              onClick={() => toggleSubmenu("theme")}
            >
              <span className="minerva-shortcut-icon"><ThemeGlyph /></span>
              <span className="minerva-shortcut-copy">
                <span className="minerva-shortcut-label">{themeLabel}</span>
                {themeHint !== themeLabel && <span className="minerva-shortcut-hint">{themeHint}</span>}
              </span>
              <SideChevron end={flyoutEnd} />
            </button>
            <button
              type="button"
              role="menuitem"
              className={`minerva-shortcut-item${submenu === "language" ? " is-expanded" : ""}`}
              aria-expanded={submenu === "language"}
              aria-haspopup="menu"
              title={languageLabel}
              onClick={() => toggleSubmenu("language")}
            >
              <span className="minerva-shortcut-icon"><LanguageGlyph /></span>
              <span className="minerva-shortcut-copy">
                <span className="minerva-shortcut-label">{languageLabel}</span>
                {languageHint !== languageLabel && <span className="minerva-shortcut-hint">{languageHint}</span>}
              </span>
              <SideChevron end={flyoutEnd} />
            </button>
            {toolControl && (
              <button
                type="button"
                role="menuitem"
                className={`minerva-shortcut-item${submenu === "tools" ? " is-expanded" : ""}`}
                aria-expanded={submenu === "tools"}
                aria-haspopup="menu"
                disabled={toolControl.disabled}
                onClick={() => toggleSubmenu("tools")}
              >
                <span className="minerva-shortcut-icon"><UiIcon icon={LucideWrench} aria-hidden="true" width="15" height="15" /></span>
                <span className="minerva-shortcut-copy">
                  <span className="minerva-shortcut-label">{toolsLabel}</span>
                  <span className="minerva-shortcut-hint">{toolHint}</span>
                </span>
                <SideChevron end={flyoutEnd} />
              </button>
            )}
            {showSessionActions && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className={`minerva-shortcut-item${titleError ? " is-error" : ""}${titleSuccess ? " is-success" : ""}`}
                  title={titleHint}
                  disabled={titleDisabled}
                  onClick={onGenerateTitle}
                >
                  <span className="minerva-shortcut-icon"><TitleGlyph busy={titleBusy} success={titleSuccess} /></span>
                  <span className="minerva-shortcut-copy">
                    <span className="minerva-shortcut-label">{titleLabel}</span>
                    {titleHint !== titleLabel && <span className="minerva-shortcut-hint">{titleHint}</span>}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="minerva-shortcut-item"
                  title={historyHint}
                  disabled={historyDisabled}
                  onClick={() => {
                    onViewHistory();
                    setOpen(false);
                  }}
                >
                  <span className="minerva-shortcut-icon"><HistoryGlyph /></span>
                  <span className="minerva-shortcut-copy">
                    <span className="minerva-shortcut-label">{historyLabel}</span>
                    {historyHint !== historyLabel && <span className="minerva-shortcut-hint">{historyHint}</span>}
                  </span>
                </button>
              </>
            )}
            {hasSessionRecords && (
              <button type="button" role="menuitem" className="minerva-shortcut-item" aria-haspopup="dialog" onClick={() => {
                rootRef.current?.querySelector<HTMLButtonElement>(".minerva-shortcut-orb")?.focus({ preventScroll: true });
                setOpen(false);
                onOpenSessionRecords?.();
              }}>
                <span className="minerva-shortcut-icon"><HistoryGlyph /></span>
                <span className="minerva-shortcut-copy"><span className="minerva-shortcut-label">{sessionRecordsLabel}</span></span>
              </button>
            )}
            {contextActionLabel && onContextAction && (
              <button
                type="button"
                role="menuitem"
                className="minerva-shortcut-item"
                title={contextActionHint ?? contextActionLabel}
                onClick={() => {
                  onContextAction();
                  setOpen(false);
                }}
              >
                <span className="minerva-shortcut-icon"><ProcessGlyph /></span>
                <span className="minerva-shortcut-copy">
                  <span className="minerva-shortcut-label">{contextActionLabel}</span>
                  {contextActionHint && contextActionHint !== contextActionLabel && <span className="minerva-shortcut-hint">{contextActionHint}</span>}
                </span>
              </button>
            )}
          </div>
          {submenu && (
            <div
              className="minerva-shortcut-options minerva-shortcut-flyout"
              role="menu"
              aria-label={submenuLabel}
              style={{ top: compact ? 0 : flyoutTop, maxHeight: compact ? undefined : parentHeight - EDGE_PAD * 2 }}
            >
              <button type="button" role="menuitem" className="minerva-shortcut-back" onClick={() => setSubmenu(null)}>
                <UiIcon icon={LucideChevronLeft} aria-hidden="true" width="14" height="14" />
                <span>{submenuLabel}</span>
              </button>
              {flyoutChoices.map((option) => {
                const selected = option.id === flyoutSelected;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    disabled={submenu === "tools" && toolControl?.disabled}
                    title={option.hint ?? option.label}
                    className={`minerva-shortcut-option${selected ? " is-selected" : ""}`}
                    onClick={(event) => {
                      if (submenu === "theme") {
                        const rect = event.currentTarget.getBoundingClientRect();
                        onSetTheme(option.id as ThemePreference, {
                          x: rect.left + rect.width / 2,
                          y: rect.top + rect.height / 2,
                        });
                      } else if (submenu === "tools") {
                        if (toolControl && !toolControl.disabled && !selected) void toolControl.onChange(option.id as ToolPreset);
                      } else {
                        onSetLocale(option.id);
                      }
                      setSubmenu(null);
                    }}
                  >
                    <span>{option.label}</span>
                    {selected && <UiIcon icon={LucideCheck} aria-hidden="true" width="14" height="14" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      <button
        type="button"
        className="minerva-shortcut-orb"
        title={open ? closeLabel : openLabel}
        aria-label={open ? closeLabel : openLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        onPointerDown={handleOrbPointerDown}
        onClick={(event) => {
          if (!inline && event.detail !== 0) return;
          if (inline) updatePlacement();
          setOpen((current) => !current);
        }}
      >
        <span className="minerva-shortcut-emblem" aria-hidden="true">
          <svg width="20" height="20" viewBox="-12 -12 24 24">
            <path fill="var(--accent)" d="M0 -11C1.32 -1.32 1.32 -1.32 11 0C1.32 1.32 1.32 1.32 0 11C-1.32 1.32 -1.32 1.32 -11 0C-1.32 -1.32 -1.32 -1.32 0 -11Z" />
          </svg>
        </span>
        <span className="minerva-shortcut-close" aria-hidden="true">
          <UiIcon icon={LucideX} width="18" height="18" />
        </span>
      </button>
    </div>
  );
}
