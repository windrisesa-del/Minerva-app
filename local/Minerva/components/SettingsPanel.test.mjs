import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const panelSource = await readFile(new URL("./SettingsPanel.tsx", import.meta.url), "utf8");
const cssSource = await readFile(new URL("../app/settings.css", import.meta.url), "utf8");
const shellSource = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const sidebarSource = await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");
const themeSource = await readFile(new URL("../hooks/useTheme.ts", import.meta.url), "utf8");
const enSource = await readFile(new URL("../lib/i18n/messages/en.ts", import.meta.url), "utf8");
const zhSource = await readFile(new URL("../lib/i18n/messages/zh-CN.ts", import.meta.url), "utf8");
const archivesSource = await readFile(new URL("./ArchivedItemsSettings.tsx", import.meta.url), "utf8");

test("opens settings on General by default and accepts explicit shortcuts", () => {
  assert.match(shellSource, /<SettingsPanel/);
  assert.match(shellSource, /openSettings = \(trigger: HTMLButtonElement, section: SettingsSection = "general"\)/);
  assert.match(shellSource, /openSettings\(event\.currentTarget, "system"\)/);
  assert.match(shellSource, /openSettings\(event\.currentTarget, "tools"\)/);
  assert.match(shellSource, /initialSection=\{settingsSection\}/);
  assert.match(shellSource, /translate\("common\.settings"\)/);
  assert.doesNotMatch(shellSource, /\["plugins", translate\("common\.plugins"\)\]/);
  assert.doesNotMatch(shellSource, /setModelsConfigOpen|setSkillsConfigOpen|setAgentsConfigOpen|setPluginsConfigOpen/);
});

test("keeps enabled configuration surfaces inside the settings panel", () => {
  for (const section of ["general", "archives", "system", "tools", "models", "skills", "plugins"]) {
    assert.match(panelSource, new RegExp(`id: "${section}"`));
  }
  for (const component of ["ModelsConfig", "SkillsConfig", "PluginsConfig"]) {
    assert.match(panelSource, new RegExp(`<${component} embedded`));
  }
  assert.match(panelSource, /<SystemPromptPanel /);
  assert.match(panelSource, /<ToolDefinitionsPanel /);
  assert.match(panelSource, /<ArchivedItemsSettings[^>]*onChanged=\{onArchivesChanged\} \/>/);
  assert.match(panelSource, /onRequestSystemInfo\(\)/);
  assert.doesNotMatch(panelSource, /id: "agents"|<AgentsConfig embedded/);
});

test("restores chats and grading workbenches only from the separate Archives settings section", () => {
  assert.match(archivesSource, /settings\.archivedChats/);
  assert.match(archivesSource, /settings\.archivedWorkbenches/);
  assert.match(archivesSource, /\/api\/sessions\/\$\{encodeURIComponent\(sessionId\)\}/);
  assert.match(archivesSource, /\/api\/assignment-workbench\?assignment_id=/);
  assert.match(archivesSource, /JSON\.stringify\(\{ archived: false \}\)/);
  assert.match(archivesSource, /const DEFAULT_VISIBLE_COUNT = 6/);
  assert.match(archivesSource, /sessions\.slice\(0, DEFAULT_VISIBLE_COUNT\)/);
  assert.match(archivesSource, /workbenches\.slice\(0, DEFAULT_VISIBLE_COUNT\)/);
  assert.match(archivesSource, /settings\.expandArchives/);
  assert.doesNotMatch(sidebarSource, /archivedSessionFamilies|archivedAssignmentWorkbenches/);
});

test("restores each settings list detail selection", async () => {
  for (const name of ["ModelsConfig", "SkillsConfig", "AgentsConfig", "PluginsConfig"]) {
    assert.match(
      await readFile(new URL(`./${name}.tsx`, import.meta.url), "utf8"),
      /getLastSettingsSelection/,
    );
  }
});

test("keeps visited settings sections mounted and contains nested Escape handling", async () => {
  const modelsSource = await readFile(new URL("./ModelsConfig.tsx", import.meta.url), "utf8");
  assert.match(panelSource, /mountedSections\.has\(id\)/);
  assert.match(panelSource, /hidden=\{section !== id\}/);
  assert.match(panelSource, /event\.defaultPrevented/);
  assert.match(modelsSource, /e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*onClose\(\);/);
});

test("offers direct light, dark, and system theme selection", () => {
  for (const preference of ["light", "dark", "auto"]) {
    assert.match(panelSource, new RegExp(`id: "${preference}"`));
  }
  assert.match(panelSource, /setThemePreference\(option\.id\)/);
  assert.match(themeSource, /const setThemePreference = useCallback/);
});

test("keeps General free of divider rows", () => {
  assert.match(panelSource, /className="settings-dialog-header"/);
  assert.match(cssSource, /\.settings-dialog-header \{[\s\S]*?display: flex[\s\S]*?align-items: center[\s\S]*?min-height: 50px/);
  assert.doesNotMatch(panelSource, /sections\.find\(\(item\) => item\.id === section\)/);
  assert.doesNotMatch(panelSource, /<section style=\{\{[^}]*borderBottom/);
  assert.doesNotMatch(panelSource, /borderLeft: index > 0/);
});

test("uses a vertical sidebar on desktop and one compact section picker on mobile", () => {
  assert.match(panelSource, /className="settings-mobile-section-picker"/);
  assert.match(panelSource, /className="settings-section-tabs"/);
  assert.match(panelSource, /className="settings-section-tab"/);
  assert.match(panelSource, /<\/div>\s*<nav aria-label=\{t\("settings\.title"\)\} className="settings-section-tabs">[\s\S]*?<\/nav>\s*<main className="settings-dialog-main">/);
  assert.match(cssSource, /\.settings-dialog-surface \{[^}]*display: grid;[^}]*grid-template-columns:/);
  assert.match(cssSource, /\.settings-section-tabs \{[^}]*flex-direction: column;[^}]*overflow-y: auto;/);
  assert.match(cssSource, /\.settings-section-icon \{[^}]*flex-shrink: 0/);
  assert.match(cssSource, /\.settings-section-tab\[aria-current="page"\] \{[^}]*background: var\(--bg-selected\)/);
  assert.match(cssSource, /\.settings-section-tab:focus-visible \{[^}]*outline: 2px solid var\(--accent\)/);
  assert.match(cssSource, /@media \(max-width: 640px\)[\s\S]*?\.settings-section-tabs \{[\s\S]*?display: none/);
  assert.match(cssSource, /@media \(max-width: 640px\)[\s\S]*?\.settings-mobile-section-picker \{[\s\S]*?display: block/);
  assert.doesNotMatch(panelSource, /width: isMobile \? "100%" : 188/);
  assert.match(panelSource, /<main className="settings-dialog-main">/);
  assert.doesNotMatch(panelSource, /<style>/);
  assert.doesNotMatch(panelSource, /style=\{\{/);
});

test("labels agent profiles as sub-agents", () => {
  assert.match(enSource, /"common\.agents": "Sub-agents"/);
  assert.match(enSource, /"agents\.new": "New sub-agent"/);
  assert.match(zhSource, /"common\.agents": "子代理"/);
  assert.match(zhSource, /"agents\.new": "新建子代理"/);
});

test("uses the same Lucide robot for the sub-agents tab and child sessions", () => {
  const robotGlyph = /<UiIcon icon=\{LucideBot\}/;
  assert.match(panelSource, robotGlyph);
  assert.match(sidebarSource, robotGlyph);
  assert.match(panelSource, /section === "agents"[\s\S]*?className="settings-section-icon is-agent"/);
  assert.match(cssSource, /\.settings-section-icon\.is-agent \{[\s\S]*?transform: scale\(1\.25\)/);
});

test("uses the compact controls glyph for General", () => {
  assert.match(panelSource, /section === "general"[\s\S]*?<UiIcon icon=\{LucideSlidersHorizontal\}/);
});
