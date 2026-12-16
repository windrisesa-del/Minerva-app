/** Shared data contracts; safe to import from browser components. */
export const GRADING_ROLES = ["adapter", "marker", "evaluator", "summarizer"] as const;
export type GradingRole = typeof GRADING_ROLES[number];
export type GradingThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export interface GradingModelRef { provider: string; modelId: string }
export interface GradingAgentPreference {
  model: GradingModelRef | null;
  thinkingLevel: GradingThinkingLevel | null;
}
export interface GradingModelSettings {
  version: 1;
  defaultModel: GradingModelRef | null;
  agents: Record<GradingRole, GradingAgentPreference>;
}
export interface ResolvedGradingAgent extends GradingModelRef {
  thinkingLevel: GradingThinkingLevel;
}
export interface GradingModelSnapshot {
  version: 1;
  capturedAt: string;
  agents: Record<GradingRole, ResolvedGradingAgent>;
}
export interface GradingModelChoice extends GradingModelRef {
  name: string;
  input: string[];
  thinkingLevels: string[];
}
export const GRADING_REQUIRES_IMAGES: Record<GradingRole, boolean> = {
  adapter: true, marker: true, evaluator: false, summarizer: false,
};
const LEVEL_ORDER = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const LEVELS: ReadonlySet<string> = new Set(LEVEL_ORDER);
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("批改模型配置格式无效");
  return value as Record<string, unknown>;
}
function modelRef(value: unknown): GradingModelRef {
  const ref = object(value);
  if (typeof ref.provider !== "string" || !ref.provider.trim() || typeof ref.modelId !== "string" || !ref.modelId.trim()) {
    throw new Error("请选择模型厂商和模型");
  }
  return { provider: ref.provider.trim(), modelId: ref.modelId.trim() };
}
function level(value: unknown): GradingThinkingLevel {
  if (typeof value !== "string" || !LEVELS.has(value)) throw new Error("推理强度无效");
  return value as GradingThinkingLevel;
}
export function initialGradingSettings(defaultModel: GradingModelRef | null): GradingModelSettings {
  return {
    version: 1, defaultModel,
    agents: Object.fromEntries(GRADING_ROLES.map(role => [role, { model: null, thinkingLevel: null }])) as GradingModelSettings["agents"],
  };
}
export function parseGradingSettings(value: unknown): GradingModelSettings {
  const raw = object(value);
  if (raw.version !== 1) throw new Error("批改模型配置版本无效");
  const agents = object(raw.agents);
  return {
    version: 1,
    defaultModel: raw.defaultModel === null ? null : modelRef(raw.defaultModel),
    agents: Object.fromEntries(GRADING_ROLES.map(role => {
      const agent = object(agents[role]);
      return [role, { model: agent.model === null ? null : modelRef(agent.model), thinkingLevel: agent.thinkingLevel === null ? null : level(agent.thinkingLevel) }];
    })) as GradingModelSettings["agents"],
  };
}
export function parseGradingSnapshot(value: unknown): GradingModelSnapshot {
  const raw = object(value);
  if (raw.version !== 1 || typeof raw.capturedAt !== "string" || !Number.isFinite(Date.parse(raw.capturedAt))) {
    throw new Error("本次作业的模型配置无效");
  }
  const agents = object(raw.agents);
  return { version: 1, capturedAt: raw.capturedAt, agents: Object.fromEntries(GRADING_ROLES.map(role => {
    const agent = object(agents[role]);
    return [role, { ...modelRef(agent), thinkingLevel: level(agent.thinkingLevel) }];
  })) as GradingModelSnapshot["agents"] };
}
export function validateGradingAgent(role: GradingRole, agent: ResolvedGradingAgent, choices: GradingModelChoice[]): void {
  const model = choices.find(m => m.provider === agent.provider && m.modelId === agent.modelId);
  if (!model) throw new Error(`${role}：模型 ${agent.provider}/${agent.modelId} 不可用，请检查模型设置和登录状态`);
  if (!model.input.includes("text") || (GRADING_REQUIRES_IMAGES[role] && !model.input.includes("image"))) {
    throw new Error(`${role}：所选模型不支持本阶段需要的${GRADING_REQUIRES_IMAGES[role] ? "文本与图片" : "文本"}输入`);
  }
  if (!model.thinkingLevels.includes(agent.thinkingLevel)) throw new Error(`${role}：所选模型不支持推理强度 ${agent.thinkingLevel}`);
}
export function resolveGradingSettings(settings: GradingModelSettings, choices: GradingModelChoice[]): GradingModelSnapshot {
  const agents = Object.fromEntries(GRADING_ROLES.map(role => {
    const preference = settings.agents[role];
    const ref = preference.model ?? settings.defaultModel;
    if (!ref) throw new Error(`${role}：请先在设置 → 批改工作中选择模型`);
    const model = choices.find(m => m.provider === ref.provider && m.modelId === ref.modelId);
    // Explicit, reproducible defaults, independent of chat thinking and scope pins.
    const lowest = LEVEL_ORDER.find(candidate => model?.thinkingLevels.includes(candidate)) ?? "off";
    const automatic = role !== "adapter" && model?.thinkingLevels.includes("medium") ? "medium" : lowest;
    const agent = { ...ref, thinkingLevel: preference.thinkingLevel ?? level(automatic) };
    validateGradingAgent(role, agent, choices);
    return [role, agent];
  })) as GradingModelSnapshot["agents"];
  return { version: 1, capturedAt: new Date().toISOString(), agents };
}
