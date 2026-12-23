"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, useId, type CSSProperties, type RefObject } from "react";
import ReactMarkdown, { type Options as ReactMarkdownOptions } from "react-markdown";
import rehypeKatex from "rehype-katex";
import type { Parser, Processor } from "unified";
import { ChevronRight, ListTree, MessageSquare, Search, X } from "lucide-react";
import { UiIcon } from "./UiIcon";
import {
  markdownPreviewRemarkPlugins,
  normalizeDisplayMath,
} from "@/lib/markdown";
import { splitFinalAssistantBlocks } from "@/lib/message-display";
import type { AgentMessage, AssistantMessage, TextContent, UserMessage } from "@/lib/types";
import styles from "./ChatMinimap.module.css";
import { useI18n } from "@/hooks/useI18n";
import { createOutlineHoverIntent, layoutOutlineMarkers, nearestOutlineMarker, outlineContentHeight, outlineDotGeometry, outlineMarkerBounds, outlineMatches, outlineMorphState, outlinePreviewTop, outlineProximity, outlineSnippet, OUTLINE_SCROLL_TOP } from "@/lib/chat-outline";

interface Props {
  messages: AgentMessage[];
  streamingMessage: Partial<AgentMessage> | null;
  scrollContainer: RefObject<HTMLDivElement | null>;
  messageRefs: RefObject<(HTMLDivElement | null)[]>;
  onRevealHistory: () => void;
  hasEarlierMessages?: boolean;
  onLoadEarlier?: () => Promise<void>;
}

const MINIMAP_WIDTH = 36;
const PREVIEW_HIDE_DELAY = 180;
const NAVIGATION_ACTIVE_LOCK_MS = 1600;

interface AssistantPreview {
  markdown: string;
  element: HTMLDivElement | null;
}

interface TurnInfo {
  userMessage: UserMessage;
  assistantPreviews: AssistantPreview[];
  scrollTop: number | null;
  element: HTMLDivElement | null;
}

interface NodeInfo {
  id: string;
  targetTurn: TurnInfo;
  index: number;
}

interface DotMorph { value: number; from: number; target: number; started: number }

function paintDotGeometry(element: HTMLElement, phase: number) {
  const shape = outlineDotGeometry(phase);
  element.style.setProperty("--dot-width", `${shape.width}px`);
  element.style.setProperty("--dot-height", `${shape.height}px`);
}

function getUserPreview(message: UserMessage): string {
  if (typeof message.content === "string") return message.content.trim();
  return message.content
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function getAssistantAnswerMarkdown(message: AgentMessage | Partial<AgentMessage>): string {
  if (message.role !== "assistant") return "";
  const { answerBlocks } = splitFinalAssistantBlocks(message as AssistantMessage);
  return answerBlocks
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("\n\n")
    .trim();
}

function PreviewHeading({
  level,
  children,
  headingIndex,
  onClick,
}: {
  level: 1 | 2 | 3;
  children: React.ReactNode;
  headingIndex: number | null;
  onClick?: (headingIndex: number) => void;
}) {
  return (
    <button
      type="button"
      className={styles.heading}
      data-level={level}
      data-preview-heading-index={headingIndex ?? undefined}
      disabled={headingIndex === null || !onClick}
      onClick={(event) => {
        event.stopPropagation();
        if (headingIndex !== null) onClick?.(headingIndex);
      }}
    >
      {children}
    </button>
  );
}

interface PreviewAstNode {
  value?: string;
  children?: PreviewAstNode[];
  type?: string;
  depth?: number;
  data?: {
    hProperties?: Record<string, unknown>;
  };
}

const previewParseCache = new Map<string, ReturnType<Parser>>();
let previewCacheCharacters = 0;

function remarkCachedPreviewParse(this: Processor) {
  const parse = this.parser;
  if (!parse) return;
  this.parser = (value, file) => {
    const cached = previewParseCache.get(value);
    if (cached) {
      previewParseCache.delete(value); previewParseCache.set(value, cached);
      return structuredClone(cached);
    }
    const tree = parse(value, file);
    // Keep an untouched, bounded AST: downstream plugins attach jump indices and trim it.
    if (value.length <= 64_000) {
      previewParseCache.set(value, structuredClone(tree));
      previewCacheCharacters += value.length;
      while (previewParseCache.size > 12 || previewCacheCharacters > 256_000) {
        const oldest = previewParseCache.keys().next().value;
        if (oldest === undefined) break;
        previewCacheCharacters -= oldest.length; previewParseCache.delete(oldest);
      }
    }
    return tree;
  };
}

function remarkPreviewOutline() {
  return (tree: { children?: PreviewAstNode[] }) => {
    if (!Array.isArray(tree.children)) return;
    const headings = tree.children.filter((node) => (
      node.type === "heading" && typeof node.depth === "number" && node.depth <= 3
    ));
    if (headings.length > 0) {
      let headingIndex = 0;
      const indexHeadings = (nodes: PreviewAstNode[]) => nodes.forEach((node) => {
        if (node.type === "heading" && (node.depth ?? 7) <= 3) {
          node.data = { ...node.data, hProperties: { ...node.data?.hProperties, "data-preview-heading-index": headingIndex++ } };
        }
        if (node.children) indexHeadings(node.children);
      });
      indexHeadings(tree.children);
      const topLevels = headings.filter((node) => (node.depth ?? 0) <= 2);
      tree.children = topLevels.length ? topLevels : headings;
      return;
    }
    const firstParagraph = tree.children.find((node) => node.type === "paragraph");
    const firstContent = tree.children.find((node) => node.type !== "thematicBreak");
    const text = (node: PreviewAstNode): string => node.value ?? node.children?.map(text).join(" ") ?? "";
    tree.children = firstParagraph ? [firstParagraph] : firstContent
      ? [{ type: "paragraph", children: [{ type: "text", value: text(firstContent) }] }] : [];
  };
}

const previewRemarkPlugins = [
  remarkCachedPreviewParse,
  ...(markdownPreviewRemarkPlugins ?? []),
  remarkPreviewOutline,
];
const previewRehypePlugins: ReactMarkdownOptions["rehypePlugins"] = [
  [rehypeKatex, { throwOnError: false, strict: false }],
];

function getPreviewHeadingIndex(node: unknown): number | null {
  const properties = (node as { properties?: Record<string, unknown> } | undefined)?.properties;
  const value = properties?.dataPreviewHeadingIndex ?? properties?.["data-preview-heading-index"];
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

export const AssistantOutline = memo(function AssistantOutline({
  markdown,
  onHeadingClick,
  onAnswerClick,
}: {
  markdown: string;
  onHeadingClick?: (headingIndex: number) => void;
  onAnswerClick?: () => void;
}) {
  const normalizedMarkdown = useMemo(() => normalizeDisplayMath(markdown), [markdown]);
  if (!markdown) return null;
  return (
    <div className={styles.outline}>
      <ReactMarkdown
        remarkPlugins={previewRemarkPlugins}
        rehypePlugins={previewRehypePlugins}
        components={{
          h1: ({ children, node }) => <PreviewHeading level={1} headingIndex={getPreviewHeadingIndex(node)} onClick={onHeadingClick}>{children}</PreviewHeading>,
          h2: ({ children, node }) => <PreviewHeading level={2} headingIndex={getPreviewHeadingIndex(node)} onClick={onHeadingClick}>{children}</PreviewHeading>,
          h3: ({ children, node }) => <PreviewHeading level={3} headingIndex={getPreviewHeadingIndex(node)} onClick={onHeadingClick}>{children}</PreviewHeading>,
          h4: () => null,
          h5: () => null,
          h6: () => null,
          p: ({ children }) => (
            <button
              type="button"
              className={styles.paragraph}
              onClick={onAnswerClick}
            >
              <span className={styles.paragraphText}>{children}</span>
            </button>
          ),
          blockquote: () => null,
          ul: () => null,
          ol: () => null,
          pre: () => null,
          table: () => null,
          hr: () => null,
          a: ({ children }) => <>{children}</>,
          code: ({ children }) => <>{children}</>,
        }}
      >
        {normalizedMarkdown}
      </ReactMarkdown>
    </div>
  );
});

type Panel = { kind: "turn"; id: string; top: number } | { kind: "directory" } | null;
type Destination = { id: string; target: "user" | "assistant" | "heading"; assistantIndex?: number; headingIndex?: number };

export function ChatMinimap({ messages, streamingMessage, scrollContainer, messageRefs, onRevealHistory, hasEarlierMessages, onLoadEarlier }: Props) {
  const { t } = useI18n();
  const panelId = useId();
  const [visible, setVisible] = useState(false);
  const [nodes, setNodes] = useState<NodeInfo[]>([]);
  const [height, setHeight] = useState(600);
  const [outlineScrollTop, setOutlineScrollTop] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const markerViewportRef = useRef<HTMLDivElement>(null);
  const directoryButtonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const nodesRef = useRef<NodeInfo[]>([]);
  const panelRef = useRef<Panel>(null);
  panelRef.current = panel;
  const messageIdsRef = useRef(new WeakMap<object, string>());
  const nextIdRef = useRef(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<Destination | null>(null);
  const activeLockRef = useRef<{ id: string; until: number } | null>(null);
  const measureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightCleanupRef = useRef<(() => void) | null>(null);
  const lensFrameRef = useRef<number | null>(null);
  const pointerTopRef = useRef<number | null>(null);
  const geometryRef = useRef<{ top: number; width: number } | null>(null);
  const markerElementsRef = useRef(new Map<string, HTMLButtonElement>());
  const lensValuesRef = useRef(new Map<string, number>());
  const lensTopRef = useRef<number | null>(null);
  const shapeFrameRef = useRef<number | null>(null);
  const dotMorphsRef = useRef(new Map<string, DotMorph>());
  const reducedMotionRef = useRef(false);
  const markers = useMemo(() => layoutOutlineMarkers(nodes.length, height), [nodes.length, height]);
  const contentHeight = outlineContentHeight(markers, height);
  const markersRef = useRef(markers);
  markersRef.current = markers;
  const heightRef = useRef(height);
  heightRef.current = contentHeight;
  const allMessages = useMemo(() => streamingMessage ? [...messages, streamingMessage] : messages, [messages, streamingMessage]);
  const messagesRef = useRef(allMessages);
  messagesRef.current = allMessages;

  const hoverIntent = useMemo(() => createOutlineHoverIntent((target) => {
    if (panelRef.current?.kind === "directory") return;
    panelRef.current = { kind: "turn", ...target };
    setPanel(panelRef.current);
  }, () => panelRef.current?.kind === "turn" ? panelRef.current.id : null), []);
  const cancelShow = useCallback(() => hoverIntent.cancel(), [hoverIntent]);
  const cancelHide = useCallback(() => {
    if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  }, []);
  const stepDotMorphs = useCallback((now: number) => {
    shapeFrameRef.current = null;
    let unfinished = false;
    for (const [key, morph] of dotMorphsRef.current) {
      const element = markerElementsRef.current.get(key);
      if (!element) { dotMorphsRef.current.delete(key); continue; }
      if (morph.from === morph.target) continue;
      const progress = Math.min(1, Math.max(0, (now - morph.started) / 90));
      morph.value = morph.from + (morph.target - morph.from) * (1 - (1 - progress) ** 3);
      paintDotGeometry(element, morph.value);
      if (progress < 1) unfinished = true;
      else {
        morph.value = morph.target; morph.from = morph.target;
        if (morph.target === 0) dotMorphsRef.current.delete(key);
      }
    }
    if (unfinished) shapeFrameRef.current = requestAnimationFrame(stepDotMorphs);
  }, []);
  const measureLens = useCallback(() => {
    const rail = containerRef.current;
    const face = rail?.querySelector<HTMLElement>("[data-outline-face]");
    if (!rail || !face) return null;
    geometryRef.current = { top: rail.getBoundingClientRect().top - (markerViewportRef.current?.scrollTop ?? 0), width: face.offsetWidth - 5 };
    return geometryRef.current;
  }, []);
  // The frame path writes only isolated visual properties; React owns semantic changes.
  const paintLens = useCallback((top: number | null) => {
    const rail = containerRef.current;
    const geometry = geometryRef.current ?? measureLens();
    if (!rail || !geometry) return;
    lensTopRef.current = top;
    rail.toggleAttribute("data-lens-tracking", top !== null);
    const now = performance.now();
    let animateShape = false;
    for (const marker of markersRef.current) {
      const key = `${marker.first}-${marker.last}`;
      const element = markerElementsRef.current.get(key);
      if (!element) continue;
      const proximity = outlineProximity(marker.top, top);
      if (lensValuesRef.current.get(key) === proximity) continue;
      lensValuesRef.current.set(key, proximity);
      const state = outlineMorphState(proximity, geometry.width);
      const { spread } = state;
      const scale = (11 + 3 * proximity) / 14;
      const inset = Math.max(0, (geometry.width - 28 - Math.max(0, spread - 28) / scale) / 2);
      element.style.setProperty("--proximity", String(proximity));
      element.style.setProperty("--spread", `${spread}px`);
      element.style.setProperty("--text-scale", String(scale));
      element.style.setProperty("--text-inset", `${inset}px`);
      element.style.setProperty("--face-scale", String((5 + spread) / (5 + geometry.width)));
      element.style.setProperty("--title-opacity", String(state.titleOpacity));
      element.style.setProperty("--end-opacity", String(state.endOpacity));
      const morph = dotMorphsRef.current.get(key);
      if (reducedMotionRef.current || Math.abs((morph?.value ?? 0) - state.dotPhase) < .001) {
        paintDotGeometry(element, state.dotPhase);
        if (state.dotPhase === 0) dotMorphsRef.current.delete(key);
        else dotMorphsRef.current.set(key, { value: state.dotPhase, from: state.dotPhase, target: state.dotPhase, started: now });
      } else if (morph?.target !== state.dotPhase) {
        const value = morph?.value ?? 0;
        dotMorphsRef.current.set(key, { value, from: value, target: state.dotPhase, started: now });
        animateShape = true;
      } else animateShape = true;
    }
    if (animateShape && shapeFrameRef.current === null) shapeFrameRef.current = requestAnimationFrame(stepDotMorphs);
  }, [measureLens, stepDotMorphs]);
  const resetLens = useCallback(() => {
    if (lensFrameRef.current !== null) cancelAnimationFrame(lensFrameRef.current);
    lensFrameRef.current = null;
    pointerTopRef.current = null;
    paintLens(null);
  }, [paintLens]);
  const closePanel = useCallback((restoreFocus = false) => {
    cancelShow(); cancelHide(); resetLens(); panelRef.current = null; setPanel(null);
    if (restoreFocus) directoryButtonRef.current?.focus({ preventScroll: true });
  }, [cancelShow, cancelHide, resetLens]);
  const openDirectory = useCallback(() => {
    cancelShow(); cancelHide(); resetLens(); setQuery(""); setExpandedId(null); panelRef.current = { kind: "directory" }; setPanel(panelRef.current);
  }, [cancelShow, cancelHide, resetLens]);
  const showTurn = useCallback((node: NodeInfo, top: number, immediate = false) => {
    cancelShow(); cancelHide();
    if (panelRef.current?.kind === "directory") return;
    hoverIntent.request({ id: node.id, top }, immediate);
  }, [cancelShow, cancelHide, hoverIntent]);
  const scheduleHide = useCallback(() => {
    cancelShow(); cancelHide();
    if (lensFrameRef.current !== null) cancelAnimationFrame(lensFrameRef.current);
    lensFrameRef.current = null; pointerTopRef.current = null;
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      if (panelRef.current?.kind === "directory") return;
      if (containerRef.current?.querySelector(":focus-visible")) return;
      resetLens();
      panelRef.current = null;
      setPanel(null);
    }, PREVIEW_HIDE_DELAY);
  }, [cancelShow, cancelHide, resetLens]);

  const updatePointerLens = useCallback(() => {
    if (lensFrameRef.current !== null) return;
    lensFrameRef.current = requestAnimationFrame(() => {
      lensFrameRef.current = null;
      if (panelRef.current?.kind === "directory" || pointerTopRef.current === null) return;
      const geometry = geometryRef.current ?? measureLens();
      if (!geometry) return;
      const top = pointerTopRef.current - geometry.top;
      paintLens(top);
      const marker = nearestOutlineMarker(markersRef.current, top, heightRef.current);
      const node = marker && nodesRef.current[marker.first];
      if (marker && node) hoverIntent.request({ id: node.id, top: marker.top });
      else {
        cancelShow();
        if (panelRef.current?.kind === "turn") { panelRef.current = null; setPanel(null); }
      }
    });
  }, [measureLens, paintLens, hoverIntent, cancelShow]);

  useEffect(() => {
    if (!panel?.kind) return;
    if (panel.kind === "directory") searchRef.current?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) closePanel();
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [panel?.kind, closePanel]);
  useEffect(() => () => {
    cancelShow(); cancelHide(); highlightCleanupRef.current?.();
    if (measureTimerRef.current !== null) clearTimeout(measureTimerRef.current);
    measureTimerRef.current = null;
    if (lensFrameRef.current !== null) cancelAnimationFrame(lensFrameRef.current);
    lensFrameRef.current = null;
    if (shapeFrameRef.current !== null) cancelAnimationFrame(shapeFrameRef.current);
    shapeFrameRef.current = null;
  }, [cancelShow, cancelHide]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      reducedMotionRef.current = media.matches;
      if (!media.matches) return;
      if (shapeFrameRef.current !== null) cancelAnimationFrame(shapeFrameRef.current);
      shapeFrameRef.current = null;
      for (const [key, morph] of dotMorphsRef.current) {
        const element = markerElementsRef.current.get(key);
        morph.value = morph.target; morph.from = morph.target;
        if (element) paintDotGeometry(element, morph.target);
      }
    };
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const rail = containerRef.current;
    if (!rail) return;
    const refresh = () => {
      geometryRef.current = null; lensValuesRef.current.clear();
      paintLens(lensTopRef.current);
    };
    const observer = new ResizeObserver(refresh);
    observer.observe(rail);
    window.addEventListener("resize", refresh);
    window.addEventListener("scroll", refresh, { passive: true });
    refresh();
    return () => { observer.disconnect(); window.removeEventListener("resize", refresh); window.removeEventListener("scroll", refresh); };
  }, [visible, markers, paintLens]);

  const syncActiveNode = useCallback((scrollEl: HTMLDivElement, items: NodeInfo[]) => {
    const lock = activeLockRef.current;
    if (lock && Date.now() < lock.until && items.some((node) => node.id === lock.id)) {
      setActiveId(lock.id); return;
    }
    activeLockRef.current = null;
    const focusTop = scrollEl.scrollTop + scrollEl.clientHeight * 0.3;
    const measured = items.filter((node) => node.targetTurn.scrollTop !== null);
    const current = measured.filter((node) => node.targetTurn.scrollTop! <= focusTop).at(-1) ?? measured[0];
    setActiveId(current?.id ?? null);
  }, []);

  const scrollToElement = useCallback((element: HTMLElement, id: string) => {
    const scrollEl = scrollContainer.current;
    if (!scrollEl) return;
    activeLockRef.current = { id, until: Date.now() + NAVIGATION_ACTIVE_LOCK_MS };
    setActiveId(id);
    const top = element.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop - scrollEl.clientHeight * 0.25;
    highlightCleanupRef.current?.();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let animation: Animation | undefined;
    const highlight = () => {
      clearTimeout(timer); scrollEl.removeEventListener("scrollend", highlight);
      if (!reduced && typeof element.animate === "function") animation = element.animate([
        { backgroundColor: "color-mix(in srgb, var(--accent) 13%, transparent)" },
        { backgroundColor: "transparent" },
      ], { duration: 1000, easing: "ease-out" });
    };
    scrollEl.addEventListener("scrollend", highlight, { once: true });
    const timer = setTimeout(highlight, reduced ? 0 : 550);
    highlightCleanupRef.current = () => { clearTimeout(timer); scrollEl.removeEventListener("scrollend", highlight); animation?.cancel(); };
    scrollEl.scrollTo({ top: Math.max(0, top), behavior: reduced ? "auto" : "smooth" });
  }, [scrollContainer]);

  const destinationElement = useCallback((node: NodeInfo, destination: Destination): HTMLElement | null => {
    if (destination.target === "user") return node.targetTurn.element;
    const assistant = node.targetTurn.assistantPreviews[destination.assistantIndex ?? 0]?.element;
    if (destination.target === "assistant") return assistant ?? null;
    return assistant?.querySelectorAll<HTMLElement>("h1, h2, h3").item(destination.headingIndex ?? 0) ?? null;
  }, []);

  const measureNodes = useCallback(() => {
    if (measureTimerRef.current !== null) return;
    measureTimerRef.current = setTimeout(() => {
      measureTimerRef.current = null;
      const scrollEl = scrollContainer.current;
      const rail = containerRef.current;
      if (!scrollEl || !rail) return;
      const rect = scrollEl.getBoundingClientRect();
      const turns: NodeInfo[] = [];
      let refIndex = 0;
      let current: NodeInfo | null = null;
      for (const message of messagesRef.current) {
        if (message.role !== "user" && message.role !== "assistant") continue;
        const element = messageRefs.current[refIndex++] ?? null;
        if (message.role === "user") {
          let id = messageIdsRef.current.get(message);
          if (!id) { id = `turn-${++nextIdRef.current}`; messageIdsRef.current.set(message, id); }
          current = { id, index: turns.length, targetTurn: {
            userMessage: message as UserMessage, assistantPreviews: [], element,
            scrollTop: element ? element.getBoundingClientRect().top - rect.top + scrollEl.scrollTop : null,
          } };
          turns.push(current);
        } else if (current) {
          const markdown = getAssistantAnswerMarkdown(message);
          if (markdown) current.targetTurn.assistantPreviews.push({ markdown, element });
        }
      }
      nodesRef.current = turns; setNodes(turns); setHeight(rail.clientHeight);
      setVisible(turns.length > 0 && scrollEl.scrollHeight - scrollEl.clientHeight > 20);
      syncActiveNode(scrollEl, turns);
      const pending = pendingRef.current;
      if (pending) {
        const node = turns.find((item) => item.id === pending.id);
        const element = node && destinationElement(node, pending);
        if (element) { pendingRef.current = null; scrollToElement(element, pending.id); }
        else if (!node) pendingRef.current = null;
      }
    }, 100);
  }, [messageRefs, scrollContainer, syncActiveNode, destinationElement, scrollToElement]);

  useEffect(() => {
    const scrollEl = scrollContainer.current;
    if (!scrollEl) return;
    const update = () => {
      setVisible(scrollEl.scrollHeight - scrollEl.clientHeight > 20);
      syncActiveNode(scrollEl, nodesRef.current);
    };
    const observer = new ResizeObserver(() => { measureNodes(); update(); });
    observer.observe(scrollEl);
    if (scrollEl.firstElementChild) observer.observe(scrollEl.firstElementChild);
    scrollEl.addEventListener("scroll", update, { passive: true });
    update(); measureNodes();
    return () => { observer.disconnect(); scrollEl.removeEventListener("scroll", update); };
  }, [scrollContainer, syncActiveNode, measureNodes]);
  useEffect(() => { measureNodes(); }, [allMessages, measureNodes]);

  const navigate = useCallback((node: NodeInfo, target: Destination["target"], assistantIndex?: number, headingIndex?: number) => {
    const destination = { id: node.id, target, assistantIndex, headingIndex };
    const element = destinationElement(node, destination);
    if (element) scrollToElement(element, node.id);
    else { pendingRef.current = destination; onRevealHistory(); measureNodes(); }
    if (panelRef.current?.kind === "directory") closePanel(true);
  }, [destinationElement, scrollToElement, onRevealHistory, measureNodes, closePanel]);
  const currentPreview = panel?.kind === "turn" ? nodes.find((node) => node.id === panel.id) : null;
  const filtered = useMemo(() => nodes.filter((node) => (
    !query.trim() || outlineMatches([getUserPreview(node.targetTurn.userMessage), ...node.targetTurn.assistantPreviews.map((a) => a.markdown)].join("\n"), query)
  )), [nodes, query]);
  const answerPreview = useCallback((node: NodeInfo) => node.targetTurn.assistantPreviews.length ? node.targetTurn.assistantPreviews.map((assistant, i) => (
    <div className={styles.assistant} key={i}>
      <button type="button" className={styles.assistantJump} title={t("outline.jumpAnswer")} aria-label={t("outline.jumpAnswer")} onClick={() => navigate(node, "assistant", i)}><UiIcon icon={MessageSquare} size={13} /></button>
      <AssistantOutline markdown={assistant.markdown} onAnswerClick={() => navigate(node, "assistant", i)} onHeadingClick={(index) => navigate(node, "heading", i, index)} />
    </div>
  )) : <div className={styles.empty}>{t("outline.noAnswer")}</div>, [navigate, t]);
  const turnAnswer = useMemo(() => currentPreview ? answerPreview(currentPreview) : null, [currentPreview, answerPreview]);
  const markerDetails = useMemo(() => markers.map((marker, index) => {
    const node = nodes[marker.first];
    return { ...marker, node, bounds: outlineMarkerBounds(markers, index, contentHeight),
      bind: (element: HTMLButtonElement | null) => {
        const key = `${marker.first}-${marker.last}`;
        if (element) markerElementsRef.current.set(key, element);
        else { markerElementsRef.current.delete(key); lensValuesRef.current.delete(key); dotMorphsRef.current.delete(key); }
      },
      title: outlineSnippet(getUserPreview(node.targetTurn.userMessage), "", 80) || t("outline.imageMessage"),
      label: t("outline.turn", { index: node.index + 1, title: outlineSnippet(getUserPreview(node.targetTurn.userMessage), "", 60) || t("outline.imageMessage") }),
    };
  }), [markers, nodes, contentHeight, t]);

  useEffect(() => {
    const viewport = markerViewportRef.current;
    const index = nodesRef.current.findIndex((node) => node.id === activeId);
    const marker = markersRef.current[index];
    if (!visible || !viewport || !marker) return;
    const top = marker.top - OUTLINE_SCROLL_TOP;
    if (top < viewport.scrollTop + 12) viewport.scrollTop = Math.max(0, top - 12);
    else if (top > viewport.scrollTop + viewport.clientHeight - 12) viewport.scrollTop = top - viewport.clientHeight + 12;
  }, [visible, activeId]);

  useLayoutEffect(() => {
    const rail = containerRef.current;
    const preview = previewRef.current;
    if (!visible || panel?.kind !== "turn" || !rail || !preview) return;
    const positionPreview = () => {
      preview.style.top = `${outlinePreviewTop(panel.top, rail.clientHeight, preview.offsetHeight, markerViewportRef.current?.scrollTop ?? 0)}px`;
    };
    positionPreview();
    const observer = new ResizeObserver(positionPreview);
    observer.observe(rail);
    observer.observe(preview);
    return () => observer.disconnect();
  }, [visible, panel, height, outlineScrollTop]);

  if (!visible) return null;
  const isDirectory = panel?.kind === "directory";
  return (
    <div ref={containerRef} className={styles.rail} style={{ width: MINIMAP_WIDTH }} data-panel-open={panel ? "true" : undefined} role="navigation" aria-label={t("outline.label")}
      onMouseEnter={cancelHide} onMouseLeave={scheduleHide}
      onPointerEnter={() => { geometryRef.current = null; measureLens(); }}
      onPointerMove={(event) => {
        if (event.pointerType === "touch" || isDirectory || (event.target as Element).closest("[data-minimap-preview-box]")) return;
        if (directoryButtonRef.current?.contains(event.target as Node)) { resetLens(); return; }
        cancelHide();
        pointerTopRef.current = event.clientY;
        updatePointerLens();
      }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) scheduleHide(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && panel) {
          event.stopPropagation();
          if (!event.nativeEvent.isComposing) { event.preventDefault(); closePanel(true); }
        }
        const target = event.target as HTMLElement;
        if ((event.key === "ArrowDown" || event.key === "ArrowUp") && target.matches("[data-outline-marker]")) {
          event.preventDefault();
          const buttons = Array.from(containerRef.current?.querySelectorAll<HTMLButtonElement>("[data-outline-marker]") ?? []);
          const index = buttons.indexOf(target as HTMLButtonElement);
          buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
        }
      }}>
      <button type="button" className={styles.directoryButton} ref={directoryButtonRef} aria-label={t("outline.openDirectory")} title={t("outline.openDirectory")}
        aria-expanded={isDirectory} aria-controls={isDirectory ? panelId : undefined} onMouseEnter={() => { cancelShow(); resetLens(); }}
        onClick={() => isDirectory ? closePanel() : openDirectory()}><UiIcon icon={ListTree} size={16} /></button>
      <div ref={markerViewportRef} className={styles.markerViewport} data-outline-scroll=""
        onScroll={(event) => {
          setOutlineScrollTop(event.currentTarget.scrollTop);
          geometryRef.current = null;
          lensValuesRef.current.clear();
          cancelShow();
          updatePointerLens();
        }}>
      <div className={styles.markerContent} style={{ height: Math.max(0, contentHeight - OUTLINE_SCROLL_TOP) }}>
      <div className={styles.scrollSurface} aria-hidden="true" />
      <div className={styles.track} aria-hidden="true" style={{ height: Math.max(0, (markers.at(-1)?.top ?? 54) - 54) }} />
      {markerDetails.map((marker) => {
        const { node, bounds } = marker;
        const active = node.id === activeId;
        const peeked = panel?.kind === "turn" && node.id === panel.id;
        return <button key={`${node.id}-${marker.last}`} type="button" className={styles.marker}
          ref={marker.bind}
          style={{ top: bounds.top - OUTLINE_SCROLL_TOP, height: Math.max(0, bounds.bottom - bounds.top), "--center-offset": `${marker.top - bounds.top}px` } as CSSProperties}
          data-outline-marker="" data-minimap-node-index={marker.first} data-minimap-node-active={active ? "" : undefined}
          data-peeked={peeked || undefined} aria-current={active ? "location" : undefined}
          aria-label={marker.label}
          aria-expanded={peeked}
          aria-controls={peeked ? panelId : undefined}
          onFocus={(event) => {
            if (!isDirectory && event.currentTarget.matches(":focus-visible")) paintLens(marker.top);
            showTurn(node, marker.top, true);
          }}
          onClick={() => {
            paintLens(marker.top); showTurn(node, marker.top, true); navigate(node, "user");
          }}>
          <span className={styles.markerFace} data-outline-face="" aria-hidden="true">
            <span className={`${styles.dot} ${styles.leadingDot}`} />
            <span className={styles.markerTitle}>{marker.title}</span>
            <span className={styles.dot} />
          </span>
        </button>;
      })}
      </div>
      </div>
      {(isDirectory || currentPreview) && <div ref={previewRef} id={panelId} className={`${styles.preview} ${isDirectory ? styles.directory : ""}`} data-minimap-preview-box="" data-outline-mode={isDirectory ? "directory" : "turn"}
        style={{ top: isDirectory ? 8 : Math.max(8, panel?.kind === "turn" ? panel.top - 16 : 8) }}
        onMouseEnter={() => { cancelShow(); cancelHide(); }} onMouseLeave={scheduleHide}>
        {isDirectory ? <>
          <div className={styles.searchBar}>
            <UiIcon icon={Search} size={14} />
            <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("outline.search")} aria-label={t("outline.search")} />
            <button type="button" className={styles.iconButton} title={t("chat.close")} aria-label={t("chat.close")} onClick={() => closePanel(true)}><UiIcon icon={X} size={14} /></button>
          </div>
          <div className={styles.directoryBody}>
            {filtered.length === 0 && <div className={styles.empty}>{t("outline.noResults")}</div>}
            {filtered.map((node) => {
              const expanded = expandedId === node.id;
              const matchAnswerIndex = query.trim() ? node.targetTurn.assistantPreviews.findIndex((a) => outlineMatches(a.markdown, query)) : -1;
              return <div className={styles.directoryTurn} data-outline-turn={node.index} key={node.id}>
                <div className={styles.directoryRow}>
                  <button type="button" className={styles.expandButton} aria-label={t(expanded ? "outline.collapseTurn" : "outline.expandTurn", { index: node.index + 1 })} aria-expanded={expanded} aria-controls={expanded ? `${panelId}-${node.id}` : undefined} onClick={() => setExpandedId(expanded ? null : node.id)}><UiIcon icon={ChevronRight} size={13} style={{ transform: expanded ? "rotate(90deg)" : undefined }} /></button>
                  <button type="button" className={styles.directoryQuestion} aria-current={node.id === activeId ? "location" : undefined} onClick={() => navigate(node, "user")} title={getUserPreview(node.targetTurn.userMessage)}>
                    <span className={styles.number}>{String(node.index + 1).padStart(2, "0")}</span><span className={styles.questionText}>{getUserPreview(node.targetTurn.userMessage) || t("outline.imageMessage")}</span>
                  </button>
                </div>
                {matchAnswerIndex >= 0 && <button type="button" className={styles.searchMatch} onClick={() => navigate(node, "assistant", matchAnswerIndex)}>{outlineSnippet(node.targetTurn.assistantPreviews[matchAnswerIndex].markdown, query)}</button>}
                {expanded && <div id={`${panelId}-${node.id}`} className={styles.directoryDetail}>{answerPreview(node)}</div>}
              </div>;
            })}
          </div>
          <div className={styles.directoryFooter}>
            <span>{t(query.trim() ? "outline.results" : "outline.loaded", { count: filtered.length })}</span>
            {hasEarlierMessages && onLoadEarlier && <button type="button" disabled={loadingEarlier} onClick={async () => { setLoadingEarlier(true); try { await onLoadEarlier(); } finally { setLoadingEarlier(false); } }}>{t(loadingEarlier ? "outline.loadingEarlier" : "outline.loadEarlier")}</button>}
          </div>
        </> : currentPreview && <div className={styles.turn} data-minimap-preview-index={currentPreview.index}>
          {turnAnswer}
          <button type="button" className={styles.allTurns} onClick={() => openDirectory()}>{t("outline.viewAll", { count: nodes.length })}</button>
        </div>}
      </div>}
    </div>
  );
}

// Hook to create a stable array of refs for messages
export function useMessageRefs(count: number): RefObject<(HTMLDivElement | null)[]> {
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  refs.current = Array(count).fill(null).map((_, i) => refs.current[i] ?? null);
  return refs;
}
