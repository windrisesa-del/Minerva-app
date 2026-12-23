# Sidebar row dimensions — design QA (2026-10-12)

Source visual truth: C:/Users/myjz_/AppData/Local/Temp/codex-clipboard-9fc848e3-b821-4d54-b950-df72c7c2b895.png (316 x 178 pixels, partial sidebar crop; source CSS viewport/DPR unavailable).
Implementation: artifacts/codex-sidebar-size/after-full.png (1280 x 720 pixels from the in-app browser; CSS viewport 1280 x 720, DPR 1.5; capture output is CSS-sized).
State: light theme, expanded project, first project conversation selected. Reference and implementation use their own existing content; the real Minerva project has one conversation, while the reference has three.

Density normalization: reference crop width 316 normalized to the current sidebar width 259 (scale 0.8196202532). Reference row pitch is approximately 44 source pixels, about 36 normalized pixels. Typography and alignment were compared at that normalized size, rather than assuming a known source OS scale.
Full-view comparison: artifacts/codex-sidebar-size/full-comparison.png.
Focused comparison: artifacts/codex-sidebar-size/comparison-02.png; common project header plus first selected conversation. Additional reference conversations are shown only as context, not invented in Minerva.

## Findings and comparison history
- Iteration 1, comparison-01.png: [P2] Titles were smaller and the selected conversation background started too far to the right. Current 14px titles did not match the normalized reference; card inset was 26px.
- Fixes: shared 16px font, 22px line height, 36px fixed row height; 18px supplied folder icon; project/conversation title x=47px; selected background x=8px with 12px rounding. Project and recent conversations share SessionItem and the same sizing variables. Metadata moved to the hover title; running/unread indicators remain on the row.
- Iteration 2, comparison-02.png: the common project header and selected conversation match the normalized row density, title size and indentation. No actionable P0/P1/P2 mismatch within the requested dimensions remains.
- Intentional scope: Minerva colors, existing content and action buttons remain. The selected fill and text color do not copy Codex's palette. No sidebar-width or app-wide font change was requested.

## Interaction checks
- All loaded project/recent conversation rows measure 36px high and use 16px titles.
- Project header measures 36px high. Project name and project conversation text both start at x=47px.
- Conversation selection works; hover action buttons are visible; rename input opens and cancels with Escape without submitting changes.
- Timestamp and message count remain available in each conversation's native hover description.
- Browser error log is empty. Scoped TypeScript, focused ESLint and 21 existing UI/style regression checks passed.

## Follow-up polish
Source viewport/DPR is not known, so this matches the supplied crop's normalized visual dimensions, not an independently measured Codex runtime specification. No blocking follow-up remains.

final result: passed

---

# General settings typography — design QA (2026-10-14)

Source visual truth: `C:/Users/myjz_/AppData/Local/Temp/codex-clipboard-5a109254-942e-4d1a-953f-a94f9fc54608.png` (1076 × 1041 screenshot crop; source DPR unknown).
Implementation: `artifacts/settings-typography/final.png` (1080 × 1044 dialog crop from a 1943 × 1244 CSS viewport, DPR 1). The reference and final modal widths differ by 4 px; no scaling was applied to either source in the comparison.
State: Settings → General, light theme, Simplified Chinese, PowerShell and sound disabled. No preferences were changed during verification.

Full-view comparison evidence: `artifacts/settings-typography/source-comparison.png` places the supplied screenshot and final rendered dialog together. Additional matched 1280 × 720 viewport captures are `before.png`, `after.png`, and `comparison.png` in that directory. Focused 1:1 copy-column evidence: `comparison-detail.png`.

Findings and fixes:
- Original section headings mixed display-serif styling with small UI text. General now uses the existing UI font stack: page title 20/28 px at 600, section headings 15/24 px at 600, option labels 14/22 px at 400, descriptions 13/21 px at 400. Settings title is 18/26 px at 600; tabs are 13/20 px, selected tab 600.
- Original 11 px descriptions used the dim token. They now use the existing muted token, with no palette or theme changes. Language codes are 11/18 px with the muted token.
- Copy, icons, control heights (theme 42 px, language 44 px), column widths, separators, and selected colors are retained. The longer Shell description naturally wraps to two lines. The scope class keeps General typography separate from grading settings.

Required fidelity surfaces:
- Fonts/typography: computed family, size, weight, line height, letter spacing, and wrapping verified; the visible hierarchy is intentional.
- Spacing/layout rhythm: columns, padding, row controls, and separators retained; sections grow naturally with larger text. No horizontal overflow. The 720 px high viewport scrolls to the sound row; all four sections fit in the final taller viewport.
- Colors/tokens: existing background, text, muted, accent, border, and selected tokens retained; descriptions intentionally use stronger contrast.
- Image quality/assets: no image assets added or modified; existing Lucide icons retained.
- Copy/content: unchanged.

Validation: CSS parsing, focused ESLint, scoped TypeScript, and diff whitespace checks passed. Browser error log was empty. Existing SettingsPanel tests: 10/11 passed; the failure expects `setSettingsSection(section)` in AppShell, an old sidebar-shortcut assertion unrelated to the changed typography (AppShell was not edited in this task). No new tests were added. Mobile layout and dark theme were not separately exercised.

Comparison history: the before/after comparison confirmed the intended font changes. The final source comparison found no actionable P0/P1/P2 layout or typography regression within this scoped change. No further visual repair iteration was needed.

final result: passed
