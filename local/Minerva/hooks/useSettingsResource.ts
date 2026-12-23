"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { settingsCache, type SettingsLoader, type SettingsSnapshot } from "../lib/settings-cache";

export interface SettingsResourceOptions {
  active?: boolean;
  maxAgeMs?: number;
}

export interface SettingsResource<T> {
  data: T | undefined;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<T>;
  update: (value: T) => void;
}

// SSR must not expose another render's module-level cache or allocate snapshots.
const SERVER_SNAPSHOT: SettingsSnapshot<never> = Object.freeze({
  data: undefined,
  error: null,
  fetching: false,
  invalidated: 0,
});
const getServerSnapshot = () => SERVER_SNAPSHOT;

export function useSettingsResource<T>(
  key: string,
  loader: SettingsLoader<T>,
  { active = true, maxAgeMs }: SettingsResourceOptions = {},
): SettingsResource<T> {
  const latest = useRef({ loader, maxAgeMs });
  useEffect(() => {
    latest.current = { loader, maxAgeMs };
  }, [loader, maxAgeMs]);

  const subscribe = useCallback((listener: () => void) => (
    settingsCache.subscribe(key, listener)
  ), [key]);
  const getSnapshot = useCallback(() => settingsCache.getSnapshot<T>(key), [key]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!active) return;
    const current = latest.current;
    // Background failures are exposed through the store, without an unhandled
    // rejection or an effect loop driven by fetching/error/data changes.
    void settingsCache.load(key, current.loader, { maxAgeMs: current.maxAgeMs }).catch(() => {});
  }, [active, key, snapshot.invalidated]);

  const refresh = useCallback(() => (
    settingsCache.load(key, loader, { force: true, maxAgeMs })
  ), [key, loader, maxAgeMs]);
  const update = useCallback((value: T) => settingsCache.write(key, value), [key]);

  return {
    data: snapshot.data,
    loading: active && snapshot.data === undefined && (snapshot.fetching || snapshot.error === null),
    refreshing: snapshot.data !== undefined && snapshot.fetching,
    error: snapshot.error,
    refresh,
    update,
  };
}
