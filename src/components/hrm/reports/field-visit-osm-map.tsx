"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export interface FieldVisitMapPoint {
  id: string;
  employeeName: string;
  empCode: string;
  customerName: string;
  city: string;
  visitDate: string;
  latitude: number | null;
  longitude: number | null;
  address: string | null;
}

/**
 * Pure OpenStreetMap + Leaflet map for HRM Field Visit analytics (strictly no Google Maps).
 */
export function FieldVisitOsmMap({ visits }: { visits: FieldVisitMapPoint[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let mapInstance: import("leaflet").Map | null = null;
    let cancelled = false;
    const hostEl = containerRef.current;

    async function init() {
      const L = (await import("leaflet")).default;
      if (cancelled || !hostEl || !hostEl.isConnected) return;
      const host = hostEl as HTMLDivElement & { _leaflet_id?: number };
      if (host._leaflet_id !== undefined) host._leaflet_id = undefined;

      const geoVisits = visits.filter((v) => v.latitude !== null && v.longitude !== null);
      const center: [number, number] =
        geoVisits.length > 0
          ? [geoVisits[0].latitude!, geoVisits[0].longitude!]
          : [23.0225, 72.5714];

      mapInstance = L.map(hostEl, {
        zoomAnimation: false,
        fadeAnimation: false,
        markerZoomAnimation: false,
      }).setView(center, 11, { animate: false });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19,
      }).addTo(mapInstance);

      const bounds: [number, number][] = [];
      for (const v of geoVisits) {
        const lat = v.latitude!;
        const lng = v.longitude!;
        bounds.push([lat, lng]);
        L.circleMarker([lat, lng], {
          radius: 7,
          color: "#0f766e",
          fillColor: "#14b8a6",
          fillOpacity: 0.85,
          weight: 2,
        })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.4">
              <strong>${v.employeeName} (${v.empCode})</strong><br/>
              Client: ${v.customerName} (${v.city})<br/>
              Date: ${v.visitDate}<br/>
              ${v.address ?? `${lat.toFixed(4)}, ${lng.toFixed(4)}`}
            </div>`
          )
          .addTo(mapInstance);
      }
      if (bounds.length > 1) {
        mapInstance.fitBounds(bounds, { padding: [30, 30], maxZoom: 14, animate: false });
      }
    }

    void init();

    return () => {
      cancelled = true;
      if (mapInstance) {
        try {
          mapInstance.stop();
          mapInstance.off();
          mapInstance.remove();
        } catch {
          // ignore cleanup race
        }
      }
      if (hostEl) {
        (hostEl as HTMLDivElement & { _leaflet_id?: number })._leaflet_id = undefined;
      }
    };
  }, [visits]);

  return (
    <div
      ref={containerRef}
      className="h-72 w-full rounded-lg border border-slate-200 overflow-hidden z-0"
    />
  );
}
