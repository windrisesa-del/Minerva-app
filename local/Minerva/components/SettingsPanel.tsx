"use client";

import { Archive as LucideArchive, Bot as LucideBot, Cpu as LucideCpu, FileCheckCorner as LucideFileCheckCorner, Layers as LucideLayers, Monitor as LucideMonitor, Moon as LucideMoon, Plug as LucidePlug, ScrollText as LucideScrollText, SlidersHorizontal as LucideSlidersHorizontal, Sun as LucideSun, Wrench as LucideWrench, X as LucideX } from "lucide-react";
import { UiIcon } from "./UiIcon";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useSettingsResource } from "@/hooks/useSettingsResource";
import type { SystemInfoLoader } from "@/hooks/useAgentSession";
import { settingsCache, settingsKeys } from "@/lib/settings-cache";
import { useTheme, type ThemePreference } from "@/hooks/useTheme";
import { sendAgentCommand } from "@/lib/agent-client";
import type { ShellToolSettingsResponse } from "@/lib/api-types";
import type { SettingsSection } from "@/lib/settings-navigation";
import type { ToolEntry } from "@/lib/tool-presets";
import { ModelsConfig } from "./ModelsConfig";
import { loadSkills, SkillsConfig } from "./SkillsConfig";
import { loadPlugins, PluginsConfig } from "./PluginsConfig";
import { SystemPromptPanel } from "./SystemPromptPanel";
import { ToolDefinitionsPanel } from "./ToolDefinitionsPanel";
import { ConfigSwitch } from "./SettingsUi";
import { ArchivedItemsSettings } from "./ArchivedItemsSettings";
import { GradingWorkSettings } from "./GradingWorkSettings";

interface Props {
  cwd: string | null;
  sessionId: string | null;
  initialSection: SettingsSection;
  hasChat: boolean;
  systemPrompt: string | null;
  systemTools: ToolEntry[] | null;
  systemInfoLoading: boolean;
  onRequestSystemInfo: SystemInfoLoader;
  onClose: () => void;
  onSessionReloaded: () => void;
  onArchivesChanged: () => void;
  onModelsChanged: () => void;
  soundEnabled: boolean;
  onSoundToggle: () => void;
}

export function SettingsSectionIcon({ section, size = 16, strokeWidth = 1.8 }: { section: SettingsSection; size?: number; strokeWidth?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "settings-section-icon",
  };

  if (section === "general") return <UiIcon icon={LucideSlidersHorizontal} {...common} />;
  if (section === "archives") return <UiIcon icon={LucideArchive} {...common} />;
  if (section === "grading") return <UiIcon icon={LucideFileCheckCorner} {...common} />;
  if (section === "system") return <UiIcon icon={LucideScrollText} {...common} />;
  if (section === "tools") return <UiIcon icon={LucideWrench} {...common} />;
  if (section === "models") return <UiIcon icon={LucideCpu} {...common} />;
  if (section === "skills") return <UiIcon icon={LucideLayers} {...common} />;
  if (section === "agents") return <UiIcon icon={LucideBot} {...common} className="settings-section-icon is-agent" />;
  return <UiIcon icon={LucidePlug} {...common} />;
}

function ThemeIcon({ preference }: { preference: ThemePreference }) {
  if (preference === "light") {
    return <UiIcon icon={LucideSun} aria-hidden="true" width="17" height="17" />;
  }
  if (preference === "dark") {
    return <UiIcon icon={LucideMoon} aria-hidden="true" width="17" height="17" />;
  }
  return <UiIcon icon={LucideMonitor} aria-hidden="true" width="17" height="17" />;
}

async function loadShellSettings(): Promise<ShellToolSettingsResponse> {
  const response = await fetch("/api/tools/settings");
  const data = await response.json() as ShellToolSettingsResponse & { error?: string };
  if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

function GeneralSettings({ sessionId, onSessionReloaded, soundEnabled, onSoundToggle, active }: Pick<Props, "sessionId" | "onSessionReloaded" | "soundEnabled" | "onSoundToggle"> & { active: boolean }) {
  const { locale, setLocale, supportedLocales, t } = useI18n();
  const { preference, setThemePreference } = useTheme();
  const shellResource = useSettingsResource(settingsKeys.shell, loadShellSettings, { active });
  const shellSettings = shellResource.data;
  const [shellSaving, setShellSaving] = useState(false);
  const [shellError, setShellError] = useState<string | null>(null);
  const themeOptions: { id: ThemePreference; label: string }[] = [
    { id: "light", label: t("settings.themeLight") },
    { id: "dark", label: t("settings.themeDark") },
    { id: "auto", label: t("settings.themeSystem") },
  ];

  const togglePowerShell = async (enabled: boolean) => {
    setShellSaving(true);
    setShellError(null);
    try {
      const response = await fetch("/api/tools/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await response.json() as ShellToolSettingsResponse & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
      shellResource.update(data);
      if (sessionId) {
        await sendAgentCommand(sessionId, { type: "reload" });
        onSessionReloaded();
      }
    } catch (cause) {
      setShellError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setShellSaving(false);
    }
  };

  return (
    <div className="settings-general settings-general-preferences">
      <h2 className="settings-general-title">{t("settings.general")}</h2>
      {!shellSettings && shellResource.error && <p role="alert" className="settings-general-error">{shellResource.error}</p>}

      <section className="settings-general-section">
        <div className="settings-general-copy">
          <h3 className="settings-general-heading">{t("settings.appearance")}</h3>
          <p className="settings-general-description">{t("settings.appearanceDescription")}</p>
        </div>
        <div className="settings-general-control">
          <div role="radiogroup" aria-label={t("settings.appearance")} className="settings-theme-options">
            {themeOptions.map((option) => {
              const selected = preference === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setThemePreference(option.id)}
                  className="settings-theme-option"
                >
                  <ThemeIcon preference={option.id} />
                  <span className="settings-theme-option-label">{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {shellSettings?.isWindows && (
        <section className="settings-general-section">
          <div className="settings-general-copy">
            <h3 className="settings-general-heading">{t("settings.shellTool")}</h3>
            <p className="settings-general-description">{t("settings.shellToolDescription")}</p>
          </div>
          <div className="settings-general-control">
            <div className="settings-shell-option">
              <span>{t("settings.usePowerShell")}</span>
              <ConfigSwitch
                checked={shellSettings.powerShellEnabled}
                loading={shellSaving}
                label={t("settings.usePowerShell")}
                onChange={(enabled) => void togglePowerShell(enabled)}
              />
            </div>
            {(shellError || shellResource.error) && <p role="alert" className="settings-general-error">{shellError || shellResource.error}</p>}
          </div>
        </section>
      )}

      <section className="settings-general-section">
        <div className="settings-general-copy">
          <h3 className="settings-general-heading">{t("common.language")}</h3>
          <p className="settings-general-description">{t("settings.languageDescription")}</p>
        </div>
        <div className="settings-general-control">
          <div role="radiogroup" aria-label={t("common.language")} className="settings-language-options">
            {supportedLocales.map((plugin) => {
              const selected = locale === plugin.id;
              return (
                <button
                  key={plugin.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setLocale(plugin.id as typeof locale)}
                  className="settings-language-option"
                >
                  <span className="settings-language-radio">
                    {selected && <span className="settings-language-radio-dot" />}
                  </span>
                  <span className="settings-language-label">{plugin.label}</span>
                  <span className="settings-language-code">{plugin.id}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="settings-general-section">
        <div className="settings-general-copy">
          <h3 className="settings-general-heading">{t("settings.sound")}</h3>
          <p className="settings-general-description">{t("settings.soundDescription")}</p>
        </div>
        <div className="settings-general-control">
          <div className="settings-shell-option">
            <span>{t("settings.taskSound")}</span>
            <ConfigSwitch checked={soundEnabled} label={t("settings.taskSound")} onChange={onSoundToggle} />
          </div>
        </div>
      </section>
    </div>
  );
}

export function SettingsPanel({
  cwd,
  sessionId,
  initialSection,
  hasChat,
  systemPrompt,
  systemTools,
  systemInfoLoading,
  onRequestSystemInfo,
  onClose,
  onSessionReloaded,
  onArchivesChanged,
  onModelsChanged,
  soundEnabled,
  onSoundToggle,
}: Props) {
  const { t } = useI18n();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [closing, setClosing] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [mountedSections, setMountedSections] = useState<ReadonlySet<SettingsSection>>(
    () => new Set([section]),
  );
  const sections: { id: SettingsSection; label: string; requiresProject: boolean }[] = [
    { id: "general", label: t("settings.general"), requiresProject: false },
    { id: "archives", label: t("settings.archives"), requiresProject: false },
    { id: "grading", label: t("settings.grading"), requiresProject: false },
    { id: "system", label: t("system.label"), requiresProject: false },
    { id: "tools", label: t("tools.label"), requiresProject: false },
    { id: "models", label: t("common.models"), requiresProject: false },
    { id: "skills", label: t("common.skills"), requiresProject: true },
    { id: "plugins", label: t("common.plugins"), requiresProject: true },
  ];

  const requestClose = useCallback(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    setClosing(true);
  }, [onClose]);

  useLayoutEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const nav = dialogRef.current?.querySelector<HTMLElement>(".settings-section-tabs");
    if (!nav) return;

    const syncIndicator = () => {
      const active = nav.querySelector<HTMLElement>('.settings-section-tab[aria-current="page"]');
      if (!active) return;
      nav.style.setProperty("--settings-tab-indicator-y", `${active.offsetTop}px`);
      nav.style.setProperty("--settings-tab-indicator-h", `${active.offsetHeight}px`);
      nav.dataset.indicatorReady = "true";
    };

    syncIndicator();
    let frameId = 0;
    if (nav.dataset.indicatorAnimated !== "true") {
      frameId = window.requestAnimationFrame(() => {
        nav.dataset.indicatorAnimated = "true";
      });
    }

    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(syncIndicator) : null;
    observer?.observe(nav);
    return () => {
      observer?.disconnect();
      if (frameId) window.cancelAnimationFrame(frameId);
    };
  }, [section, cwd]);

  useEffect(() => {
    if (!closing) return;
    // The transition can be skipped if the dialog closes before its first paint.
    const fallback = window.setTimeout(onClose, 260);
    return () => window.clearTimeout(fallback);
  }, [closing, onClose]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      requestClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [requestClose]);

  useEffect(() => {
    if (cwd || (section !== "skills" && section !== "plugins")) return;
    setSection("general");
    setMountedSections((current) => new Set(current).add("general"));
  }, [cwd, section]);

  useEffect(() => {
    if (!hasChat || (section !== "system" && section !== "tools")) return;
    void onRequestSystemInfo();
  }, [hasChat, onRequestSystemInfo, section]);

  useEffect(() => {
    if (closing) return;
    let cancelled = false;
    const canPrefetch = () => !cancelled && document.visibilityState === "visible";
    // Leave the opening transition time to paint before starting the reads.
    const timer = window.setTimeout(async () => {
      if (!canPrefetch()) return;
      if (hasChat && sessionId) await onRequestSystemInfo(true).catch(() => {});
      if (!cwd || !canPrefetch()) return;
      await settingsCache.load(settingsKeys.plugins(cwd), () => loadPlugins(cwd)).catch(() => {});
      if (!canPrefetch()) return;
      await settingsCache.load(settingsKeys.skills(cwd), () => loadSkills(cwd)).catch(() => {});
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [closing, cwd, hasChat, onRequestSystemInfo, sessionId]);

  const activateSection = (nextSection: SettingsSection) => {
    if (nextSection !== section) {
      dialogRef.current?.setAttribute("data-section-switched", "true");
    }
    setMountedSections((current) => new Set(current).add(nextSection));
    setSection(nextSection);
  };

  const sectionHost = (id: SettingsSection, content: ReactNode) => mountedSections.has(id) ? (
    <div
      key={id}
      hidden={section !== id}
      className="settings-section-host"
    >
      {content}
    </div>
  ) : null;

  return (
    <div
      className="settings-dialog-backdrop"
      data-closing={closing ? "" : undefined}
      onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}
    >
      <div
        ref={dialogRef}
        id="minerva-settings"
        className="settings-dialog-surface"
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        tabIndex={-1}
        inert={closing}
        onTransitionEnd={(event) => {
          if (closing && event.target === event.currentTarget && event.propertyName === "transform") onClose();
        }}
      >
        <div className="settings-dialog-header">
          <strong className="settings-dialog-title">{t("settings.title")}</strong>
          <select
            aria-label={t("settings.title")}
            value={section}
            onChange={(event) => activateSection(event.target.value as SettingsSection)}
            className="settings-mobile-section-picker"
          >
            {sections.map((item) => (
              <option key={item.id} value={item.id} disabled={item.requiresProject && !cwd}>
                {item.label}
              </option>
            ))}
          </select>
          <button type="button" onClick={requestClose} title={t("i18n.close")} aria-label={t("i18n.close")} className="config-close-button settings-dialog-close"><UiIcon icon={LucideX} size={14} /></button>
        </div>

        <nav aria-label={t("settings.title")} className="settings-section-tabs">
          {sections.map((item) => {
            const selected = section === item.id;
            const disabled = item.requiresProject && !cwd;
            return (
              <button
                key={item.id}
                type="button"
                className="settings-section-tab"
                disabled={disabled}
                title={disabled ? t("settings.projectRequired") : item.label}
                aria-current={selected ? "page" : undefined}
                onClick={() => activateSection(item.id)}
              >
                <SettingsSectionIcon section={item.id} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <main className="settings-dialog-main">
          {sectionHost("general", <GeneralSettings active={section === "general"} sessionId={sessionId} onSessionReloaded={onSessionReloaded} soundEnabled={soundEnabled} onSoundToggle={onSoundToggle} />)}
          {sectionHost("archives", <ArchivedItemsSettings active={section === "archives"} onChanged={onArchivesChanged} />)}
          {sectionHost("grading", <GradingWorkSettings active={section === "grading"} />)}
          {sectionHost("system", hasChat
            ? <SystemPromptPanel loading={systemInfoLoading} prompt={systemPrompt} translate={t} />
            : <div className="settings-inspect-empty">{t("settings.sessionRequired")}</div>)}
          {sectionHost("tools", hasChat
            ? <ToolDefinitionsPanel loading={systemInfoLoading} tools={systemTools} translate={t} />
            : <div className="settings-inspect-empty">{t("settings.sessionRequired")}</div>)}
          {sectionHost("models", <ModelsConfig embedded key={cwd ?? ""} active={section === "models"} cwd={cwd} onClose={requestClose} onChanged={onModelsChanged} />)}
          {cwd && sectionHost("skills", <SkillsConfig embedded key={cwd} active={section === "skills"} cwd={cwd} onClose={requestClose} onResourcesChanged={onModelsChanged} />)}
          {cwd && sectionHost("plugins", <PluginsConfig embedded key={cwd} active={section === "plugins"} cwd={cwd} sessionId={sessionId} onClose={requestClose} onReloaded={onSessionReloaded} onResourcesChanged={onModelsChanged} />)}
        </main>
      </div>
    </div>
  );
}
