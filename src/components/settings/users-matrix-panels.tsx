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
import { sections, currentChoice } from "@/lib/portal-access";
import { useSearchParams } from "next/navigation";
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
  const requested = useSearchParams().get("access");
  const [query,setQuery] = useState(requested ?? "");
  const [roles,setRoles] = useState<RoleOption[]>([]);
  const visibleRoles = roles.filter(r=>[r.name,r.code].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
  const [cells, setCells] = useState<MatrixCellDTO[]>([]);
  const [history, setHistory] = useState<MatrixHistoryDTO[]>([]);
  const [policy, setPolicy] = useState({
    salesMaxDiscountPercent: 15,
    salesHeadCrmScope: "ALL" as "ALL" | "TEAM",
    sessionTimeoutMinutes: 480,
    maxLoginFailures: 5,
    lockoutMinutes: 15,
  });

  const [editing, setEditMode] = useState(false);
  const [draftCells, setDraftCells] = useState<Record<string, { accessLevel: PermissionLevel; scope: DataScope }>>({});
  const changedRoles = new Set(Object.keys(draftCells).map(key=>key.split(":")[0]));
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [newRole, setNewRole] = useState({
    code: "",
    name: "",
    description: "",
    defaultHrmRole: HrmRole.EMPLOYEE as HrmRole,
    defaultScope: DataScope.OWN as DataScope,
    cloneFromRoleCode: "EMPLOYEE",
    reason: "",
  });

  const loadMatrix = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/permissions", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const d = await res.json();
      setRoles(d.roles ?? []);

      setCells(d.cells ?? []);
      setHistory(d.history ?? []);
      if (d.policyConfig) setPolicy(d.policyConfig);

      setDraftCells({});
    } catch {
      toast.error("Could not load role access");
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
      toast.error("Please enter a reason (min 3 characters) before saving changes.");
      return;
    }
    const updates: Array<{
      roleCode: string;
      moduleKey: string;
      accessLevel: PermissionLevel;
      scope: DataScope;
    }> = [];
    for (const [id, val] of Object.entries(draftCells)) {
      const [roleCode,moduleKey] = id.split(":");
      updates.push({roleCode,moduleKey,...val});
    }
    if (updates.length === 0) {
      toast.info("No permissions changed.");
      reset();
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
        toast.error(data.error || "Failed to update role access");
        return;
      }
      toast.success(`Updated ${data.changedCount} permission rule(s)`);
      reset();
      setReason("");
      await loadMatrix();
    } catch {
      toast.error("Could not save access. Please try again.");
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
      toast.success(`Role ${d.code} added`);
      setRoleDialogOpen(false);
      setQuery("");
      setNewRole({
        code: "",
        name: "",
        description: "",
        defaultHrmRole: HrmRole.EMPLOYEE,
        defaultScope: DataScope.OWN,
        cloneFromRoleCode: "EMPLOYEE",
        reason: "",
      });
      await loadMatrix();
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setEditMode(false);
    setReason("");
    setDraftCells({});
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading role access...
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-amber-600" />Role &amp; Permission Matrix</CardTitle>
            {canEdit && !editing && <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={()=>setRoleDialogOpen(true)}><Plus className="mr-1 size-4"/>Add Role</Button>
              <Button size="sm" variant="accent" onClick={()=>setEditMode(true)}><Edit3 className="mr-1 size-4"/>Edit Matrix</Button>
            </div>}
          </div>
          <CardDescription>Each column controls one role. The dashboard follows these permissions. Only admins can open Settings.</CardDescription>
        </CardHeader>
        <CardContent className="min-w-0 px-2 sm:px-5">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Input type="search" className="max-w-xs" placeholder="Find a role" aria-label="Find a role" value={query} onChange={e=>setQuery(e.target.value)}/>
            {query && <Button variant="outline" size="sm" onClick={()=>setQuery("")}>Show all roles</Button>}
            {editing && <span className="text-sm">Unsaved roles · {Array.from(changedRoles).join(", ") || "None"}</span>}
          </div>
          {!visibleRoles.length ? <p>No matching roles.</p> : <div className="max-h-[65vh] overflow-auto rounded-xl border border-slate-200" tabIndex={0} role="region" aria-label="Role permissions">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead><tr>
                <th scope="col" className="sticky left-0 top-0 z-30 border-b border-r bg-slate-50 p-3 text-left">Section</th>
                {visibleRoles.map(role=><th scope="col" key={role.code} className="sticky top-0 z-20 min-w-36 border-b bg-slate-50 p-3">
                  <div className="mx-auto max-w-52 [overflow-wrap:anywhere]">{role.name}
                    <div className="mt-1 font-mono text-[10px] font-normal text-slate-500">{role.code}</div>
                  </div>
                </th>)}
              </tr></thead>
              <tbody>{sections.map(s=><tr key={s.label}>
                <th scope="row" className="sticky left-0 z-10 w-24 min-w-24 border-b border-r bg-white p-2 text-left text-xs font-semibold sm:w-56 sm:min-w-52 sm:p-3 sm:text-sm">
                  {s.label}
                  <div className="mt-1 hidden text-xs font-normal text-slate-500 sm:block">{s.detail}</div>
                </th>
                {visibleRoles.map(({code,name})=>{
                  const fixed=code==="ADMIN" && ["hrm_team_approvals","hrm_admin_payroll"].includes(s.keys[0]);
                  const label=fixed?"Included with Admin":currentChoice(s,s.keys.map(moduleKey=>{
                    const id=code+":"+moduleKey;
                    return {moduleKey,...(draftCells[id]??cellLookup.get(id)??{accessLevel:"NONE",scope:"OWN"})};
                  }));
                  const index=s.options.findIndex(o=>o.label===label);
                  const changed=s.keys.some(key=>draftCells[code+":"+key]);
                  return <td key={code} className={"border-b px-2 py-3 text-center "+(changed?"bg-amber-50":"")}>
                    {editing&&!fixed?<Select className="w-32 min-w-0 px-1 text-xs sm:w-52 sm:px-2 sm:text-sm" aria-label={name+" · "+s.label} disabled={saving} value={index} onChange={e=>{
                      const grants=s.options[Number(e.target.value)].grants;
                      setDraftCells(old=>{
                        const next={...old};
                        s.keys.forEach((key,i)=>{
                          const id=code+":"+key, orig=cellLookup.get(id);
                          if(orig?.accessLevel===grants[i].accessLevel && orig.scope===grants[i].scope) delete next[id];
                          else next[id]=grants[i];
                        });
                        return next;
                      });
                    }}>
                      {index<0&&<option value="-1" disabled>{label}</option>}
                      {s.options.map((o,i)=><option key={o.label} value={i}>{o.label}</option>)}
                    </Select>:<span className={"inline-block rounded-lg px-2 py-1 text-xs font-semibold "+(
                      label==="No access"?"bg-slate-100 text-slate-500":label.startsWith("View")?"bg-amber-50 text-amber-800":
                      fixed||label==="Full access"?"bg-emerald-50 text-emerald-700":"bg-indigo-50 text-indigo-700"
                    )}>{label}</span>}
                  </td>;
                })}
              </tr>)}</tbody>
            </table>
          </div>}
            {editing && <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-4">
              <label className="block text-sm font-medium">Reason for changing access
                <Input className="mt-2" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Explain the change for the audit log" />
              </label>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" disabled={saving} onClick={reset}>Cancel</Button>
                <Button variant="accent" disabled={saving || !Object.keys(draftCells).length || reason.trim().length<3} onClick={saveMatrixChanges}>
                  Save Changes
                </Button>
              </div>
            </div>}
        </CardContent>
      </Card>

      <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer font-medium">Sign-in and quotation limits</summary>
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-600" />
            Security policy
          </CardTitle>
          <CardDescription>
            Controls login lockout thresholds, session idle timeout, and the Sales Head quotation discount limit.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
      </details>
      <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer font-medium">Access history</summary>
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" />
            Access history
          </CardTitle>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No role access edits recorded yet.
            </p>
          ) : (
            <Table className="phone-records">
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Section</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Changed By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell data-label="When" className="text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTimeIN(h.changedAt)}
                    </TableCell>
                    <TableCell data-label="Role" className="text-xs font-mono font-semibold">{h.roleCode}</TableCell>
                    <TableCell data-label="Section" className="text-xs">{h.moduleLabel}</TableCell>
                    <TableCell data-label="Change" className="text-xs">
                      {h.previousLevel ?? "NONE"} ({h.previousScope ?? "—"}) &rarr;{" "}
                      <strong>{h.nextLevel}</strong> ({h.nextScope})
                    </TableCell>
                    <TableCell data-label="Reason" className="text-xs text-slate-600">{h.reason}</TableCell>
                    <TableCell data-label="Changed By" className="text-xs text-slate-500">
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
      </details>
      <Dialog open={roleDialogOpen} onOpenChange={setRoleDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add role</DialogTitle>
            <DialogDescription>
              Copy permissions from an existing role. You can edit them independently.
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
                <Label>HRM role</Label>
                <Select
                  value={newRole.defaultHrmRole}
                  onChange={(e) =>
                    setNewRole({ ...newRole, defaultHrmRole: e.target.value as HrmRole })
                  }
                >
                  <option value="EMPLOYEE">Employee</option>
                  <option value="MANAGER">Section head</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Copy access from</Label>
                <Select
                  value={newRole.cloneFromRoleCode}
                  onChange={(e) =>
                    setNewRole({ ...newRole, cloneFromRoleCode: e.target.value })
                  }
                >
                  {roles.filter(r=>r.code!=="ADMIN").map((r) => (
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
