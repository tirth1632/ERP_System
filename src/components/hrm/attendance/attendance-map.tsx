"use client";

import { useEffect, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";

export interface MapPunchPoint {
  id: string;
  employeeName: string;
  empCode: string;
  punchType: string;
  serverTimestamp: string;
  latitude: number;
  longitude: number;
  address: string | null;
  outsideGeofence: boolean;
  faceMatchScore: number | null;
  isFlagged: boolean;
}

export interface MapLocationCircle {
  id: string;
  name: string;
  type?: string;
  address?: string | null;
  city?: string;
  state?: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  selfieRequired?: boolean;
  isGlobal?: boolean;
  isActive?: boolean;
  visitStartAt?: string | null;
  visitDurationMins?: number | null;
  assignedEmployees?: Array<{ id: string; fullName: string; empCode: string }>;
}

type MapLayerMode = "hybrid" | "roadmap";

let googleTilesStatusPromise: Promise<boolean> | null = null;

function fetchGoogleTilesEnabled(): Promise<boolean> {
  if (!googleTilesStatusPromise) {
    googleTilesStatusPromise = fetch("/api/hrm/attendance/map-tiles/status")
      .then((res) => (res.ok ? res.json() : { googleTilesEnabled: false }))
      .then((d) => Boolean(d?.googleTilesEnabled))
      .catch(() => false);
  }
  return googleTilesStatusPromise;
}

function useGoogleTilesStatus(): boolean {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    fetchGoogleTilesEnabled().then((val) => {
      if (active) setEnabled(val);
    });
    return () => {
      active = false;
    };
  }, []);

  return enabled;
}

function applyBaseLayers(
  L: typeof import("leaflet"),
  group: import("leaflet").LayerGroup,
  mode: MapLayerMode,
  useGoogleTiles: boolean
) {
  group.clearLayers();

  if (useGoogleTiles) {
    L.tileLayer(`/api/hrm/attendance/map-tiles/${mode}/{z}/{x}/{y}`, {
      attribution: "&copy; Google Maps",
      maxZoom: 20,
    }).addTo(group);
    return;
  }

  if (mode === "hybrid") {
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        attribution: "Imagery &copy; Esri",
        maxNativeZoom: 18,
        maxZoom: 19,
      }
    ).addTo(group);

    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
      {
        maxNativeZoom: 17,
        maxZoom: 19,
        opacity: 0.92,
      }
    ).addTo(group);

    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      {
        maxNativeZoom: 17,
        maxZoom: 19,
      }
    ).addTo(group);
    return;
  }

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
  }).addTo(group);
}

function MapModeToggle({
  mode,
  onChange,
  googleActive,
}: {
  mode: MapLayerMode;
  onChange: (next: MapLayerMode) => void;
  googleActive: boolean;
}) {
  return (
    <div
      className="absolute top-3 right-3 z-[400] flex items-center rounded-lg border border-slate-300/90 bg-white/95 p-0.5 shadow-md backdrop-blur-sm text-[11px] font-semibold"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => onChange("hybrid")}
        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
          mode === "hybrid"
            ? "bg-slate-900 text-white shadow-xs"
            : "text-slate-600 hover:text-slate-900"
        }`}
        title={
          googleActive
            ? "Google Satellite + Labels"
            : "Satellite Imagery + Roads & Labels"
        }
      >
        Satellite
      </button>
      <button
        type="button"
        onClick={() => onChange("roadmap")}
        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
          mode === "roadmap"
            ? "bg-slate-900 text-white shadow-xs"
            : "text-slate-600 hover:text-slate-900"
        }`}
        title={googleActive ? "Google Street Map" : "Street Map"}
      >
        Map
      </button>
    </div>
  );
}

function initialsFromName(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

function createSitePinHtml(name: string, isGlobal: boolean, type?: string): string {
  const isField = type === "FIELD_VISIT";
  const bg = isField ? "#0d9488" : isGlobal ? "#d97706" : "#4f46e5";
  const ring = isField ? "#ccfbf1" : isGlobal ? "#fef3c7" : "#e0e7ff";
  const shortTag =
    type === "FIELD_VISIT"
      ? "FLD"
      : type === "PLANT"
      ? "PLT"
      : type === "GODOWN"
      ? "GDN"
      : "OFC";
  return `
    <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
      <div style="background:${bg};color:#fff;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.35);border-radius:9999px;padding:3px 8px;font-size:10px;font-weight:700;white-space:nowrap;display:flex;align-items:center;gap:4px;">
        <span style="background:${ring};color:${bg};border-radius:4px;padding:0 4px;font-size:9px;">${shortTag}</span>
        <span>${name}</span>
      </div>
      <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:7px solid ${bg};margin-top:-1px;"></div>
    </div>
  `;
}

function createPunchPinHtml(point: MapPunchPoint): string {
  const bg = point.isFlagged
    ? "#dc2626"
    : point.outsideGeofence
    ? "#f59e0b"
    : "#16a34a";
  const initials = initialsFromName(point.employeeName);
  return `
    <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
      <div style="width:30px;height:30px;border-radius:9999px;background:${bg};color:#fff;border:2.5px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">
        ${initials}
      </div>
      <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid ${bg};margin-top:-2px;"></div>
    </div>
  `;
}

function safeCreateLeafletMap(
  L: typeof import("leaflet"),
  container: HTMLDivElement,
  center: [number, number],
  zoom: number
): import("leaflet").Map {
  const host = container as HTMLDivElement & { _leaflet_id?: number };
  if (host._leaflet_id !== undefined) {
    host._leaflet_id = undefined;
  }
  return L.map(container, {
    zoomAnimation: false,
    fadeAnimation: false,
    markerZoomAnimation: false,
  }).setView(center, zoom, { animate: false });
}

function safeDestroyLeafletMap(
  mapInstance: import("leaflet").Map | null,
  container: HTMLDivElement | null
) {
  if (!mapInstance) return;
  try {
    mapInstance.closePopup();
    mapInstance.stop();
    mapInstance.off();
    mapInstance.remove();
  } catch {
    // Ignore teardown race when React unmounts an animated Leaflet pane
  }
  if (container) {
    const host = container as HTMLDivElement & { _leaflet_id?: number };
    host._leaflet_id = undefined;
  }
}

export function AttendanceMap({
  punches,
  locations,
  heightClass = "h-[380px]",
  onMapClick,
  onEditLocation,
  draftPin,
}: {
  punches: MapPunchPoint[];
  locations: MapLocationCircle[];
  heightClass?: string;
  onMapClick?: (lat: number, lng: number) => void;
  onEditLocation?: (loc: MapLocationCircle) => void;
  draftPin?: { lat: number; lng: number; radiusMeters?: number } | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseGroupRef = useRef<import("leaflet").LayerGroup | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onEditLocRef = useRef(onEditLocation);
  onMapClickRef.current = onMapClick;
  onEditLocRef.current = onEditLocation;

  const [layerMode, setLayerMode] = useState<MapLayerMode>("hybrid");
  const googleTilesEnabled = useGoogleTilesStatus();
  const layerModeRef = useRef(layerMode);
  const googleTilesRef = useRef(googleTilesEnabled);
  layerModeRef.current = layerMode;
  googleTilesRef.current = googleTilesEnabled;

  useEffect(() => {
    let mapInstance: import("leaflet").Map | null = null;
    let cancelled = false;
    const hostEl = containerRef.current;

    async function init() {
      const L = (await import("leaflet")).default;
      if (cancelled || !hostEl || !hostEl.isConnected) return;
      leafletRef.current = L;

      const defaultCenter: [number, number] = [23.0468, 72.6427];
      const firstPoint = punches[0];
      const firstLoc = locations.find((l) => l.latitude !== null && l.longitude !== null);
      const center: [number, number] = draftPin
        ? [draftPin.lat, draftPin.lng]
        : firstPoint
        ? [firstPoint.latitude, firstPoint.longitude]
        : firstLoc && firstLoc.latitude !== null && firstLoc.longitude !== null
        ? [firstLoc.latitude, firstLoc.longitude]
        : defaultCenter;

      mapInstance = safeCreateLeafletMap(L, hostEl, center, 12);

      const baseGroup = L.layerGroup().addTo(mapInstance);
      baseGroupRef.current = baseGroup;
      applyBaseLayers(L, baseGroup, layerModeRef.current, googleTilesRef.current);

      if (onMapClickRef.current) {
        mapInstance.on("click", (e: import("leaflet").LeafletMouseEvent) => {
          onMapClickRef.current?.(
            Number(e.latlng.lat.toFixed(6)),
            Number(e.latlng.lng.toFixed(6))
          );
        });
      }

      const bounds: [number, number][] = [];

      // 1. Render geofence circle + custom site marker for EVERY location
      for (const loc of locations) {
        if (loc.latitude === null || loc.longitude === null) continue;
        bounds.push([loc.latitude, loc.longitude]);

        const isGlobal = loc.isGlobal !== false;
        const isField = loc.type === "FIELD_VISIT";
        const circleColor = isField ? "#0d9488" : isGlobal ? "#f59e0b" : "#6366f1";
        const fillColor = isField ? "#2dd4bf" : isGlobal ? "#fbbf24" : "#818cf8";
        const scopeLabel = isGlobal
          ? "All Employees"
          : `Assigned: ${(loc.assignedEmployees ?? []).map((e) => e.fullName).join(", ") || "Specific"}`;
        const fieldWindowLabel =
          isField && loc.visitStartAt
            ? `<br/><span style="color:#0f766e;font-weight:600">Scheduled: ${new Date(loc.visitStartAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} (${loc.visitDurationMins ?? 120}m)</span>`
            : "";

        L.circle([loc.latitude, loc.longitude], {
          radius: loc.radiusMeters,
          color: circleColor,
          fillColor,
          fillOpacity: 0.22,
          weight: 2.5,
        }).addTo(mapInstance);

        const siteIcon = L.divIcon({
          className: "",
          html: createSitePinHtml(loc.name, isGlobal, loc.type),
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });

        const popupEl = document.createElement("div");
        popupEl.style.fontSize = "12px";
        popupEl.style.lineHeight = "1.45";
        popupEl.innerHTML = `
          <strong>${loc.name}</strong><br/>
          ${loc.address ? `${loc.address}<br/>` : ""}
          Radius: ${loc.radiusMeters}m &bull; ${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}${fieldWindowLabel}<br/>
          <span style="color:${isField ? "#0f766e" : isGlobal ? "#d97706" : "#4f46e5"};font-weight:600">${scopeLabel}</span>
        `;

        if (onEditLocRef.current) {
          const btn = document.createElement("button");
          btn.textContent = "Edit Location";
          btn.style.marginTop = "6px";
          btn.style.display = "inline-block";
          btn.style.padding = "3px 8px";
          btn.style.fontSize = "11px";
          btn.style.fontWeight = "600";
          btn.style.borderRadius = "6px";
          btn.style.border = "1px solid #cbd5e1";
          btn.style.background = "#f8fafc";
          btn.style.cursor = "pointer";
          btn.onclick = () => onEditLocRef.current?.(loc);
          popupEl.appendChild(document.createElement("br"));
          popupEl.appendChild(btn);
        }

        L.marker([loc.latitude, loc.longitude], { icon: siteIcon })
          .bindPopup(popupEl)
          .addTo(mapInstance);
      }

      // 2. Preview pin if adding/editing
      if (draftPin) {
        bounds.push([draftPin.lat, draftPin.lng]);
        L.circle([draftPin.lat, draftPin.lng], {
          radius: draftPin.radiusMeters || 200,
          color: "#38bdf8",
          fillColor: "#38bdf8",
          fillOpacity: 0.25,
          dashArray: "5,5",
          weight: 2.5,
        }).addTo(mapInstance);
      }

      // 3. Employee punch markers (custom initials pin with status color)
      for (const p of punches) {
        bounds.push([p.latitude, p.longitude]);
        const punchIcon = L.divIcon({
          className: "",
          html: createPunchPinHtml(p),
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });

        L.marker([p.latitude, p.longitude], { icon: punchIcon })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.45">
              <strong>${p.employeeName} (${p.empCode})</strong><br/>
              ${p.punchType.replace(/_/g, " ")} &bull; ${new Date(p.serverTimestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}<br/>
              ${p.address ?? ""}<br/>
              Face score: ${p.faceMatchScore !== null ? Math.round(p.faceMatchScore * 100) + "%" : "—"}
              ${p.outsideGeofence ? "<br/><span style='color:#dc2626;font-weight:600'>Outside Geofence</span>" : ""}
            </div>`
          )
          .addTo(mapInstance);
      }

      if (bounds.length > 1 && !draftPin && hostEl?.isConnected) {
        mapInstance.fitBounds(bounds, { padding: [40, 40], animate: false });
      }
    }

    init();

    return () => {
      cancelled = true;
      baseGroupRef.current = null;
      safeDestroyLeafletMap(mapInstance, hostEl);
    };
  }, [punches, locations, draftPin]);

  // Swap Satellite / Street Map tiles cleanly without resetting map pan/zoom
  useEffect(() => {
    if (leafletRef.current && baseGroupRef.current) {
      applyBaseLayers(
        leafletRef.current,
        baseGroupRef.current,
        layerMode,
        googleTilesEnabled
      );
    }
  }, [layerMode, googleTilesEnabled]);

  return (
    <div className="relative w-full">
      <MapModeToggle
        mode={layerMode}
        onChange={setLayerMode}
        googleActive={googleTilesEnabled}
      />
      <div
        ref={containerRef}
        className={`w-full rounded-xl border border-slate-200 overflow-hidden z-0 ${
          onMapClick ? "cursor-crosshair" : ""
        } ${heightClass}`}
      />
    </div>
  );
}

export function LocationPickerMap({
  latitude,
  longitude,
  radiusMeters,
  isGlobal,
  onPick,
}: {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  isGlobal: boolean;
  onPick: (lat: number, lng: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseGroupRef = useRef<import("leaflet").LayerGroup | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  const [layerMode, setLayerMode] = useState<MapLayerMode>("hybrid");
  const googleTilesEnabled = useGoogleTilesStatus();
  const layerModeRef = useRef(layerMode);
  const googleTilesRef = useRef(googleTilesEnabled);
  layerModeRef.current = layerMode;
  googleTilesRef.current = googleTilesEnabled;

  useEffect(() => {
    let mapInstance: import("leaflet").Map | null = null;
    let cancelled = false;
    const hostEl = containerRef.current;

    async function init() {
      const L = (await import("leaflet")).default;
      if (cancelled || !hostEl || !hostEl.isConnected) return;
      leafletRef.current = L;

      mapInstance = safeCreateLeafletMap(L, hostEl, [latitude, longitude], 15);
      const baseGroup = L.layerGroup().addTo(mapInstance);
      baseGroupRef.current = baseGroup;
      applyBaseLayers(L, baseGroup, layerModeRef.current, googleTilesRef.current);

      const color = isGlobal ? "#f59e0b" : "#6366f1";
      L.circle([latitude, longitude], {
        radius: radiusMeters,
        color,
        fillColor: color,
        fillOpacity: 0.24,
        weight: 2.5,
      }).addTo(mapInstance);

      const pinIcon = L.divIcon({
        className: "",
        html: `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;">
          <div style="width:22px;height:22px;border-radius:9999px;background:${color};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.4);"></div>
          <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid ${color};margin-top:-2px;"></div>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([latitude, longitude], {
        icon: pinIcon,
        draggable: true,
      }).addTo(mapInstance);

      marker.on("dragend", () => {
        const pos = marker.getLatLng();
        onPickRef.current(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
      });

      mapInstance.on("click", (e: import("leaflet").LeafletMouseEvent) => {
        onPickRef.current(
          Number(e.latlng.lat.toFixed(6)),
          Number(e.latlng.lng.toFixed(6))
        );
      });
    }

    init();

    return () => {
      cancelled = true;
      baseGroupRef.current = null;
      safeDestroyLeafletMap(mapInstance, hostEl);
    };
  }, [latitude, longitude, radiusMeters, isGlobal]);

  useEffect(() => {
    if (leafletRef.current && baseGroupRef.current) {
      applyBaseLayers(
        leafletRef.current,
        baseGroupRef.current,
        layerMode,
        googleTilesEnabled
      );
    }
  }, [layerMode, googleTilesEnabled]);

  return (
    <div className="relative w-full">
      <MapModeToggle
        mode={layerMode}
        onChange={setLayerMode}
        googleActive={googleTilesEnabled}
      />
      <div
        ref={containerRef}
        className="h-52 w-full rounded-lg border border-slate-200 overflow-hidden cursor-crosshair z-0"
      />
    </div>
  );
}

export interface TrackingMapEmployeePoint {
  employeeId: string;
  empCode: string;
  fullName: string;
  designation: string;
  liveStatus: "LIVE" | "RECENT" | "IDLE" | "OFFLINE";
  lastPing: {
    latitude: number;
    longitude: number;
    address: string | null;
    eventType: string;
    capturedAt: string;
    accuracyMeters: number | null;
  } | null;
}

export interface TrackingTrailPoint {
  id: string;
  latitude: number;
  longitude: number;
  address: string | null;
  eventType: string;
  capturedAt: string;
  accuracyMeters: number | null;
}

function createTrackingPinHtml(
  emp: TrackingMapEmployeePoint,
  isSelected: boolean
): string {
  const color =
    emp.liveStatus === "LIVE"
      ? "#10b981"
      : emp.liveStatus === "RECENT"
      ? "#2563eb"
      : "#f59e0b";
  const ring = isSelected
    ? "box-shadow:0 0 0 5px rgba(37,99,235,0.35),0 4px 12px rgba(0,0,0,0.4);"
    : "box-shadow:0 3px 8px rgba(0,0,0,0.35);";
  const initials = initialsFromName(emp.fullName);
  return `
    <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
      <div style="background:${color};color:#fff;border:2.5px solid #fff;${ring}border-radius:9999px;padding:3px 9px 3px 5px;display:flex;align-items:center;gap:5px;white-space:nowrap;">
        <span style="width:20px;height:20px;border-radius:9999px;background:rgba(255,255,255,0.22);display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;">${initials}</span>
        <span style="font-size:11px;font-weight:700;">${emp.fullName.split(" ")[0]}</span>
      </div>
      <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid ${color};margin-top:-1px;"></div>
    </div>
  `;
}

export function TrackingMap({
  employees,
  selectedEmployeeId,
  selectedTrail,
  onSelectEmployee,
  heightClass = "h-[430px]",
}: {
  employees: TrackingMapEmployeePoint[];
  selectedEmployeeId: string | null;
  selectedTrail: TrackingTrailPoint[];
  onSelectEmployee?: (employeeId: string) => void;
  heightClass?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const baseGroupRef = useRef<import("leaflet").LayerGroup | null>(null);
  const overlayGroupRef = useRef<import("leaflet").LayerGroup | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const onSelectRef = useRef(onSelectEmployee);
  onSelectRef.current = onSelectEmployee;

  const [layerMode, setLayerMode] = useState<MapLayerMode>("roadmap");
  const googleTilesEnabled = useGoogleTilesStatus();
  const layerModeRef = useRef(layerMode);
  const googleTilesRef = useRef(googleTilesEnabled);
  layerModeRef.current = layerMode;
  googleTilesRef.current = googleTilesEnabled;

  // Initialize ONE persistent Leaflet map instance per mount
  useEffect(() => {
    let mapInstance: import("leaflet").Map | null = null;
    let cancelled = false;
    const hostEl = containerRef.current;

    async function init() {
      const L = (await import("leaflet")).default;
      if (cancelled || !hostEl || !hostEl.isConnected) return;
      leafletRef.current = L;

      mapInstance = safeCreateLeafletMap(L, hostEl, [23.0468, 72.6427], 12);
      mapRef.current = mapInstance;

      const baseGroup = L.layerGroup().addTo(mapInstance);
      baseGroupRef.current = baseGroup;
      applyBaseLayers(L, baseGroup, layerModeRef.current, googleTilesRef.current);

      const overlayGroup = L.layerGroup().addTo(mapInstance);
      overlayGroupRef.current = overlayGroup;
      setMapReady(true);
    }

    init();

    return () => {
      cancelled = true;
      setMapReady(false);
      overlayGroupRef.current = null;
      baseGroupRef.current = null;
      mapRef.current = null;
      safeDestroyLeafletMap(mapInstance, hostEl);
    };
  }, []);

  // Redraw markers & trail inside overlayGroup without recreating L.map
  useEffect(() => {
    const L = leafletRef.current;
    const mapInstance = mapRef.current;
    const overlayGroup = overlayGroupRef.current;
    if (!mapReady || !L || !mapInstance || !overlayGroup || !containerRef.current?.isConnected) {
      return;
    }

    mapInstance.closePopup();
    overlayGroup.clearLayers();
    const bounds: [number, number][] = [];

    if (selectedTrail.length > 0) {
      const latLngs: [number, number][] = selectedTrail.map((t) => [
        t.latitude,
        t.longitude,
      ]);
      L.polyline(latLngs, {
        color: "#2563eb",
        weight: 4,
        opacity: 0.85,
        dashArray: "7,6",
      }).addTo(overlayGroup);

      selectedTrail.forEach((pt, idx) => {
        bounds.push([pt.latitude, pt.longitude]);
        const isLogin = pt.eventType === "LOGIN" || idx === 0;
        const isLatest = idx === selectedTrail.length - 1;
        const wpColor = isLogin ? "#7c3aed" : isLatest ? "#10b981" : "#2563eb";
        const label = isLogin ? "LOGIN" : isLatest ? "NOW" : String(idx + 1);
        const wpIcon = L.divIcon({
          className: "",
          html: `<div style="transform:translate(-50%,-50%);background:${wpColor};color:#fff;border:2px solid #fff;border-radius:9999px;padding:1px 6px;font-size:10px;font-weight:700;box-shadow:0 2px 6px rgba(0,0,0,0.3);white-space:nowrap;">${label}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        L.marker([pt.latitude, pt.longitude], { icon: wpIcon })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.4">
              <strong>${pt.eventType}</strong> &bull; ${new Date(pt.capturedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}<br/>
              ${pt.address || `${pt.latitude.toFixed(5)}, ${pt.longitude.toFixed(5)}`}<br/>
              Accuracy: ${pt.accuracyMeters ? Math.round(pt.accuracyMeters) + "m" : "—"}
            </div>`
          )
          .addTo(overlayGroup);
      });
    }

    for (const emp of employees) {
      if (!emp.lastPing) continue;
      const { latitude, longitude } = emp.lastPing;
      if (!selectedEmployeeId || selectedEmployeeId === emp.employeeId) {
        bounds.push([latitude, longitude]);
      }
      const isSelected = emp.employeeId === selectedEmployeeId;
      const pinIcon = L.divIcon({
        className: "",
        html: createTrackingPinHtml(emp, isSelected),
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([latitude, longitude], {
        icon: pinIcon,
        zIndexOffset: isSelected ? 900 : 100,
      })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.45">
            <strong>${emp.fullName} (${emp.empCode})</strong><br/>
            <span style="color:#10b981;font-weight:700">${emp.liveStatus}</span> &bull; Last seen ${new Date(emp.lastPing.capturedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}<br/>
            ${emp.lastPing.address || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`}
          </div>`
        )
        .addTo(overlayGroup);
      marker.on("click", () => {
        onSelectRef.current?.(emp.employeeId);
      });
    }

    try {
      mapInstance.invalidateSize(false);
      if (bounds.length > 1) {
        mapInstance.fitBounds(bounds, { padding: [45, 45], maxZoom: 15, animate: false });
      } else if (bounds.length === 1) {
        mapInstance.setView(bounds[0], 14, { animate: false });
      }
    } catch {
      // Ignore viewport update if map was hidden during tab change
    }
  }, [mapReady, employees, selectedEmployeeId, selectedTrail]);

  useEffect(() => {
    if (leafletRef.current && baseGroupRef.current) {
      applyBaseLayers(
        leafletRef.current,
        baseGroupRef.current,
        layerMode,
        googleTilesEnabled
      );
    }
  }, [layerMode, googleTilesEnabled]);

  return (
    <div className="relative w-full">
      <MapModeToggle
        mode={layerMode}
        onChange={setLayerMode}
        googleActive={googleTilesEnabled}
      />
      <div
        ref={containerRef}
        className={`${heightClass} w-full rounded-xl border border-slate-200 overflow-hidden shadow-inner z-0`}
      />
    </div>
  );
}
