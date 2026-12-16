"use client";

import { useSyncExternalStore } from "react";
import { useI18n } from "@/hooks/useI18n";

type WindowCommand = "minimize" | "toggle-maximize" | "close" | "resize-top";
type DesktopHostWindow = Window & {
  __minervaWindowMaximized?: boolean;
  chrome?: { webview?: { postMessage: (message: string) => void } };
};

function sendWindowCommand(command: WindowCommand) {
  (window as DesktopHostWindow).chrome?.webview?.postMessage("minerva-window:" + command);
}

function subscribeToWindowState(notify: () => void) {
  window.addEventListener("minerva-window-state", notify);
  return () => window.removeEventListener("minerva-window-state", notify);
}

function getWindowMaximized() {
  return (window as DesktopHostWindow).__minervaWindowMaximized === true;
}

export function DesktopWindowChrome() {
  const { t } = useI18n();
  const maximized = useSyncExternalStore(subscribeToWindowState, getWindowMaximized, () => false);
  const minimize = t("desktop.minimizeWindow");
  const maximize = t(maximized ? "desktop.restoreWindow" : "desktop.maximizeWindow");
  const close = t("desktop.closeWindow");

  return (
    <div className="minerva-desktop-window-chrome">
      <div className="minerva-desktop-window-grip" aria-hidden="true"
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          sendWindowCommand("resize-top");
        }}>
        <span /><span /><span />
      </div>
      <div className="minerva-desktop-window-buttons">
        <button type="button" className="minerva-desktop-caption-button" data-minerva-window-action="minimize"
          aria-label={minimize} title={minimize} onClick={() => sendWindowCommand("minimize")}>
          <span aria-hidden="true">{"\uE921"}</span>
        </button>
        <button type="button" className="minerva-desktop-caption-button" data-minerva-window-action="toggle-maximize"
          aria-label={maximize} title={maximize} onClick={() => sendWindowCommand("toggle-maximize")}>
          <span aria-hidden="true">{maximized ? "\uE923" : "\uE922"}</span>
        </button>
        <button type="button" className="minerva-desktop-caption-button" data-minerva-window-action="close"
          aria-label={close} title={close} onClick={() => sendWindowCommand("close")}>
          <span aria-hidden="true">{"\uE8BB"}</span>
        </button>
      </div>
    </div>
  );
}
