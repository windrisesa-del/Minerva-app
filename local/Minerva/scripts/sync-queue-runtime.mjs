import { readFile, writeFile } from "node:fs/promises";
import ts from "typescript";

// Update only Minerva's queue controls, preserving the rest of the local Pi fork.
for (const [pkg, name] of [["agent", "agent"], ["coding-agent", "core/agent-session"]]) {
  const installed = pkg === "agent" ? "pi-agent-core" : "pi-coding-agent";
  const source = await readFile(new URL(`../vendor/pi-core/packages/${pkg}/src/${name}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    fileName: `${name}.ts`,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, rewriteRelativeImportExtensions: true },
  });
  for (const root of [`vendor/pi-core/packages/${pkg}`, `node_modules/@earendil-works/${installed}`]) {
    await writeFile(new URL(`../${root}/dist/${name}.js`, import.meta.url), compiled.outputText);
    const declarationPath = new URL(`../${root}/dist/${name}.d.ts`, import.meta.url);
    let declaration = await readFile(declarationPath, "utf8");
    if (pkg === "agent" && !declaration.includes("removeQueuedMessage(")) {
      declaration = declaration.replace("    followUp(message: AgentMessage): void;", `    followUp(message: AgentMessage): void;
    getQueuedMessages(kind: "steer" | "followUp"): readonly AgentMessage[];
    removeQueuedMessage(kind: "steer" | "followUp", message: AgentMessage): boolean;`);
    }
    if (pkg === "coding-agent" && !declaration.includes("getQueuedMessageDetails(")) {
      declaration = declaration.replace("    getFollowUpMessages(): readonly string[];", `    getFollowUpMessages(): readonly string[];
    getQueuedMessageDetails(): Array<{ id: string; kind: "steer" | "followUp"; text: string; imageCount: number }>;
    updateQueuedMessage(id: string, action: "steer" | "remove"): { changed: boolean; text?: string; images?: ImageContent[] };`);
    }
    if (pkg === "coding-agent" && !declaration.includes("entries?: Array<{ id: string; kind:")) {
      declaration = declaration.replace('    type: "queue_update";', '    type: "queue_update";\n    entries?: Array<{ id: string; kind: "steer" | "followUp"; text: string; imageCount: number }>;');
    }
    await writeFile(declarationPath, declaration);
  }
}
console.log("Single-message queue runtime synchronized.");
