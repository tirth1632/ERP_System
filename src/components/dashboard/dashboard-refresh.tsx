"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function DashboardRefresh({ version, updatedAt, deadlines }: {
  version: string | null;
  updatedAt: string;
  deadlines: (number | undefined)[];
}) {
  const router = useRouter();
  const rendered = Date.parse(updatedAt);
  const istOffset = 330 * 60000;
  const midnight = (Math.floor((rendered + istOffset) / 86400000) + 1) * 86400000 - istOffset;
  const next = deadlines.reduce<number>((at, value) =>
    value && value >= rendered ? Math.min(at, value) : at, midnight);

  useEffect(() => {
    let stream: EventSource | undefined;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout>;
    let pending = false;

    function disconnect() {
      stream?.close();
      stream = undefined;
      clearTimeout(fallback);
      clearTimeout(deadline);
      fallback = undefined;
    }
    function refresh() {
      if (pending || document.hidden || !navigator.onLine) return;
      pending = true;
      disconnect();
      router.refresh();
      // Recover if navigation failed and the server component never updated.
      fallback = setTimeout(() => { pending = false; connect(); }, 30000);
    }
    function connect() {
      disconnect();
      pending = false;
      if (document.hidden || !navigator.onLine) return;
      // A reminder, tracking status or IST date can change without a database write.
      deadline = setTimeout(refresh, Math.max(0, next - Date.now() + 500));
      if (!version || !window.EventSource) {
        fallback = setTimeout(refresh, 60000);
        return;
      }
      const source = new EventSource("/api/dashboard/changes");
      stream = source;
      source.onmessage = event => {
        if (source !== stream) return;
        clearTimeout(fallback);
        fallback = undefined;
        if (event.data !== version) refresh();
      };
      source.onerror = () => {
        // EventSource reconnects automatically. Fall back if streaming stays down.
        if (source === stream && !fallback) fallback = setTimeout(refresh, 60000);
      };
    }
    connect();
    document.addEventListener("visibilitychange", connect);
    window.addEventListener("online", connect);
    window.addEventListener("offline", disconnect);
    window.addEventListener("pageshow", connect);
    return () => {
      disconnect();
      document.removeEventListener("visibilitychange", connect);
      window.removeEventListener("online", connect);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("pageshow", connect);
    };
  }, [router, version, next, updatedAt]);
  return null;
}
