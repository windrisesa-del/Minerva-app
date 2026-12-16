import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStudentProfile, summarizeStudentProfile } from "./student-profile-summary.ts";

test("summarizes unobserved profile cleanly", () => {
  const profile = normalizeStudentProfile(null);
  const summary = summarizeStudentProfile(profile);
  assert.deepEqual(summary, {
    status: "unobserved",
    masteryAvg: null,
    knowledgePointCount: 0,
    weakPointCount: 0,
    topKnowledgePoints: [],
    summaryLine: "",
  });
});

test("derives star rating, top 3 knowledge chips, and weak count for OpsLoop cards", () => {
  const profile = normalizeStudentProfile({
    knowledge_profile: {
      knowledge_points: {
        kp1: { knowledge_name: "等差数列", mastery_level: 4, mastery_reason: "稳定" },
        kp2: { knowledge_name: "正弦型函数", mastery_level: 2, mastery_reason: "漏乘振幅" },
        kp3: { knowledge_name: "三角恒等变换", mastery_level: 2, mastery_reason: "多选漏选" },
        kp4: { knowledge_name: "导数极值", mastery_level: 5, mastery_reason: "熟练" },
      },
    },
    learning_trajectory: {
      recent_regressions: ["闭区间正弦型函数值域漏乘振幅"],
    },
  });
  const summary = summarizeStudentProfile(profile);
  assert.equal(summary.status, "attention");
  assert.equal(summary.masteryAvg, 3.3);
  assert.equal(summary.knowledgePointCount, 4);
  assert.equal(summary.weakPointCount, 2);
  assert.equal(summary.topKnowledgePoints.length, 3);
  assert.equal(summary.topKnowledgePoints[0].level, 2);
  assert.equal(summary.summaryLine, "闭区间正弦型函数值域漏乘振幅");
});

test("derives progress status when recent progress exists without alerts", () => {
  const profile = normalizeStudentProfile({
    knowledge_profile: {
      knowledge_points: {
        kp1: { knowledge_name: "椭圆弦长", mastery_level: 5, mastery_reason: "完整" },
      },
    },
    learning_trajectory: {
      recent_progress: ["连续三次作业得分率超过 95%"],
    },
  });
  const summary = summarizeStudentProfile(profile);
  assert.equal(summary.status, "progress");
  assert.equal(summary.masteryAvg, 5);
  assert.equal(summary.weakPointCount, 0);
});
