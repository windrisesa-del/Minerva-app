import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { writePrivateFileAtomicSync } from "./atomic-file";
import { initialGradingSettings, parseGradingSettings, type GradingModelRef, type GradingModelSettings } from "./grading-model-config";

export function gradingModelSettingsPath(agentDir = getAgentDir()): string {
  return join(agentDir, "minerva", "grading-models.json");
}
export function readGradingModelSettings(path = gradingModelSettingsPath()): GradingModelSettings | null {
  return existsSync(path) ? parseGradingSettings(JSON.parse(readFileSync(path, "utf8"))) : null;
}
export function writeGradingModelSettings(settings: GradingModelSettings, path = gradingModelSettingsPath()): GradingModelSettings {
  const parsed = parseGradingSettings(settings);
  mkdirSync(dirname(path), { recursive: true });
  writePrivateFileAtomicSync(path, `${JSON.stringify(parsed, null, 2)}\n`);
  return parsed;
}
/** Copy the chat default only once, never re-inherit subsequent chat changes. */
export function initializeGradingModelSettings(defaultModel: GradingModelRef | null, path = gradingModelSettingsPath()): GradingModelSettings {
  const existing = readGradingModelSettings(path);
  if (existing) return existing;
  const settings = initialGradingSettings(defaultModel);
  return defaultModel ? writeGradingModelSettings(settings, path) : settings;
}
