import { skillExpansionToCommand } from "./slash-display";
import type { SessionInfo } from "./types";

export function sessionDisplayTitle(session: Pick<SessionInfo, "name" | "firstMessage" | "id">): string {
  const firstMessage = (skillExpansionToCommand(session.firstMessage) ?? session.firstMessage).trim();
  return session.name?.trim() || firstMessage.slice(0, 50) || session.id.slice(0, 12);
}
