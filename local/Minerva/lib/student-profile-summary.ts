export type EvidenceRef = Record<string, string>;

export type KnowledgePointProfile = {
  knowledge_name: string;
  mastery_level: number | null;
  mastery_reason: string;
  mastered_parts: string[];
  unmastered_parts: string[];
  mastery_boundaries: string[];
  common_errors: string[];
  evidence_refs: EvidenceRef[];
};

export type StudentProfile = {
  knowledge_profile: { knowledge_points: Record<string, KnowledgePointProfile> };
  problem_solving_and_learning_profile: {
    strong_problem_types: string[];
    difficult_problem_types: string[];
    reasoning_characteristics: string[];
    learning_strategies_and_habits: string[];
    evidence_refs: EvidenceRef[];
  };
  learning_trajectory: {
    recent_progress: string[];
    recent_regressions: string[];
    emerging_problems: string[];
    developing_abilities: string[];
    evidence_refs: EvidenceRef[];
  };
};

export type StudentObservationStatus = "attention" | "progress" | "steady" | "unobserved";

export interface StudentKnowledgeChip {
  name: string;
  level: number | null;
}

export interface StudentObservationSummary {
  status: StudentObservationStatus;
  masteryAvg: number | null;
  knowledgePointCount: number;
  weakPointCount: number;
  topKnowledgePoints: StudentKnowledgeChip[];
  summaryLine: string;
}

export const PROBLEM_FIELDS = [
  { key: "strong_problem_types", label: "擅长的问题类型" },
  { key: "difficult_problem_types", label: "困难的问题类型" },
  { key: "reasoning_characteristics", label: "思考 / 推理特征" },
  { key: "learning_strategies_and_habits", label: "学习策略与习惯" },
] as const;

export const TRAJECTORY_FIELDS = [
  { key: "recent_progress", label: "最近进步" },
  { key: "recent_regressions", label: "最近退步" },
  { key: "emerging_problems", label: "新出现的问题" },
  { key: "developing_abilities", label: "正在形成的能力" },
] as const;

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [];
}

export function emptyStudentProfile(): StudentProfile {
  return {
    knowledge_profile: { knowledge_points: {} },
    problem_solving_and_learning_profile: {
      strong_problem_types: [],
      difficult_problem_types: [],
      reasoning_characteristics: [],
      learning_strategies_and_habits: [],
      evidence_refs: [],
    },
    learning_trajectory: {
      recent_progress: [],
      recent_regressions: [],
      emerging_problems: [],
      developing_abilities: [],
      evidence_refs: [],
    },
  };
}

export function normalizeStudentProfile(value: unknown): StudentProfile {
  const empty = emptyStudentProfile();
  if (!value || typeof value !== "object" || Array.isArray(value)) return empty;
  const root = value as Record<string, unknown>;
  const knowledge = root.knowledge_profile && typeof root.knowledge_profile === "object"
    ? root.knowledge_profile as Record<string, unknown>
    : {};
  const rawPoints = knowledge.knowledge_points && typeof knowledge.knowledge_points === "object"
    ? knowledge.knowledge_points as Record<string, unknown>
    : {};
  for (const [knowledgeId, rawPoint] of Object.entries(rawPoints)) {
    if (!rawPoint || typeof rawPoint !== "object" || Array.isArray(rawPoint)) continue;
    const point = rawPoint as Record<string, unknown>;
    const mastery = typeof point.mastery_level === "number" && point.mastery_level >= 1 && point.mastery_level <= 5
      ? Math.floor(point.mastery_level)
      : null;
    empty.knowledge_profile.knowledge_points[knowledgeId] = {
      knowledge_name: String(point.knowledge_name || knowledgeId),
      mastery_level: mastery,
      mastery_reason: String(point.mastery_reason || ""),
      mastered_parts: stringList(point.mastered_parts),
      unmastered_parts: stringList(point.unmastered_parts),
      mastery_boundaries: stringList(point.mastery_boundaries),
      common_errors: stringList(point.common_errors),
      evidence_refs: Array.isArray(point.evidence_refs) ? point.evidence_refs as EvidenceRef[] : [],
    };
  }
  const problem = root.problem_solving_and_learning_profile && typeof root.problem_solving_and_learning_profile === "object"
    ? root.problem_solving_and_learning_profile as Record<string, unknown>
    : {};
  for (const field of PROBLEM_FIELDS) empty.problem_solving_and_learning_profile[field.key] = stringList(problem[field.key]);
  empty.problem_solving_and_learning_profile.evidence_refs = Array.isArray(problem.evidence_refs) ? problem.evidence_refs as EvidenceRef[] : [];
  const trajectory = root.learning_trajectory && typeof root.learning_trajectory === "object"
    ? root.learning_trajectory as Record<string, unknown>
    : {};
  for (const field of TRAJECTORY_FIELDS) empty.learning_trajectory[field.key] = stringList(trajectory[field.key]);
  empty.learning_trajectory.evidence_refs = Array.isArray(trajectory.evidence_refs) ? trajectory.evidence_refs as EvidenceRef[] : [];
  return empty;
}

export function summarizeStudentProfile(profile: StudentProfile): StudentObservationSummary {
  const points = Object.values(profile.knowledge_profile.knowledge_points);
  const scoredLevels = points
    .map((point) => point.mastery_level)
    .filter((level): level is number => typeof level === "number" && level >= 1 && level <= 5);
  const masteryAvg = scoredLevels.length > 0
    ? Math.round((scoredLevels.reduce((total, level) => total + level, 0) / scoredLevels.length) * 10) / 10
    : null;
  const weakPointCount = scoredLevels.filter((level) => level <= 2).length;

  const { recent_progress, recent_regressions, emerging_problems, developing_abilities } = profile.learning_trajectory;
  const { strong_problem_types, difficult_problem_types, reasoning_characteristics, learning_strategies_and_habits } =
    profile.problem_solving_and_learning_profile;

  const hasObservation =
    points.length > 0
    || recent_progress.length > 0
    || recent_regressions.length > 0
    || emerging_problems.length > 0
    || developing_abilities.length > 0
    || strong_problem_types.length > 0
    || difficult_problem_types.length > 0
    || reasoning_characteristics.length > 0
    || learning_strategies_and_habits.length > 0;

  let status: StudentObservationStatus = "unobserved";
  if (recent_regressions.length > 0 || emerging_problems.length > 0 || weakPointCount > 0) {
    status = "attention";
  } else if (recent_progress.length > 0 || developing_abilities.length > 0 || (masteryAvg !== null && masteryAvg >= 4)) {
    status = "progress";
  } else if (hasObservation) {
    status = "steady";
  }

  const topKnowledgePoints = [...points]
    .sort((left, right) => {
      const leftRank = left.mastery_level === null ? 99 : left.mastery_level;
      const rightRank = right.mastery_level === null ? 99 : right.mastery_level;
      if (leftRank !== rightRank) return leftRank - rightRank;
      return left.knowledge_name.localeCompare(right.knowledge_name, "zh-CN");
    })
    .slice(0, 3)
    .map((point) => ({ name: point.knowledge_name, level: point.mastery_level }));

  const weakPointReason = points.find((point) => point.mastery_level !== null && point.mastery_level <= 2)?.mastery_reason?.trim();
  const anyPointReason = points.find((point) => point.mastery_reason.trim())?.mastery_reason?.trim();
  const summaryLine =
    recent_regressions[0]
    || emerging_problems[0]
    || (weakPointReason || "")
    || recent_progress[0]
    || developing_abilities[0]
    || strong_problem_types[0]
    || difficult_problem_types[0]
    || reasoning_characteristics[0]
    || learning_strategies_and_habits[0]
    || anyPointReason
    || "";

  return {
    status,
    masteryAvg,
    knowledgePointCount: points.length,
    weakPointCount,
    topKnowledgePoints,
    summaryLine,
  };
}
