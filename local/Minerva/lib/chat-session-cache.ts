import type { SessionData } from "../hooks/useAgentSession";
import type { AgentMessage, SessionInfo, SessionTreeNode } from "./types";

export interface ChatReadingState {
  scrollTop: number;
  atBottom: boolean;
  anchorId?: string;
  anchorOffset?: number;
  expanded: Record<string, boolean>;
}

export interface ChatSnapshot {
  data: SessionData;
  view?: ChatReadingState;
}

export function chatSessionKey(session: Pick<SessionInfo, "id" | "cwd" | "minervaProjectId">): string {
  return JSON.stringify([session.id, session.cwd, session.minervaProjectId ?? null]);
}

/** Completed server snapshots only. Runtime/queue/stream/draft state never enters this cache. */
export function createChatSessionCache({ maxEntries = 24, maxBytes = 12 * 1024 * 1024 } = {}) {
  const entries = new Map<string, { scope: string; bytes: number; snapshot: ChatSnapshot }>();
  const selected = new Map<string, string>();
  let bytes = 0;
  const keyOf = (scope: string, leaf: string | null) => JSON.stringify([scope, leaf]);
  const remove = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    bytes -= entry.bytes;
    entries.delete(key);
    if (selected.get(entry.scope) === key) selected.delete(entry.scope);
  };
  return {
    read(scope: string, leaf?: string | null): ChatSnapshot | undefined {
      const key = leaf === undefined ? selected.get(scope) : keyOf(scope, leaf);
      const entry = key === undefined ? undefined : entries.get(key);
      if (!entry || key === undefined) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.snapshot;
    },
    write(scope: string, data: SessionData, view?: ChatReadingState): void {
      const key = keyOf(scope, data.leafId);
      const old = entries.get(key);
      const snapshot = { data, view: view ?? old?.snapshot.view };
      const size = (JSON.stringify(data).length + JSON.stringify(snapshot.view ?? null).length) * 2;
      remove(key);
      // An unusually large inline attachment must not defeat the memory bound.
      if (size > maxBytes || maxEntries <= 0) return;
      entries.set(key, { scope, bytes: size, snapshot });
      selected.set(scope, key);
      bytes += size;
      while (entries.size > maxEntries || bytes > maxBytes) remove(entries.keys().next().value!);
    },
    updateView(scope: string, leaf: string | null, view: ChatReadingState): void {
      const key = keyOf(scope, leaf);
      const entry = entries.get(key);
      if (!entry) return;
      const delta = (JSON.stringify(view).length - JSON.stringify(entry.snapshot.view ?? null).length) * 2;
      entry.bytes += delta;
      bytes += delta;
      entry.snapshot = { ...entry.snapshot, view };
      while (bytes > maxBytes && entries.size) remove(entries.keys().next().value!);
    },
    removeSession(sessionId: string): void {
      for (const [key, entry] of entries) if (entry.snapshot.data.sessionId === sessionId) remove(key);
    },
  };
}

export const chatSessionCache = createChatSessionCache();

/** A newer read, branch change, local send or live event makes previous reads obsolete. */
export function createChatReadGuard() {
  let revision = 0;
  return {
    begin: () => ++revision,
    invalidate: () => { revision += 1; },
    isCurrent: (ticket: number) => ticket === revision,
  };
}

function descendsFrom(tree: SessionTreeNode[], leaf: string | null, ancestor: string | null): boolean {
  if (leaf === ancestor) return true;
  if (!leaf || !ancestor) return false;
  const stack = tree.map(node => ({ node, found: false }));
  while (stack.length) {
    const { node, found } = stack.pop()!;
    const containsAncestor = found || node.entry.id === ancestor || Boolean(node.compressedEntryIds?.includes(ancestor));
    if (node.entry.id === leaf || node.compressedEntryIds?.includes(leaf)) return containsAncestor;
    for (const child of node.children) stack.push({ node: child, found: containsAncestor });
  }
  return false;
}

/** Retain older loaded pages only when authoritative IDs prove a shared active branch. */
export function mergeChatSnapshot(previous: SessionData | null | undefined, incoming: SessionData): SessionData {
  if (!previous || previous.sessionId !== incoming.sessionId || !incoming.context.hasMore
    || !descendsFrom(incoming.tree, incoming.leafId, previous.leafId)) return incoming;
  const firstId = incoming.context.entryIds[0];
  const offset = firstId ? previous.context.entryIds.indexOf(firstId) : -1;
  if (offset <= 0) return incoming;
  const ids = new Set(incoming.context.entryIds);
  const prefix = previous.context.entryIds.slice(0, offset)
    .map((id, index) => ({ id, message: previous.context.messages[index] }))
    .filter(item => item.message && !ids.has(item.id));
  return { ...incoming, context: {
    ...incoming.context,
    messages: [...prefix.map(item => item.message), ...incoming.context.messages],
    entryIds: [...prefix.map(item => item.id), ...incoming.context.entryIds],
    oldestEntryId: previous.context.oldestEntryId,
    hasMore: previous.context.hasMore,
  } };
}

export function prependChatPage(current: SessionData, older: SessionData["context"]): SessionData {
  const ids = new Set(current.context.entryIds);
  const prefix = older.entryIds.map((id, index) => ({ id, message: older.messages[index] }))
    .filter(item => item.message && !ids.has(item.id));
  return { ...current, context: { ...current.context,
    messages: [...prefix.map(item => item.message), ...current.context.messages],
    entryIds: [...prefix.map(item => item.id), ...current.context.entryIds],
    oldestEntryId: older.oldestEntryId,
    hasMore: older.hasMore,
  } };
}

/** SSE completion can arrive after a snapshot already containing that completion. */
export function appendCompletedChatMessage(messages: AgentMessage[], message: AgentMessage): AgentMessage[] {
  if (message.role === "user" || message.timestamp === undefined) return [...messages, message];
  const identity = (item: AgentMessage) => {
    if (item.role === "toolResult") return item.toolCallId;
    if (item.role === "assistant") return JSON.stringify(item.content.filter(block => block.type !== "thinking"));
    return JSON.stringify(item);
  };
  const key = identity(message);
  return messages.some(item => item.role === message.role && item.timestamp === message.timestamp && identity(item) === key)
    ? messages : [...messages, message];
}
