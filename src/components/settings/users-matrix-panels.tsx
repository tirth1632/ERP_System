"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DataScope, HrmRole, PermissionLevel } from "@prisma/client";
import {
  Edit3,
  History,
  Loader2,
  Plus,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { formatDateTimeIN } from "@/lib/utils";
import { OrgChartWorkspace } from "./org-chart-workspace";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface RoleOption {
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
}

export function UsersManagementPanel({
  currentUserId,
}: {
  currentUserId: string;
  canManageUsers?: boolean;
}) {
  return <OrgChartWorkspace currentUserId={currentUserId} />;
}

// ==========================================
// PERMISSION MATRIX EDITOR PANEL
// ==========================================

interface MatrixCellDTO {
  roleCode: string;
  moduleKey: string;
  moduleLabel: string;
  accessLevel: PermissionLevel;
  scope: DataScope;
  notes?: string | null;
}

interface MatrixHistoryDTO {
  id: string;
  roleCode: string;
  moduleKey: string;
  moduleLabel: string;
  previousLevel: PermissionLevel | null;
  nextLevel: PermissionLevel;
  previousScope: DataScope | null;
  nextScope: DataScope;
  reason: string;
  changedAt: string;
  changedBy?: { name: string; email: string } | null;
}

export function PermissionMatrixPanel({ canEdit }: { canEdit: boolean }) {
  const [loading, setLoading] = useState(true);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [modules, setModules] = useState<Array<{ key: string; label: string; category: string }>>([]);
  const [cells, setCells] = useState<MatrixCellDTO[]>([]);
  const [history, setHistory] = useState<MatrixHistoryDTO[]>([]);
  const [policy, setPolicy] = useState({
    salesMaxDiscountPercent: 15,
    salesHeadCrmScope: "ALL" as "ALL" | "TEAM",
    sessionTimeoutMinutes: 480,
    maxLoginFailures: 5,
    lockoutMinutes: 15,
  });

  const [editMode, setEditMode] = useState(false);
  const [draftCells, setDraftCells] = useState<Record<string, { accessLevel: PermissionLevel; scope: DataScope }>>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [newRole, setNewRole] = useState({
    code: "",
    name: "",
    description: "",
    defaultHrmRole: HrmRole.ACCOUNTANT as HrmRole,
    defaultScope: DataScope.ALL as DataScope,
    cloneFromRoleCode: "EMPLOYEE",
    reason: "",
  });

  const loadMatrix = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/permissions", { cache: "no-store" });
      if (!res.ok) return;
      const d = await res.json();
      setRoles(d.roles ?? []);
      setModules(d.modules ?? []);
      setCells(d.cells ?? []);
      setHistory(d.history ?? []);
      if (d.policyConfig) setPolicy(d.policyConfig);

      const map: Record<string, { accessLevel: PermissionLevel; scope: DataScope }> = {};
      for (const c of d.cells ?? []) {
        map[`${c.roleCode}:${c.moduleKey}`] = {
          accessLevel: c.accessLevel,
          scope: c.scope,
        };
      }
      setDraftCells(map);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatrix();
  }, [loadMatrix]);

  const cellLookup = useMemo(() => {
    const m = new Map<string, MatrixCellDTO>();
    for (const c of cells) m.set(`${c.roleCode}:${c.moduleKey}`, c);
    return m;
  }, [cells]);

  async function saveMatrixChanges() {
    if (reason.trim().length < 3) {
      toast.error("Please enter a reason (min 3 characters) before saving matrix changes.");
      return;
    }
    const updates: Array<{
      roleCode: string;
      moduleKey: string;
      accessLevel: PermissionLevel;
      scope: DataScope;
    }> = [];
    for (const [key, val] of Object.entries(draftCells)) {
      const [roleCode, moduleKey] = key.split(":");
      const orig = cellLookup.get(key);
      if (!orig || orig.accessLevel !== val.accessLevel || orig.scope !== val.scope) {
        updates.push({ roleCode, moduleKey, accessLevel: val.accessLevel, scope: val.scope });
      }
    }
    if (updates.length === 0) {
      toast.info("No permission cells changed.");
      setEditMode(false);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/settings/permissions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "UPDATE_MATRIX", reason, updates }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to update permission matrix");
        return;
      }
      toast.success(`Updated ${data.changedCount} permission rule(s)`);
      setEditMode(false);
      setReason("");
      await loadMatrix();
    } finally {
      setSaving(false);
    }
  }

  async function savePolicyConfig() {
    const why = window.prompt("Enter reason for updating security & scope policy:", "Updated company security policy");
    if (!why || why.trim().length < 3) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings/permissions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_SECURITY_POLICY",
          ...policy,
          reason: why.trim(),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Failed to update policy");
        return;
      }
      toast.success("Security & scope rules saved");
      await loadMatrix();
    } finally {
      setSaving(false);
    }
  }

  async function createCustomRole(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings/permissions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_ROLE",
          ...newRole,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not create role");
        return;
      }
      toast.success(`Role ${d.code} added cleanly — configure its cells below`);
      setRoleDialogOpen(false);
      setNewRole({
        code: "",
        name: "",
        description: "",
        defaultHrmRole: HrmRole.ACCOUNTANT,
        defaultScope: DataScope.ALL,
        cloneFromRoleCode: "EMPLOYEE",
        reason: "",
      });
      await loadMatrix();
    } finally {
      setSaving(false);
    }
  }

  const levelBadgeColor = (level: PermissionLevel) => {
    switch (level) {
      case "FULL":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "EDIT":
        return "bg-blue-50 text-blue-700 border-blue-200";
      case "VIEW":
        return "bg-amber-50 text-amber-800 border-amber-200";
      case "OWN":
      case "ASSIGNED":
        return "bg-indigo-50 text-indigo-700 border-indigo-200";
      default:
        return "bg-slate-100 text-slate-400 border-slate-200";
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading permission matrix...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Matrix Grid Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-amber-600" />
                Role &amp; Permission Matrix (Database-Driven)
              </CardTitle>
              <CardDescription>
                Read-only matrix of all 15 modules across portal roles. Admins can toggle cells or add a new role (e.g. Accountant) without code changes.
              </CardDescription>
            </div>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setRoleDialogOpen(true)}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add Role
                </Button>
                <Button
                  size="sm"
                  variant={editMode ? "secondary" : "accent"}
                  onClick={() => {
                    setEditMode((v) => !v);
                    setReason("");
                  }}
                >
                  <Edit3 className="mr-1 h-3.5 w-3.5" />
                  {editMode ? "Cancel Edit" : "Edit Matrix"}
                </Button>
              </div>
            )}
          </div>

          {editMode && (
            <div className="mt-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5">
              <div className="flex-1 space-y-1">
                <Label className="text-xs text-amber-950">Reason for Permission Change (Required for Audit Log)</Label>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Enabled Purchase approval or restricted Sales discount..."
                  className="bg-white h-9 text-xs"
                />
              </div>
              <Button variant="accent" size="sm" disabled={saving} onClick={saveMatrixChanges}>
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Save Matrix Changes
              </Button>
            </div>
          )}
        </CardHeader>

        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[260px]">Module</TableHead>
                {roles.map((r) => (
                  <TableHead key={r.code} className="min-w-[140px]">
                    <div className="font-semibold text-slate-900">{r.name}</div>
                    <div className="text-[10px] font-mono text-slate-400">{r.code}</div>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {modules.map((mod) => (
                <TableRow key={mod.key}>
                  <TableCell>
                    <p className="text-xs font-semibold text-slate-900">{mod.label}</p>
                    <p className="text-[10px] text-slate-400">{mod.category}</p>
                  </TableCell>
                  {roles.map((r) => {
                    const key = `${r.code}:${mod.key}`;
                    const cell = cellLookup.get(key);
                    const draft = draftCells[key] ?? {
                      accessLevel: cell?.accessLevel ?? PermissionLevel.NONE,
                      scope: cell?.scope ?? DataScope.OWN,
                    };

                    if (editMode) {
                      return (
                        <TableCell key={r.code} className="space-y-1">
                          <Select
                            className="h-7 text-[11px]"
                            disabled={r.code === "ADMIN" && mod.key === "settings_admin"}
                            value={draft.accessLevel}
                            onChange={(e) =>
                              setDraftCells((prev) => ({
                                ...prev,
                                [key]: {
                                  ...draft,
                                  accessLevel: e.target.value as PermissionLevel,
                                },
                              }))
                            }
                          >
                            {(["FULL", "EDIT", "VIEW", "OWN", "ASSIGNED", "NONE"] as PermissionLevel[]).map(
                              (lvl) => (
                                <option key={lvl} value={lvl}>
                                  {lvl}
                                </option>
                              )
                            )}
                          </Select>
                          <Select
                            className="h-7 text-[11px]"
                            value={draft.scope}
                            onChange={(e) =>
                              setDraftCells((prev) => ({
                                ...prev,
                                [key]: { ...draft, scope: e.target.value as DataScope },
                              }))
                            }
                          >
                            {(["ALL", "TEAM", "ASSIGNED", "OWN"] as DataScope[]).map((sc) => (
                              <option key={sc} value={sc}>
                                Scope: {sc}
                              </option>
                            ))}
                          </Select>
                        </TableCell>
                      );
                    }

                    return (
                      <TableCell key={r.code}>
                        <div className="space-y-1">
                          <span
                            className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${levelBadgeColor(
                              draft.accessLevel
                            )}`}
                          >
                            {draft.accessLevel}
                          </span>
                          {draft.accessLevel !== "NONE" && (
                            <p className="text-[10px] text-slate-500">Scope: {draft.scope}</p>
                          )}
                          {cell?.notes && (
                            <p className="text-[10px] text-slate-400 leading-tight">{cell.notes}</p>
                          )}
                        </div>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Guardrail & Session Policy Controls */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-600" />
            Security, Discount Limit &amp; CRM Scope Settings
          </CardTitle>
          <CardDescription>
            Controls login lockout thresholds, session idle timeout, Sales Head quotation discount limit, and Sales Head CRM visibility scope.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Sales Head Max Discount (%)</Label>
              <Input
                type="number"
                disabled={!canEdit}
                value={policy.salesMaxDiscountPercent}
                onChange={(e) =>
                  setPolicy({ ...policy, salesMaxDiscountPercent: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Sales Head CRM Scope</Label>
              <Select
                disabled={!canEdit}
                value={policy.salesHeadCrmScope}
                onChange={(e) =>
                  setPolicy({ ...policy, salesHeadCrmScope: e.target.value as "ALL" | "TEAM" })
                }
              >
                <option value="ALL">Company-wide (ALL)</option>
                <option value="TEAM">Sales Team Only (TEAM)</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Session Timeout (Minutes)</Label>
              <Input
                type="number"
                disabled={!canEdit}
                value={policy.sessionTimeoutMinutes}
                onChange={(e) =>
                  setPolicy({ ...policy, sessionTimeoutMinutes: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Lockout After Failures</Label>
              <Input
                type="number"
                disabled={!canEdit}
                value={policy.maxLoginFailures}
                onChange={(e) =>
                  setPolicy({ ...policy, maxLoginFailures: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Lockout Duration (Mins)</Label>
              <Input
                type="number"
                disabled={!canEdit}
                value={policy.lockoutMinutes}
                onChange={(e) =>
                  setPolicy({ ...policy, lockoutMinutes: Number(e.target.value) })
                }
              />
            </div>
          </div>
          {canEdit && (
            <div className="flex justify-end">
              <Button variant="accent" size="sm" disabled={saving} onClick={savePolicyConfig}>
                Save Security &amp; Scope Policy
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Permission Change History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" />
            Permission Matrix Change History
          </CardTitle>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No permission matrix edits recorded yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Module</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Changed By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell className="text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTimeIN(h.changedAt)}
                    </TableCell>
                    <TableCell className="text-xs font-mono font-semibold">{h.roleCode}</TableCell>
                    <TableCell className="text-xs">{h.moduleLabel}</TableCell>
                    <TableCell className="text-xs">
                      {h.previousLevel ?? "NONE"} ({h.previousScope ?? "—"}) &rarr;{" "}
                      <strong>{h.nextLevel}</strong> ({h.nextScope})
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">{h.reason}</TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {h.changedBy?.name ?? "Admin"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Add Custom Role Dialog */}
      <Dialog open={roleDialogOpen} onOpenChange={setRoleDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Extensible Portal Role</DialogTitle>
            <DialogDescription>
              Add a new role such as Accountant without schema changes. Cells can then be toggled directly in the Permission Matrix.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={createCustomRole} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Role Code *</Label>
                <Input
                  required
                  value={newRole.code}
                  onChange={(e) => setNewRole({ ...newRole, code: e.target.value })}
                  placeholder="ACCOUNTANT"
                />
              </div>
              <div className="space-y-1">
                <Label>Display Name *</Label>
                <Input
                  required
                  value={newRole.name}
                  onChange={(e) => setNewRole({ ...newRole, name: e.target.value })}
                  placeholder="Accountant"
                />
              </div>
              <div className="space-y-1">
                <Label>Synced HRM Role</Label>
                <Select
                  value={newRole.defaultHrmRole}
                  onChange={(e) =>
                    setNewRole({ ...newRole, defaultHrmRole: e.target.value as HrmRole })
                  }
                >
                  <option value="EMPLOYEE">EMPLOYEE</option>
                  <option value="ACCOUNTANT">ACCOUNTANT</option>
                  <option value="MANAGER">MANAGER (Head)</option>
                  <option value="HR_ADMIN">HR_ADMIN</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Copy Initial Cells From</Label>
                <Select
                  value={newRole.cloneFromRoleCode}
                  onChange={(e) =>
                    setNewRole({ ...newRole, cloneFromRoleCode: e.target.value })
                  }
                >
                  {roles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label>Reason *</Label>
              <Input
                required
                minLength={3}
                value={newRole.reason}
                onChange={(e) => setNewRole({ ...newRole, reason: e.target.value })}
                placeholder="Adding Accountant role for GST & payroll"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRoleDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={saving}>
                Create Role
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
