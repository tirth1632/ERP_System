"use client";

import { useEffect, useRef } from "react";

const HRM_LIVE_UPDATE_EVENT = "joyus:hrm-live-update";

// DOM events only reach the current window. Refresh visible HRM views for changes made on other devices.
export function useHrmPolling(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) emitHrmLiveUpdate("remote");
    }, 15000);
    return () => clearInterval(timer);
  }, [enabled]);
}

export interface HrmLiveUpdateDetail {
  source?: string;
  ts: number;
}

/**
 * Notify mounted HRM components (top KPI summary, active tab panels, and drawers)
 * that server data changed so they can refresh immediately without a full page reload.
 */
export function emitHrmLiveUpdate(source?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<HrmLiveUpdateDetail>(HRM_LIVE_UPDATE_EVENT, {
      detail: { source, ts: Date.now() },
    })
  );
}

/**
 * Subscribe a loader callback to live cross-module HRM updates as well as
 * browser window focus / tab visibility returns (preventing stale views).
 */
export function useHrmLiveRefresh(
  onRefresh: () => void | Promise<void>,
  options?: {
    ignoreSource?: string;
    refreshOnFocus?: boolean;
  }
): void {
  const cbRef = useRef(onRefresh);
  cbRef.current = onRefresh;

  const ignoreSource = options?.ignoreSource;
  const refreshOnFocus = options?.refreshOnFocus ?? true;

  useEffect(() => {
    let lastRunAt = 0;

    const trigger = () => {
      const now = Date.now();
      if (now - lastRunAt < 250) return;
      lastRunAt = now;
      void cbRef.current();
    };

    const handleLiveEvent = (event: Event) => {
      const custom = event as CustomEvent<HrmLiveUpdateDetail>;
      if (ignoreSource && custom.detail?.source === ignoreSource) return;
      trigger();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        trigger();
      }
    };

    window.addEventListener(HRM_LIVE_UPDATE_EVENT, handleLiveEvent);
    if (refreshOnFocus) {
      window.addEventListener("focus", trigger);
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      window.removeEventListener(HRM_LIVE_UPDATE_EVENT, handleLiveEvent);
      if (refreshOnFocus) {
        window.removeEventListener("focus", trigger);
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, [ignoreSource, refreshOnFocus]);
}
