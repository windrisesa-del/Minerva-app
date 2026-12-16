import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./ChatInput.tsx", import.meta.url), "utf8");

test("anchors the reasoning menu to its right edge inside the unified composer", () => {
  assert.match(
    source,
    /thinkingDropdownOpen[\s\S]*?className="minerva-composer-thinking-menu"[\s\S]*?bottom: "calc\(100% \+ 6px\)"[\s\S]*?right: 0/,
  );
});
