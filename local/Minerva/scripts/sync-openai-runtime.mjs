import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import ts from "typescript";

// Compile only the three changed provider modules; leave the rest of the user's
// locally modified Pi installation intact. No npm lifecycle scripts are run.
const sourceRoot = new URL("../vendor/pi-core/packages/ai/src/providers/", import.meta.url);
const targets = [
  new URL("../vendor/pi-core/packages/ai/dist/providers/", import.meta.url),
  new URL("../node_modules/@earendil-works/pi-ai/dist/providers/", import.meta.url),
];
for (const target of targets) {
  await mkdir(target, { recursive: true });
  await copyFile(new URL("openai-latest.json", sourceRoot), new URL("openai-latest.json", target));
  for (const name of ["openai-latest", "openai", "openai-codex"]) {
    const source = await readFile(new URL(`${name}.ts`, sourceRoot), "utf8");
    const compiled = ts.transpileModule(source, {
      fileName: `${name}.ts`,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        rewriteRelativeImportExtensions: true,
      },
    });
    await writeFile(new URL(`${name}.js`, target), compiled.outputText);
  }
}
console.log("OpenAI provider runtime synchronized (three modules and one catalog snapshot).");
