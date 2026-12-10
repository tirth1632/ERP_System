"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Plus, Save, Sliders, TabletSmartphone, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

export interface FlagRuleRow {
  id: string;
  code: string;
  group: "FACE" | "LOCATION" | "TIME_SHIFT" | "POLICY" | "DEVICE";
  name: string;
  description: string;
  enabled: boolean;
  severity: "HIGH" | "MEDIUM" | "LOW";
  thresholds: Record<string, number | boolean | string>;
  locationOverrides?: Record<
    string,
    {
      enabled?: boolean;
      severity?: "HIGH" | "MEDIUM" | "LOW";
      thresholds?: Record<string, number | boolean | string>;
    }
  > | null;
  shiftOverrides?: Record<
    string,
    {
      enabled?: boolean;
      severity?: "HIGH" | "MEDIUM" | "LOW";
      thresholds?: Record<string, number | boolean | string>;
    }
  > | null;
}

export interface SharedKioskRow {
  id: string;
  deviceId: string;
  name: string;
  locationId: string | null;
}

export function FlagRulesSettings({
  rules: initialRules,
  sharedKiosks: initialKiosks,
  locations,
  shifts,
  onReload,
}: {
  rules: FlagRuleRow[];
  sharedKiosks: SharedKioskRow[];
  locations: Array<{ id: string; name: string }>;
  shifts: Array<{ id: string; name: string }>;
  onReload: () => void;
}) {
  const [rules, setRules] = useState<FlagRuleRow[]>(initialRules);
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<{
    ruleCode: string;
    scopeType: "location" | "shift";
    scopeId: string;
  } | null>(null);

  // Shared Kiosk form
  const [kioskDeviceId, setKioskDeviceId] = useState("");
  const [kioskName, setKioskName] = useState("");
  const [kioskLocationId, setKioskLocationId] = useState("");

  async function saveRule(rule: FlagRuleRow) {
    setSavingCode(rule.code);
    try {
      const res = await fetch("/api/hrm/attendance/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          flagRule: {
            code: rule.code,
            enabled: rule.enabled,
            severity: rule.severity,
            thresholds: rule.thresholds,
            locationOverrides: rule.locationOverrides ?? null,
            shiftOverrides: rule.shiftOverrides ?? null,
          },
        }),
      });
      if (!res.ok) {
        toast.error(`Failed to save rule ${rule.code}`);
        return;
      }
      toast.success(`Saved rule ${rule.code}`);
      onReload();
    } finally {
      setSavingCode(null);
    }
  }

  async function addKiosk(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/hrm/attendance/flags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "ADD_KIOSK",
        deviceId: kioskDeviceId,
        name: kioskName,
        locationId: kioskLocationId || null,
      }),
    });
    if (!res.ok) {
      toast.error("Failed to add shared kiosk");
      return;
    }
    toast.success("Shared kiosk device added to allow-list");
    setKioskDeviceId("");
    setKioskName("");
    onReload();
  }

  async function removeKiosk(id: string) {
    const res = await fetch("/api/hrm/attendance/flags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "REMOVE_KIOSK", id }),
    });
    if (res.ok) {
      toast.success("Removed shared kiosk");
      onReload();
    }
  }

  const visibleRules =
    groupFilter === "ALL" ? rules : rules.filter((r) => r.group === groupFilter);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Sliders className="h-4 w-4 text-amber-600" />
              Configurable Attendance Flag Rules ({rules.length})
            </CardTitle>
            <CardDescription>
              Toggle rules on/off, adjust severity, edit numeric thresholds, or configure per-location and per-shift overrides.
            </CardDescription>
          </div>
          <Select
            className="w-44 h-8 text-xs"
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
          >
            <option value="ALL">All Groups ({rules.length})</option>
            <option value="FACE">Face &amp; Identity</option>
            <option value="LOCATION">Location</option>
            <option value="TIME_SHIFT">Time &amp; Shift</option>
            <option value="POLICY">Policy &amp; Conflicts</option>
            <option value="DEVICE">Device &amp; Security</option>
          </Select>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {visibleRules.map((rule) => {
            const idx = rules.findIndex((r) => r.code === rule.code);
            const locOverrideCount = Object.keys(rule.locationOverrides || {}).length;
            const shiftOverrideCount = Object.keys(rule.shiftOverrides || {}).length;

            return (
              <div
                key={rule.code}
                className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => {
                          const next = [...rules];
                          next[idx] = { ...rule, enabled: e.target.checked };
                          setRules(next);
                        }}
                      />
                      <span className="font-mono font-semibold text-slate-900">
                        {rule.code}
                      </span>
                      <Badge variant="outline">{rule.group}</Badge>
                      {(locOverrideCount > 0 || shiftOverrideCount > 0) && (
                        <Badge variant="info">
                          {locOverrideCount + shiftOverrideCount} override(s)
                        </Badge>
                      )}
                    </div>
                    <p className="text-slate-500">{rule.description}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Select
                      className="w-28 h-8 text-xs"
                      value={rule.severity}
                      onChange={(e) => {
                        const next = [...rules];
                        next[idx] = {
                          ...rule,
                          severity: e.target.value as "HIGH" | "MEDIUM" | "LOW",
                        };
                        setRules(next);
                      }}
                    >
                      <option value="HIGH">HIGH</option>
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="LOW">LOW</option>
                    </Select>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setOverrideTarget(
                          overrideTarget?.ruleCode === rule.code
                            ? null
                            : {
                                ruleCode: rule.code,
                                scopeType: "location",
                                scopeId: locations[0]?.id || "",
                              }
                        )
                      }
                    >
                      Overrides
                    </Button>
                    <Button
                      size="sm"
                      variant="accent"
                      disabled={savingCode === rule.code}
                      onClick={() => void saveRule(rule)}
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingCode === rule.code ? "..." : "Save"}
                    </Button>
                  </div>
                </div>

                {/* Editable threshold fields */}
                {Object.keys(rule.thresholds || {}).length > 0 && (
                  <div className="flex flex-wrap gap-3 pt-1">
                    {Object.entries(rule.thresholds).map(([k, val]) => (
                      <div key={k} className="flex items-center gap-1.5">
                        <Label className="text-[11px] text-slate-600">{k}:</Label>
                        {typeof val === "boolean" ? (
                          <input
                            type="checkbox"
                            checked={val}
                            onChange={(e) => {
                              const next = [...rules];
                              next[idx] = {
                                ...rule,
                                thresholds: { ...rule.thresholds, [k]: e.target.checked },
                              };
                              setRules(next);
                            }}
                          />
                        ) : (
                          <Input
                            type={typeof val === "number" ? "number" : "text"}
                            step="any"
                            className="h-7 w-24 text-xs"
                            value={String(val)}
                            onChange={(e) => {
                              const next = [...rules];
                              next[idx] = {
                                ...rule,
                                thresholds: {
                                  ...rule.thresholds,
                                  [k]:
                                    typeof val === "number"
                                      ? Number(e.target.value)
                                      : e.target.value,
                                },
                              };
                              setRules(next);
                            }}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Per-location / per-shift override editor */}
                {overrideTarget?.ruleCode === rule.code && (
                  <div className="rounded-md bg-slate-50 border border-slate-200 p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Label className="text-[11px] font-semibold">Override Scope:</Label>
                      <Select
                        className="w-28 h-7 text-xs bg-white"
                        value={overrideTarget.scopeType}
                        onChange={(e) => {
                          const st = e.target.value as "location" | "shift";
                          setOverrideTarget({
                            ruleCode: rule.code,
                            scopeType: st,
                            scopeId:
                              st === "location"
                                ? locations[0]?.id || ""
                                : shifts[0]?.id || "",
                          });
                        }}
                      >
                        <option value="location">Location</option>
                        <option value="shift">Shift</option>
                      </Select>
                      <Select
                        className="w-56 h-7 text-xs bg-white"
                        value={overrideTarget.scopeId}
                        onChange={(e) =>
                          setOverrideTarget({
                            ...overrideTarget,
                            scopeId: e.target.value,
                          })
                        }
                      >
                        {(overrideTarget.scopeType === "location" ? locations : shifts).map(
                          (item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          )
                        )}
                      </Select>
                    </div>
                    {overrideTarget.scopeId && (
                      <div className="flex flex-wrap items-center gap-3">
                        {(() => {
                          const ovMap =
                            overrideTarget.scopeType === "location"
                              ? rule.locationOverrides || {}
                              : rule.shiftOverrides || {};
                          const curOv = ovMap[overrideTarget.scopeId] || {};
                          const setOv = (patch: Partial<typeof curOv>) => {
                            const next = [...rules];
                            const nextMap = {
                              ...ovMap,
                              [overrideTarget.scopeId]: { ...curOv, ...patch },
                            };
                            next[idx] =
                              overrideTarget.scopeType === "location"
                                ? { ...rule, locationOverrides: nextMap }
                                : { ...rule, shiftOverrides: nextMap };
                            setRules(next);
                          };
                          return (
                            <>
                              <label className="flex items-center gap-1 text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={curOv.enabled ?? rule.enabled}
                                  onChange={(e) => setOv({ enabled: e.target.checked })}
                                />
                                Enabled for scope
                              </label>
                              <Select
                                className="w-28 h-7 text-xs bg-white"
                                value={curOv.severity ?? rule.severity}
                                onChange={(e) =>
                                  setOv({
                                    severity: e.target.value as "HIGH" | "MEDIUM" | "LOW",
                                  })
                                }
                              >
                                <option value="HIGH">HIGH</option>
                                <option value="MEDIUM">MEDIUM</option>
                                <option value="LOW">LOW</option>
                              </Select>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  const next = [...rules];
                                  const clone = { ...ovMap };
                                  delete clone[overrideTarget.scopeId];
                                  next[idx] =
                                    overrideTarget.scopeType === "location"
                                      ? { ...rule, locationOverrides: clone }
                                      : { ...rule, shiftOverrides: clone };
                                  setRules(next);
                                }}
                              >
                                Clear Override
                              </Button>
                            </>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Registered Shared Kiosk Devices Allow-List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <TabletSmartphone className="h-4 w-4 text-indigo-600" />
            Shared Kiosk Device Allow-List
          </CardTitle>
          <CardDescription>
            Devices registered here are exempt from SAME_DEVICE_MULTIPLE_EMPLOYEES flags.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={addKiosk} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
            <div className="space-y-1">
              <Label className="text-xs">Device ID *</Label>
              <Input
                required
                placeholder="kiosk-plant-gate-01"
                value={kioskDeviceId}
                onChange={(e) => setKioskDeviceId(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Kiosk Name *</Label>
              <Input
                required
                placeholder="Plant Main Gate Tablet"
                value={kioskName}
                onChange={(e) => setKioskName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Location</Label>
              <Select
                value={kioskLocationId}
                onChange={(e) => setKioskLocationId(e.target.value)}
              >
                <option value="">Any Location</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" variant="accent">
              <Plus className="h-4 w-4" /> Add Kiosk
            </Button>
          </form>

          {initialKiosks.length === 0 ? (
            <p className="text-xs text-slate-500">No shared kiosks registered.</p>
          ) : (
            <div className="space-y-1.5">
              {initialKiosks.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{k.name}</span>{" "}
                    <span className="font-mono text-slate-500">({k.deviceId})</span>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => void removeKiosk(k.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-red-500" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
