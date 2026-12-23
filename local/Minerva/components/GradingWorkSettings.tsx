"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useSettingsResource } from "@/hooks/useSettingsResource";
import { settingsKeys } from "@/lib/settings-cache";
import { GRADING_ROLES, GRADING_REQUIRES_IMAGES, type GradingModelSettings, type GradingModelChoice, type GradingModelRef, type GradingThinkingLevel } from "@/lib/grading-model-config";

const modelKey = (model: GradingModelRef | null) => model ? JSON.stringify([model.provider, model.modelId]) : "";
function ModelPicker({ value, models, followLabel, label, disabled, onChange }: {
  value: GradingModelRef | null; models: GradingModelChoice[]; followLabel?: string; label: string; disabled: boolean;
  onChange: (model: GradingModelRef | null) => void;
}) {
  const { t } = useI18n();
  const known = !value || models.some(m => modelKey(m) === modelKey(value));
  const providers = [...new Set(models.map(m => m.provider))];
  return <select className="grading-settings-select" aria-label={label} value={modelKey(value)} disabled={disabled} onChange={event => {
    const found = models.find(model => modelKey(model) === event.target.value);
    onChange(found ? { provider: found.provider, modelId: found.modelId } : null);
  }}>
    <option value="" disabled={!followLabel}>{followLabel ?? t("grading.selectModel")}</option>
    {!known && value && <option value={modelKey(value)}>{value.provider} / {value.modelId} · {t("grading.unavailable")}</option>}
    {providers.map(provider => <optgroup key={provider} label={provider}>
      {models.filter(m => m.provider === provider).map(model => <option key={modelKey(model)} value={modelKey(model)}>{model.name} · {model.provider}</option>)}
    </optgroup>)}
  </select>;
}

interface GradingSettingsData { settings: GradingModelSettings; models: GradingModelChoice[] }

async function loadGradingSettings(): Promise<GradingSettingsData> {
  const response = await fetch("/api/grading/settings", { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

export function GradingWorkSettings({ active = true }: { active?: boolean }) {
  const { t } = useI18n();
  const resource = useSettingsResource(settingsKeys.grading, loadGradingSettings, { active });
  const [settings, setSettingsState] = useState<GradingModelSettings | null>(() => resource.data?.settings ?? null);
  const [saved, setSaved] = useState<GradingModelSettings | null>(() => resource.data?.settings ?? null);
  const settingsRef = useRef(settings);
  const savedRef = useRef(saved);
  const savingRef = useRef(false);
  const models = resource.data?.models ?? [];
  const loading = resource.loading;
  const setSettings = (next: GradingModelSettings) => {
    settingsRef.current = next;
    setSettingsState(next);
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(false);
  useEffect(() => {
    if (!resource.data || savingRef.current || JSON.stringify(settingsRef.current) !== JSON.stringify(savedRef.current)) return;
    settingsRef.current = resource.data.settings;
    savedRef.current = resource.data.settings;
    setSettingsState(resource.data.settings);
    setSaved(resource.data.settings);
  }, [resource.data]);
  const load = async () => {
    setError(null);
    try { await resource.refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const save = async () => {
    if (!settings) return;
    savingRef.current = true;
    setSaving(true); setError(null); setNotice(false);
    try {
      const response = await fetch("/api/grading/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setSettings(body.settings);
      savedRef.current = body.settings;
      setSaved(body.settings);
      resource.update(body);
      setNotice(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);
  return <div className="settings-general grading-work-settings">
    <h2 className="settings-general-title">{t("settings.grading")}</h2>
    <p className="grading-settings-intro">{t("grading.description")}</p>
    {(error || resource.error) && <p className="settings-general-error" role="alert">{error || resource.error}</p>}
    {loading ? <p role="status">{t("grading.loading")}</p> : settings ? <>
      <section className="settings-general-section">
        <div className="settings-general-copy"><h3 className="settings-general-heading">{t("grading.defaultModel")}</h3><p className="settings-general-description">{t("grading.defaultDescription")}</p></div>
        <div className="settings-general-control"><ModelPicker label={t("grading.defaultModel")} value={settings.defaultModel} models={models} disabled={saving} onChange={defaultModel => {
          const levels = models.find(model => modelKey(model) === modelKey(defaultModel))?.thinkingLevels ?? [];
          setSettings({ ...settings, defaultModel, agents: Object.fromEntries(GRADING_ROLES.map(role => {
            const preference = settings.agents[role];
            return [role, preference.model || preference.thinkingLevel === null || levels.includes(preference.thinkingLevel)
              ? preference : { ...preference, thinkingLevel: null }];
          })) as GradingModelSettings["agents"] });
          setNotice(false);
        }} /></div>
      </section>
      {GRADING_ROLES.map(role => {
        const preference = settings.agents[role];
        const effective = preference.model ?? settings.defaultModel;
        const choices = models.filter(model => !GRADING_REQUIRES_IMAGES[role] || model.input.includes("image"));
        const model = models.find(model => modelKey(model) === modelKey(effective));
        const levels = model?.thinkingLevels ?? [];
        const change = (patch: Partial<typeof preference>) => {
          setSettings({ ...settings, agents: { ...settings.agents, [role]: { ...preference, ...patch } } });
          setNotice(false);
        };
        return <section className="settings-general-section" key={role}>
          <div className="settings-general-copy"><h3 className="settings-general-heading">{t(`grading.${role}`)}</h3><p className="settings-general-description">{t(`grading.${role}Description`)}</p></div>
          <div className="settings-general-control grading-settings-controls">
            <ModelPicker label={t(`grading.${role}`)} value={preference.model} models={choices} followLabel={t("grading.followDefault")} disabled={saving} onChange={model => change({ model, thinkingLevel: null })} />
            <p className="settings-general-description grading-settings-effective">{effective ? `${effective.provider} / ${effective.modelId}` : t("grading.selectModel")}</p>
            {levels.length > 1 || (preference.thinkingLevel !== null && !levels.includes(preference.thinkingLevel)) ? <label className="grading-settings-thinking"><span>{t("grading.thinking")}</span><select className="grading-settings-select" value={preference.thinkingLevel ?? ""} disabled={saving} onChange={event => change({ thinkingLevel: (event.target.value || null) as GradingThinkingLevel | null })}>
              <option value="">{t(role === "adapter" ? "grading.autoAdapter" : "grading.autoThinking")}</option>
              {preference.thinkingLevel && !levels.includes(preference.thinkingLevel) && <option value={preference.thinkingLevel}>{preference.thinkingLevel} · {t("grading.unavailable")}</option>}
              {levels.map(level => <option value={level} key={level}>{level}</option>)}
            </select></label> : <p className="settings-general-description">{t("grading.noThinking")}</p>}
          </div>
        </section>;
      })}
      <div className="grading-settings-footer">
        <p className="settings-general-description">{t("grading.newImportsOnly")}</p>
        <div className="grading-settings-actions">
          <button type="button" className="settings-confirm-secondary" disabled={saving || dirty} onClick={() => void load()}>{t("grading.reloadModels")}</button>
          <button type="button" className="config-button config-button-primary" disabled={saving || !dirty || models.length === 0} onClick={() => void save()}>{t(saving ? "grading.saving" : "grading.save")}</button>
        </div>
      </div>
      {notice && <p className="grading-settings-notice" role="status">{t("grading.saved")}</p>}
    </> : <button type="button" className="settings-confirm-secondary" onClick={() => void load()}>{t("grading.retry")}</button>}
  </div>;
}
