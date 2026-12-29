"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Copy,
  Eye,
  GitBranch,
  History,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  ShieldCheck,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { formatDateIN, formatDateTimeIN } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { OrgBranchDTO, OrgPersonDTO, OrgWorkspaceDTO } from "./org-chart-types";

// ==========================================
// 1. NODE DETAILS & LIVE MATRIX SIDE PANEL
// ==========================================

const ROLE_NOTES: Record<string, string> = {
  ADMIN: "Admin sees all modules company-wide, handles payroll, compliance, approvals & system settings.",
  SALES_HEAD: "Sales Head sees all CRM data, and only their own team's HR data.",
  PRODUCTION_HEAD: "Production Head controls Production & Onsite Jobs, views Orders & Stock, and manages only Plant team HR approvals.",
  STORE_HEAD: "Store Head controls Stock & Purchase, views Production needs, and manages only Store/Dispatch team HR approvals.",
  EMPLOYEE: "Employee sees own HRM records & payslips, plus only their assigned leads/tasks/job cards.",
};

export function NodeSidePanel({
  person,
  workspace,
  onClose,
  onActionClick,
}: {
  person: OrgPersonDTO | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onActionClick: (action: string, person: OrgPersonDTO) => void;
}) {
  const router = useRouter();
  const [startingPreview, setStartingPreview] = useState(false);

  if (!person) return null;

  const branch = workspace.branches.find((b) => b.id === person.orgBranchId);
  const effectiveRole = person.roleCode || "EMPLOYEE";
  const matrixRows = workspace.matrixByRole[effectiveRole] ?? [];
  const allowedModules = matrixRows.filter((m) => m.accessLevel !== "NONE");
  const blockedModules = matrixRows.filter((m) => m.accessLevel === "NONE");

  const directReports = person.employeeId
    ? workspace.people.filter((p) => p.reportingManagerId === person.employeeId)
    : [];

  const adminUsers = workspace.people.filter((p) => p.roleCode === "ADMIN" && p.isActiveUser);

  const logs = [
    ...(person.userId ? workspace.auditByEntity[person.userId] ?? [] : []),
    ...(person.employeeId ? workspace.auditByEntity[person.employeeId] ?? [] : []),
  ]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10);

  async function handleViewAsRole() {
    if (!person || !person.roleCode) return;
    setStartingPreview(true);
    try {
      const res = await fetch("/api/settings/view-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "START",
          roleCode: person.roleCode,
          targetUserId: person.userId,
          targetName: person.name,
          targetEmployeeId: person.employeeId,
          targetDepartmentId: person.departmentId,
          targetDepartmentName: person.departmentName,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not start preview");
        return;
      }
      toast.success(`Read-only preview opened as ${person.roleName}`);
      router.push("/");
      router.refresh();
    } finally {
      setStartingPreview(false);
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md border-l border-slate-200 bg-white shadow-2xl flex flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold truncate">{person.name}</h3>
            <Badge variant="warning" className="text-[10px]">
              {person.roleName}
            </Badge>
          </div>
          <p className="text-xs text-slate-300 truncate mt-0.5">
            {person.designation} {person.empCode ? `• ${person.empCode}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
        {/* Profile Summary */}
        <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800">Profile &amp; Security</span>
            <Badge
              variant={
                person.portalStatus === "ACTIVE"
                  ? "success"
                  : person.portalStatus === "INVITED"
                  ? "warning"
                  : person.portalStatus === "NO_LOGIN"
                  ? "outline"
                  : "destructive"
              }
            >
              {person.portalStatus}
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div>
              <span className="text-slate-400 block">Email</span>
              <span className="font-medium text-slate-800 break-all">{person.email}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Branch / Dept</span>
              <span className="font-medium text-slate-800">
                {branch?.name ?? "Unallocated"} / {person.departmentName ?? "—"}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Reporting To</span>
              <span className="font-medium text-slate-800">
                {person.reportingManagerName ?? (person.isAdminRoot ? "Top Admin" : "Unassigned")}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Last Login &amp; 2FA</span>
              <span className="font-medium text-slate-800">
                {person.lastLoginAt ? formatDateTimeIN(person.lastLoginAt) : "Never"} &bull; 2FA{" "}
                {person.twoFactorEnabled ? "ON" : "OFF"}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200">
            {person.employeeId && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() => router.push(`/hrm/employees/${person.employeeId}`)}
              >
                Open HRM Profile
              </Button>
            )}
            {person.roleCode && person.userId && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px] border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                disabled={startingPreview}
                onClick={() => void handleViewAsRole()}
              >
                <Eye className="mr-1 h-3 w-3" />
                View as this role
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              onClick={() => onActionClick("ALLOCATE", person)}
            >
              Move / Allocate
            </Button>
          </div>
        </section>

        {/* Live Role Permission Matrix Summary */}
        <section className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-amber-600" />
              What This Role Can See &amp; Do
            </span>
            <span className="text-[10px] font-mono text-slate-400">Live Matrix</span>
          </div>
          {ROLE_NOTES[effectiveRole] && (
            <p className="rounded-lg bg-amber-50 border border-amber-200/70 px-2.5 py-2 text-[11px] text-amber-950">
              {ROLE_NOTES[effectiveRole]}
            </p>
          )}
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            {allowedModules.map((m) => (
              <div
                key={m.moduleKey}
                className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200/70 bg-emerald-50/40 px-2.5 py-1.5"
              >
                <span className="text-[11px] font-medium text-slate-800">{m.moduleLabel}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <Badge variant="success" className="text-[10px]">
                    {m.accessLevel}
                  </Badge>
                  <Badge variant="outline" className="text-[10px] bg-white">
                    {m.scope}
                  </Badge>
                </div>
              </div>
            ))}
            {blockedModules.map((m) => (
              <div
                key={m.moduleKey}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1 text-slate-400"
              >
                <span className="text-[11px]">{m.moduleLabel}</span>
                <span className="text-[10px] font-mono">NONE</span>
              </div>
            ))}
          </div>
        </section>

        {/* Approval Chain */}
        <section className="rounded-xl border border-slate-200 p-3.5 space-y-2">
          <span className="font-semibold text-slate-900 flex items-center gap-1.5">
            <GitBranch className="h-4 w-4 text-blue-600" />
            Approvals &amp; Reporting Chain
          </span>
          <div className="space-y-1.5 text-[11px] text-slate-600">
            <p>
              <strong>Requests Approved By:</strong>{" "}
              {person.roleCode === "ADMIN"
                ? "Peer Admin (self-approval blocked)"
                : branch?.actingHeadEmployee &&
                  branch.actingFrom &&
                  branch.actingTo &&
                  new Date(branch.actingFrom) <= new Date() &&
                  new Date(branch.actingTo) >= new Date()
                ? `${branch.actingHeadEmployee.fullName} (Acting Head) -> Admin`
                : person.reportingManagerName
                ? `${person.reportingManagerName} -> Admin (${adminUsers[0]?.name ?? "Admin"})`
                : `Admin (${adminUsers[0]?.name ?? "Admin"})`}
            </p>
            <p>
              <strong>Approves Stage-1 Requests For:</strong>{" "}
              {person.roleCode === "ADMIN"
                ? "All branches & final escalations"
                : directReports.length > 0
                ? `${directReports.length} team member(s): ${directReports
                    .slice(0, 5)
                    .map((d) => d.name)
                    .join(", ")}${directReports.length > 5 ? "..." : ""}`
                : "None (individual contributor)"}
            </p>
          </div>
        </section>

        {/* Recent Activity & Change Timeline */}
        <section className="rounded-xl border border-slate-200 p-3.5 space-y-2">
          <span className="font-semibold text-slate-900 flex items-center gap-1.5">
            <History className="h-4 w-4 text-slate-500" />
            Recent Activity &amp; Role History
          </span>
          {logs.length === 0 ? (
            <p className="text-[11px] text-slate-400">No recent changes logged yet.</p>
          ) : (
            <div className="space-y-2">
              {logs.map((l) => (
                <div
                  key={l.id}
                  className="rounded-lg border border-slate-100 bg-slate-50 p-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {l.action}
                    </Badge>
                    <span className="text-[10px] text-slate-400">
                      {formatDateTimeIN(l.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">By {l.actorName}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ==========================================
// 2. ALLOCATE / MOVE MODAL (TOUCH-FRIENDLY)
// ==========================================

export function AllocatePersonModal({
  person,
  workspace,
  defaultCreateLogin = false,
  defaultBranchId,
  defaultHeadEmployeeId,
  onClose,
  onDone,
}: {
  person: OrgPersonDTO | null;
  workspace: OrgWorkspaceDTO;
  defaultCreateLogin?: boolean;
  defaultBranchId?: string | null;
  defaultHeadEmployeeId?: string | null;
  onClose: () => void;
  onDone: (cred?: { email: string; tempPassword?: string | null; inviteUrl?: string | null }) => void;
}) {
  const [branchId, setBranchId] = useState(defaultBranchId ?? person?.orgBranchId ?? "");
  const [roleCode, setRoleCode] = useState(person?.roleCode || "EMPLOYEE");
  const [reportingHeadEmployeeId, setReportingHeadEmployeeId] = useState(
    defaultHeadEmployeeId ?? person?.reportingManagerId ?? ""
  );
  const [asDeputy, setAsDeputy] = useState(person?.isDeputyHead ?? false);
  const [createLogin, setCreateLogin] = useState(defaultCreateLogin);
  const [authMode, setAuthMode] = useState<"INVITE_LINK" | "TEMP_PASSWORD">("INVITE_LINK");
  const [reason, setReason] = useState("Allocated via Org Chart");
  const [saving, setSaving] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [displacedMode, setDisplacedMode] = useState<
    "MOVE_UNALLOCATED" | "REASSIGN" | "DOWNGRADE_TO_EMPLOYEE"
  >("MOVE_UNALLOCATED");
  const [displacedRoleCode, setDisplacedRoleCode] = useState("EMPLOYEE");
  const [displacedBranchId, setDisplacedBranchId] = useState("");

  const activeBranches = workspace.branches.filter((b) => b.isActive && !b.isHidden);

  const availableRoles = (() => {
    const base = workspace.roles?.length
      ? [...workspace.roles]
      : [
          { code: "EMPLOYEE", name: "Employee" },
          { code: "SALES_HEAD", name: "Sales Head" },
          { code: "PRODUCTION_HEAD", name: "Production Head" },
          { code: "STORE_HEAD", name: "Store Head" },
          { code: "ADMIN", name: "Admin" },
        ];
    const seen = new Set(base.map((r) => r.code));
    for (const b of activeBranches) {
      if (b.headRoleCode && !seen.has(b.headRoleCode)) {
        seen.add(b.headRoleCode);
        base.push({ code: b.headRoleCode, name: b.name || b.headRoleCode });
      }
    }
    return base;
  })();

  const primaryAdminEmpId =
    workspace.people.find(
      (p) => p.employeeId && p.employeeId !== person?.employeeId && p.roleCode === "ADMIN"
    )?.employeeId ?? "";

  const findBranchForRole = (targetRole: string, currentBId: string) => {
    if (targetRole === "ADMIN") return { branchId: "", headId: "" };
    if (targetRole === "EMPLOYEE") {
      const cur = activeBranches.find((b) => b.id === currentBId);
      return {
        branchId: currentBId,
        headId:
          cur?.headEmployeeId && cur.headEmployeeId !== person?.employeeId
            ? cur.headEmployeeId
            : "",
      };
    }
    const matching = activeBranches.filter((b) => b.headRoleCode === targetRole);
    if (matching.length === 0) {
      const cur = activeBranches.find((b) => b.id === currentBId);
      return {
        branchId: currentBId,
        headId:
          cur?.headEmployeeId && cur.headEmployeeId !== person?.employeeId
            ? cur.headEmployeeId
            : "",
      };
    }
    const alreadyInRoleSection = matching.find((b) => b.id === currentBId);
    const chosen =
      alreadyInRoleSection ?? matching.find((b) => !b.headEmployeeId) ?? matching[0];
    // A section Head reports to Admin (not to the outgoing Head of the section).
    return {
      branchId: chosen.id,
      headId: primaryAdminEmpId,
    };
  };

  useEffect(() => {
    if (person) {
      const currentTeam = workspace.branches.find(b => person.employeeId && b.headEmployeeId === person.employeeId);
      const initialRole = person.roleCode || currentTeam?.headRoleCode || "EMPLOYEE";
      let bId = defaultBranchId ?? person.orgBranchId ?? "";
      const curBranch = workspace.branches.find((b) => b.id === bId);
      // If opened without a drag target and the person's role belongs to a different section
      // (e.g., PRODUCTION_HEAD sitting in Manager), pre-target that role's section automatically.
      if (
        !defaultBranchId &&
        initialRole !== "EMPLOYEE" &&
        initialRole !== "ADMIN" &&
        curBranch?.headRoleCode !== initialRole
      ) {
        const matched = workspace.branches.filter(
          (b) => b.isActive && !b.isHidden && b.headRoleCode === initialRole
        );
        if (matched.length > 0) {
          const preferred = matched.find((b) => !b.headEmployeeId) ?? matched[0];
          bId = preferred.id;
        }
      }
      setBranchId(bId);
      setRoleCode(initialRole);
      const br = workspace.branches.find((b) => b.id === bId);
      const isRoleSectionHead =
        initialRole !== "EMPLOYEE" &&
        initialRole !== "ADMIN" &&
        br?.headRoleCode === initialRole &&
        !(bId === person.orgBranchId && person.isDeputyHead);
      const fallbackHead =
        initialRole === "ADMIN"
          ? ""
          : isRoleSectionHead
          ? primaryAdminEmpId
          : br?.headEmployeeId && br.headEmployeeId !== person.employeeId
          ? br.headEmployeeId
          : "";
      setReportingHeadEmployeeId(
        defaultHeadEmployeeId ??
          (bId === person.orgBranchId ? person.reportingManagerId : null) ??
          fallbackHead
      );
      setAsDeputy(bId === person.orgBranchId ? person.isDeputyHead : false);
      setCreateLogin(defaultCreateLogin && !person.userId);
      setConflictOpen(false);
      setDisplacedMode("MOVE_UNALLOCATED");
      setDisplacedRoleCode("EMPLOYEE");
      setDisplacedBranchId("");
    }
  }, [person, defaultBranchId, defaultHeadEmployeeId, workspace.branches, primaryAdminEmpId, defaultCreateLogin]);

  if (!person) return null;

  const getBranchesForRole = (targetRole: string, excludeBranchId?: string) => {
    const pool = excludeBranchId
      ? activeBranches.filter((b) => b.id !== excludeBranchId)
      : activeBranches;
    if (targetRole === "EMPLOYEE") {
      return { allowUnallocated: true, items: pool };
    }
    if (targetRole === "ADMIN") {
      return {
        allowUnallocated: true,
        items: pool.filter((b) => b.headRoleCode === "ADMIN"),
      };
    }
    const matched = pool.filter((b) => b.headRoleCode === targetRole);
    if (matched.length > 0) {
      return { allowUnallocated: false, items: matched };
    }
    return { allowUnallocated: true, items: pool };
  };

  const sectionOptions = getBranchesForRole(roleCode);
  const displacedSectionOptions = getBranchesForRole(displacedRoleCode, branchId);

  const originalBranch = workspace.branches.find((b) => b.id === person.orgBranchId);
  const targetBranch = workspace.branches.find((b) => b.id === branchId);
  const existingOtherHead =
    targetBranch?.headEmployee &&
    targetBranch.headEmployeeId !== person.employeeId &&
    roleCode === targetBranch.headRoleCode &&
    roleCode !== "EMPLOYEE" &&
    roleCode !== "ADMIN" &&
    !asDeputy
      ? targetBranch.headEmployee
      : null;

  const isSectionHeadRole =
    Boolean(targetBranch) &&
    roleCode !== "EMPLOYEE" &&
    roleCode !== "ADMIN" &&
    targetBranch?.headRoleCode === roleCode &&
    !asDeputy;

  const headCandidates = workspace.people.filter((p) => {
    if (!p.employeeId || p.employeeId === person.employeeId || p.employeeStatus === "EXITED") {
      return false;
    }
    const isAdmin = p.roleCode === "ADMIN";
    if (roleCode === "ADMIN") return isAdmin;
    if (isSectionHeadRole) return isAdmin;
    if (!targetBranch) return isAdmin;
    return (
      p.employeeId === targetBranch.headEmployeeId ||
      p.employeeId === targetBranch.deputyEmployeeId ||
      isAdmin
    );
  });

  async function submitAllocation(displacedHeadAction?: {
    mode: "MOVE_UNALLOCATED" | "REASSIGN" | "DOWNGRADE_TO_EMPLOYEE";
    branchId?: string | null;
    roleCode?: string;
  }) {
    if (!person) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ALLOCATE",
          userId: person.userId,
          employeeId: person.employeeId,
          branchId: branchId || null,
          reportingHeadEmployeeId:
            !isSectionHeadRole &&
            targetBranch?.headEmployeeId &&
            targetBranch.headEmployeeId !== person.employeeId
              ? targetBranch.headEmployeeId
              : reportingHeadEmployeeId || null,
          roleCode,
          asDeputy,
          createLogin: !person.userId && createLogin,
          name: person.name,
          email: person.email,
          phone: person.phone,
          designation: person.designation,
          authMode,
          reason,
          ...(displacedHeadAction ? { displacedHeadAction } : {}),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Allocation failed");
        return;
      }
      toast.success(`${person.name} updated in Org Chart`);
      onDone(
        d.invitePath || d.oneTimePassword
          ? {
              email: person.email,
              inviteUrl: d.invitePath ? `${window.location.origin}${d.invitePath}` : null,
              tempPassword: d.oneTimePassword,
            }
          : undefined
      );
      setConflictOpen(false);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!person) return;
    if (existingOtherHead) {
      setConflictOpen(true);
      return;
    }
    await submitAllocation();
  }

  return (
    <>
      <Dialog open={Boolean(person) && !conflictOpen} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move Branch / Edit Role — {person.name}</DialogTitle>
          <DialogDescription>
            Change portal role or move section/team. Moving to a role automatically allocates the person to that role&apos;s section.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {person.orgBranchId && targetBranch && person.orgBranchId !== targetBranch.id && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-2 text-[11px] text-blue-900">
              Moving from <strong>{originalBranch?.name ?? "Previous section"}</strong> to{" "}
              <strong>{targetBranch.name}</strong> when saved.
            </div>
          )}

          <div className="space-y-1">
            <Label>Portal Role</Label>
            <Select
              value={roleCode}
              onChange={(e) => {
                const nextRole = e.target.value;
                setRoleCode(nextRole);
                const mapped = findBranchForRole(nextRole, branchId);
                setBranchId(mapped.branchId);
                setReportingHeadEmployeeId(mapped.headId);
                if (mapped.branchId !== person.orgBranchId) {
                  setAsDeputy(false);
                }
              }}
            >
              {availableRoles.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Section / Team</Label>
              <Select
                value={branchId}
                onChange={(e) => {
                  const nextB = e.target.value;
                  setBranchId(nextB);
                  const br = workspace.branches.find((b) => b.id === nextB);
                  if (br?.headEmployeeId && br.headEmployeeId !== person.employeeId) {
                    setReportingHeadEmployeeId(br.headEmployeeId);
                  } else {
                    setReportingHeadEmployeeId("");
                  }
                  if (!br) {
                    setAsDeputy(false);
                  } else if (
                    roleCode !== "EMPLOYEE" &&
                    roleCode !== "ADMIN" &&
                    br.headRoleCode !== roleCode
                  ) {
                    setRoleCode("EMPLOYEE");
                  }
                }}
              >
                {sectionOptions.allowUnallocated && (
                  <option value="">
                    {roleCode === "ADMIN" ? "Top Admin (No Section)" : "Unallocated (No Section)"}
                  </option>
                )}
                {sectionOptions.items.map((b) => {
                  const roleTeams = activeBranches.filter(
                    (x) => x.headRoleCode === b.headRoleCode
                  );
                  const teamIdx = roleTeams.findIndex((x) => x.id === b.id);
                  const label =
                    roleTeams.length > 1 && teamIdx >= 0
                      ? `${roleTeams[0].name} — Team ${teamIdx + 1}`
                      : b.name;
                  return (
                    <option key={b.id} value={b.id}>
                      {label} {b.headEmployee ? `(Head: ${brHeadName(b)})` : "(Vacant)"}
                    </option>
                  );
                })}
              </Select>
          </div>
          <div className="space-y-1">
            <Label>Section Head (Leave &amp; Request Approver)</Label>
            {roleCode === "ADMIN" ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600">
                Top Admin — final approver (peer Admins approve their requests; self-approval blocked).
              </div>
            ) : !branchId && roleCode === "EMPLOYEE" ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-900">
                No section selected — this person will sit in <strong>Unallocated</strong> until assigned to a Section / Team above.
              </div>
            ) : !isSectionHeadRole &&
              targetBranch?.headEmployee &&
              targetBranch.headEmployeeId !== person.employeeId ? (
              <>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] font-medium text-slate-800">
                  {targetBranch.headEmployee.fullName} (Fixed Head for {targetBranch.name})
                </div>
                <p className="text-[11px] text-slate-500">
                  Stage-1 approver for leave, overtime, attendance regularization &amp; expenses (fixed by selected section).
                </p>
              </>
            ) : (
              <>
                <Select
                  value={reportingHeadEmployeeId}
                  onChange={(e) => setReportingHeadEmployeeId(e.target.value)}
                >
                  <option value="">
                    {isSectionHeadRole
                      ? "Any Admin (Default Escalation)"
                      : targetBranch?.headEmployee
                      ? "None — Unallocated in Section"
                      : "Admin (Section Head Vacant)"}
                  </option>
                  {headCandidates.map((h) => (
                    <option key={h.employeeId!} value={h.employeeId!}>
                      {h.name} (
                      {targetBranch?.headEmployeeId === h.employeeId
                        ? `${targetBranch.name} Head`
                        : targetBranch?.deputyEmployeeId === h.employeeId
                        ? "Deputy Head"
                        : h.roleName}
                      )
                    </option>
                  ))}
                </Select>
                <p className="text-[11px] text-slate-500">
                  {isSectionHeadRole
                    ? "Section Heads report to Admin, and approve leave/overtime/expense requests for this team."
                    : "Stage-1 approver for this employee's leave, overtime, attendance regularization & expenses."}
                </p>
              </>
            )}
          </div>

          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={asDeputy}
              onChange={(e) => {
                const checked = e.target.checked;
                setAsDeputy(checked);
                if (
                  checked &&
                  targetBranch?.headEmployeeId &&
                  targetBranch.headEmployeeId !== person.employeeId
                ) {
                  setReportingHeadEmployeeId(targetBranch.headEmployeeId);
                } else if (
                  !checked &&
                  targetBranch &&
                  roleCode !== "EMPLOYEE" &&
                  roleCode !== "ADMIN" &&
                  targetBranch.headRoleCode === roleCode
                ) {
                  setReportingHeadEmployeeId(primaryAdminEmpId);
                }
              }}
            />
            <span>Tag as Deputy Head for this branch</span>
          </label>

          {!person.userId && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 space-y-2">
              <label className="flex items-center gap-2 font-medium text-amber-950">
                <input
                  type="checkbox"
                  checked={createLogin}
                  onChange={(e) => setCreateLogin(e.target.checked)}
                />
                <span>Also create portal login now (Employee has no login yet)</span>
              </label>
              {createLogin && (
                <Select
                  value={authMode}
                  onChange={(e) =>
                    setAuthMode(e.target.value as "INVITE_LINK" | "TEMP_PASSWORD")
                  }
                >
                  <option value="INVITE_LINK">Generate Set-Password Invite Link</option>
                  <option value="TEMP_PASSWORD">Generate Temporary Password</option>
                </Select>
              )}
            </div>
          )}

          <div className="space-y-1">
            <Label>Reason / Note</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {existingOtherHead ? "Continue -> Replace Head" : "Save Allocation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

      <Dialog
        open={Boolean(person) && conflictOpen && Boolean(existingOtherHead)}
        onOpenChange={(o) => !o && setConflictOpen(false)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Reassign Existing Head — {existingOtherHead?.fullName}
            </DialogTitle>
            <DialogDescription>
              <strong>{existingOtherHead?.fullName}</strong> is currently Head of{" "}
              <strong>{targetBranch?.name}</strong>. Assigning <strong>{person.name}</strong> as Head
              requires deciding where <strong>{existingOtherHead?.fullName}</strong> should go.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <Label>Where should {existingOtherHead?.fullName} go?</Label>
              <Select
                value={displacedMode}
                onChange={(e) =>
                  setDisplacedMode(
                    e.target.value as "MOVE_UNALLOCATED" | "REASSIGN" | "DOWNGRADE_TO_EMPLOYEE"
                  )
                }
              >
                <option value="MOVE_UNALLOCATED">
                  Move to Unallocated (clear Head role &amp; section)
                </option>
                <option value="REASSIGN">
                  Assign to a different Role / Section
                </option>
                <option value="DOWNGRADE_TO_EMPLOYEE">
                  Keep in {targetBranch?.name} as Executive (Employee) under {person.name}
                </option>
              </Select>
            </div>

            {displacedMode === "REASSIGN" && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="space-y-1">
                  <Label>New Portal Role for {existingOtherHead?.fullName}</Label>
                  <Select
                    value={displacedRoleCode}
                    onChange={(e) => {
                      const nextR = e.target.value;
                      setDisplacedRoleCode(nextR);
                      if (nextR === "ADMIN") {
                        setDisplacedBranchId("");
                      } else if (nextR !== "EMPLOYEE") {
                        const matched = activeBranches.filter(
                          (b) => b.headRoleCode === nextR && b.id !== branchId
                        );
                        if (matched.length > 0) {
                          const preferred = matched.find((b) => !b.headEmployeeId) ?? matched[0];
                          setDisplacedBranchId(preferred.id);
                        }
                      }
                    }}
                  >
                    {availableRoles.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label>New Section / Team for {existingOtherHead?.fullName}</Label>
                  <Select
                    value={displacedBranchId}
                    onChange={(e) => setDisplacedBranchId(e.target.value)}
                  >
                    {displacedSectionOptions.allowUnallocated && (
                      <option value="">
                        {displacedRoleCode === "ADMIN"
                          ? "Top Admin (No Section)"
                          : "Unallocated (No Section)"}
                      </option>
                    )}
                    {displacedSectionOptions.items.map((b) => {
                      const roleTeams = activeBranches.filter(
                        (x) => x.headRoleCode === b.headRoleCode
                      );
                      const teamIdx = roleTeams.findIndex((x) => x.id === b.id);
                      const label =
                        roleTeams.length > 1 && teamIdx >= 0
                          ? `${roleTeams[0].name} — Team ${teamIdx + 1}`
                          : b.name;
                      return (
                        <option key={b.id} value={b.id}>
                          {label} {b.headEmployee ? `(Head: ${brHeadName(b)})` : "(Vacant)"}
                        </option>
                      );
                    })}
                  </Select>
                </div>
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setConflictOpen(false)}
                disabled={saving}
              >
                Back
              </Button>
              <Button
                type="button"
                variant="accent"
                disabled={saving}
                onClick={() =>
                  void submitAllocation({
                    mode: displacedMode,
                    branchId: displacedBranchId || null,
                    roleCode: displacedRoleCode,
                  })
                }
              >
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Confirm &amp; Update Both
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function brHeadName(b: OrgBranchDTO) {
  return b.headEmployee?.fullName ?? "Vacant";
}

// ==========================================
// 3. ADD / REPLACE BRANCH HEAD MODAL
// ==========================================

export function HeadAssignReplaceModal({
  branch,
  defaultAsDeputy = false,
  workspace,
  onClose,
  onDone,
}: {
  branch: OrgBranchDTO | null;
  defaultAsDeputy?: boolean;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: (cred?: { email: string; tempPassword?: string | null; inviteUrl?: string | null }) => void;
}) {
  const [mode, setMode] = useState<"EXISTING" | "NEW">("EXISTING");
  const [headEmployeeId, setHeadEmployeeId] = useState("");
  const [asDeputy, setAsDeputy] = useState(defaultAsDeputy);
  const [oldHeadAction, setOldHeadAction] = useState<
    "DOWNGRADE_TO_EMPLOYEE" | "MOVE_UNALLOCATED" | "DEACTIVATE"
  >("MOVE_UNALLOCATED");
  const [reason, setReason] = useState("");
  const [newPerson, setNewPerson] = useState({
    name: "",
    email: "",
    phone: "",
    designation: "",
    authMode: "INVITE_LINK" as "INVITE_LINK" | "TEMP_PASSWORD",
  });
  const [targetBranchId, setTargetBranchId] = useState(branch?.id ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (branch) {
      setTargetBranchId(branch.id);
      setAsDeputy(Boolean(defaultAsDeputy));
      setOldHeadAction("MOVE_UNALLOCATED");
      setHeadEmployeeId("");
      setReason("");
    }
  }, [branch, defaultAsDeputy]);

  if (!branch) return null;
  const sameRoleTeams = workspace.branches.filter(
    (b) => b.headRoleCode === branch.headRoleCode && b.isActive && !b.isHidden
  );
  const activeBranch = sameRoleTeams.find((b) => b.id === targetBranchId) ?? branch;
  const isReplace = Boolean(activeBranch.headEmployeeId) && !asDeputy;
  const candidates = workspace.people.filter(
    (p) => p.employeeId && p.employeeId !== activeBranch.headEmployeeId && p.employeeStatus !== "EXITED" &&
      (!asDeputy || !workspace.branches.some(b => b.headEmployeeId === p.employeeId))
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ASSIGN_HEAD",
          branchId: activeBranch.id,
          headEmployeeId: mode === "EXISTING" ? headEmployeeId : null,
          newPerson: mode === "NEW" ? newPerson : undefined,
          asDeputy,
          oldHeadAction: isReplace ? oldHeadAction : undefined,
          reason: reason.trim() || `Assigned ${asDeputy ? "Deputy" : "Head"} for ${activeBranch.name}`,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Failed to update branch Head");
        return;
      }
      toast.success(
        asDeputy
          ? `Deputy Head assigned for ${activeBranch.name}`
          : isReplace
          ? `Head replaced & team transferred to successor`
          : `Head assigned for ${activeBranch.name}`
      );
      onDone(
        d.invitePath || d.oneTimePassword
          ? {
              email: newPerson.email,
              inviteUrl: d.invitePath ? `${window.location.origin}${d.invitePath}` : null,
              tempPassword: d.oneTimePassword,
            }
          : undefined
      );
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={Boolean(branch)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {asDeputy || !activeBranch.headEmployee
              ? `Add Head — ${branch.name}`
              : `Replace / Deputy Head — ${branch.name}`}
          </DialogTitle>
          <DialogDescription>
            Branch role: <strong>{activeBranch.headRoleCode}</strong> &bull; Department:{" "}
            {activeBranch.department?.name ?? "None"} &bull; Reports to Admin
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {sameRoleTeams.length > 1 && (
            <div className="space-y-1">
              <Label>Select Team *</Label>
              <Select
                value={activeBranch.id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const nextTeam = sameRoleTeams.find((t) => t.id === nextId);
                  setTargetBranchId(nextId);
                  setHeadEmployeeId("");
                  if (!nextTeam?.headEmployeeId) {
                    setAsDeputy(false);
                  }
                }}
              >
                {sameRoleTeams.map((t, idx) => (
                  <option key={t.id} value={t.id}>
                    Team {idx + 1}
                    {t.headEmployee ? ` — Head: ${t.headEmployee.fullName}` : " — Vacant"}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {activeBranch.headEmployee && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 space-y-1.5">
              <p className="font-medium text-amber-950">
                Current Head: {activeBranch.headEmployee.fullName}
              </p>
              <label className="flex items-center gap-2 text-amber-900">
                <input
                  type="checkbox"
                  checked={asDeputy}
                  onChange={(e) => setAsDeputy(e.target.checked)}
                />
                <span>Keep current Head and add this person as Deputy instead</span>
              </label>
            </div>
          )}

          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={mode === "EXISTING" ? "default" : "outline"}
              onClick={() => setMode("EXISTING")}
            >
              Link Existing Employee
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "NEW" ? "default" : "outline"}
              onClick={() => setMode("NEW")}
            >
              Create New Person &amp; Login
            </Button>
          </div>

          {mode === "EXISTING" ? (
            <div className="space-y-1">
              <Label>Select Employee *</Label>
              <Select
                required
                value={headEmployeeId}
                onChange={(e) => setHeadEmployeeId(e.target.value)}
              >
                <option value="">Choose person...</option>
                {candidates.map((c) => (
                  <option key={c.employeeId!} value={c.employeeId!}>
                    {c.name} ({c.empCode}) &bull; {c.roleName}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Full Name *</Label>
                <Input
                  required
                  value={newPerson.name}
                  onChange={(e) => setNewPerson({ ...newPerson, name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Work Email *</Label>
                <Input
                  type="email"
                  required
                  value={newPerson.email}
                  onChange={(e) => setNewPerson({ ...newPerson, email: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Mobile</Label>
                <Input
                  value={newPerson.phone}
                  onChange={(e) => setNewPerson({ ...newPerson, phone: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Credential</Label>
                <Select
                  value={newPerson.authMode}
                  onChange={(e) =>
                    setNewPerson({
                      ...newPerson,
                      authMode: e.target.value as "INVITE_LINK" | "TEMP_PASSWORD",
                    })
                  }
                >
                  <option value="INVITE_LINK">Invite Link</option>
                  <option value="TEMP_PASSWORD">Temp Password</option>
                </Select>
              </div>
            </div>
          )}

          {isReplace && (
            <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <Label>What happens to outgoing Head ({activeBranch.headEmployee?.fullName})?</Label>
              <Select
                value={oldHeadAction}
                onChange={(e) =>
                  setOldHeadAction(
                    e.target.value as "DOWNGRADE_TO_EMPLOYEE" | "MOVE_UNALLOCATED" | "DEACTIVATE"
                  )
                }
              >
                <option value="MOVE_UNALLOCATED">Move to Unallocated (no role / section)</option>
                <option value="DOWNGRADE_TO_EMPLOYEE">
                  Downgrade to Executive (reports to new Head)
                </option>
                <option value="DEACTIVATE">Deactivate Portal Login</option>
              </Select>
              <p className="text-[11px] text-slate-500">
                All existing team members under {activeBranch.headEmployee?.fullName} will be transferred automatically to the new Head.
              </p>
            </div>
          )}

          <div className="space-y-1">
            <Label>Reason (Optional)</Label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Leadership handover / New branch head onboarding"
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {asDeputy ? "Assign Deputy" : isReplace ? "Replace Head & Transfer Team" : "Assign Head"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 4. ADD EXECUTIVE OR ADD ADMIN MODAL
// ==========================================

export function AddExecOrAdminModal({
  mode,
  branch,
  workspace,
  onClose,
  onDone,
}: {
  mode: "EXECUTIVE" | "ADMIN" | null;
  branch?: OrgBranchDTO | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: (cred?: { email: string; tempPassword?: string | null; inviteUrl?: string | null }) => void;
}) {
  const [linkExisting, setLinkExisting] = useState(false);
  const [employeeId, setEmployeeId] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [designation, setDesignation] = useState("");
  const [branchId, setBranchId] = useState(branch?.id ?? "");
  const [reportingHeadId, setReportingHeadId] = useState(branch?.headEmployeeId ?? "");
  const [authMode, setAuthMode] = useState<"INVITE_LINK" | "TEMP_PASSWORD">("INVITE_LINK");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setBranchId(branch?.id ?? "");
    setReportingHeadId(branch?.headEmployeeId ?? "");
    setLinkExisting(false);
    setEmployeeId("");
    setName("");
    setEmail("");
    setPhone("");
    setDesignation(mode === "ADMIN" ? "System Administrator" : "Executive");
  }, [mode, branch]);

  if (!mode) return null;

  const eligibleBranches = workspace.branches.filter(b => b.isActive && !b.isHidden);

  const noLoginEmps = workspace.people.filter(
    (p) => !p.userId && p.employeeId && p.employeeStatus !== "EXITED"
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ALLOCATE",
          employeeId: linkExisting ? employeeId : null,
          branchId: mode === "ADMIN" ? null : branchId || null,
          reportingHeadEmployeeId: mode === "ADMIN" ? null : reportingHeadId || null,
          roleCode: mode === "ADMIN" ? "ADMIN" : "EMPLOYEE",
          createLogin: true,
          name,
          email,
          phone,
          designation,
          authMode,
          reason: `Added ${mode} via Org Chart`,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not create user");
        return;
      }
      toast.success(`${mode === "ADMIN" ? "Admin" : "Executive"} added`);
      onDone({
        email,
        inviteUrl: d.invitePath ? `${window.location.origin}${d.invitePath}` : null,
        tempPassword: d.oneTimePassword,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={Boolean(mode)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {mode === "ADMIN"
              ? "Add Admin User"
              : `Add Executive${branch ? ` — ${branch.name}` : ""}`}
          </DialogTitle>
          <DialogDescription>
            {mode === "ADMIN"
              ? "Admins have full access across all modules. At least two Admins are recommended."
              : "Creates an Employee account linked to this branch and reporting Head."}
          </DialogDescription>
        </DialogHeader>

        {mode === "ADMIN" && workspace.alerts.onlyOneAdmin && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
            <span>Only 1 active Admin exists right now — adding a second Admin protects against lockout.</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {noLoginEmps.length > 0 && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={linkExisting}
                onChange={(e) => setLinkExisting(e.target.checked)}
              />
              <span>Link an existing Employee without login ({noLoginEmps.length} available)</span>
            </label>
          )}

          {linkExisting ? (
            <div className="space-y-1">
              <Label>Select Employee *</Label>
              <Select
                required
                value={employeeId}
                onChange={(e) => {
                  const p = noLoginEmps.find((x) => x.employeeId === e.target.value);
                  setEmployeeId(e.target.value);
                  if (p) {
                    setName(p.name);
                    setEmail(p.email);
                    setPhone(p.phone || "");
                    setDesignation(p.designation);
                  }
                }}
              >
                <option value="">Choose employee...</option>
                {noLoginEmps.map((p) => (
                  <option key={p.employeeId!} value={p.employeeId!}>
                    {p.empCode} — {p.name} ({p.departmentName ?? "No Dept"})
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Full Name *</Label>
                <Input required value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Work Email *</Label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Mobile</Label>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Designation</Label>
                <Input value={designation} onChange={(e) => setDesignation(e.target.value)} />
              </div>
            </div>
          )}

          {mode === "EXECUTIVE" && (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Branch</Label>
                <Select
                  value={branchId}
                  onChange={(e) => {
                    setBranchId(e.target.value);
                    const b = workspace.branches.find((x) => x.id === e.target.value);
                    setReportingHeadId(b?.headEmployeeId ?? "");
                  }}
                >
                  <option value="">Unallocated</option>
                  {eligibleBranches.map(b => {
                    const teams = eligibleBranches.filter(team => team.headRoleCode === b.headRoleCode);
                    const label = teams.length > 1 ? teams[0].name + " — Team " + (teams.indexOf(b) + 1) : b.name;
                    return <option key={b.id} value={b.id}>{label}</option>;
                  })}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Reporting Head</Label>
                <Select
                  value={reportingHeadId}
                  onChange={(e) => setReportingHeadId(e.target.value)}
                >
                  <option value="">None</option>
                  {workspace.people
                    .filter(p => p.employeeId && p.employeeId !== employeeId && (p.roleCode === "ADMIN" || eligibleBranches.some(b => b.headEmployeeId === p.employeeId)))
                    .map((h) => (
                      <option key={h.employeeId!} value={h.employeeId!}>
                        {h.name} ({h.roleName})
                      </option>
                    ))}
                </Select>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <Label>Onboarding Credential</Label>
            <Select
              value={authMode}
              onChange={(e) =>
                setAuthMode(e.target.value as "INVITE_LINK" | "TEMP_PASSWORD")
              }
            >
              <option value="INVITE_LINK">Generate Set-Password Invite Link (72h)</option>
              <option value="TEMP_PASSWORD">Show One-Time Temporary Password</option>
            </Select>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              <UserPlus className="mr-1 h-3.5 w-3.5" />
              Create {mode === "ADMIN" ? "Admin" : "Executive"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 5. DEACTIVATE HEAD SUCCESSOR MODAL
// ==========================================

export function DeactivateHeadSuccessorModal({
  person,
  workspace,
  onClose,
  onDone,
}: {
  person: OrgPersonDTO | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: () => void;
}) {
  const [successorId, setSuccessorId] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  if (!person || !person.userId) return null;

  const team = workspace.branches.find(b => person.employeeId && b.headEmployeeId === person.employeeId);
  const candidates = workspace.people.filter(p =>
    p.employeeId && p.employeeId !== person.employeeId && p.employeeStatus !== "EXITED" &&
    p.portalStatus !== "DEACTIVATED" && (!team || !workspace.branches.some(b => b.headEmployeeId === p.employeeId)) &&
    (team?.headRoleCode !== "ADMIN" || p.roleCode === "ADMIN")
  );

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!person?.userId) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "DEACTIVATE_HEAD",
          userId: person.userId,
          successorEmployeeId: successorId || null,
          reason,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not deactivate Head");
        return;
      }
      toast.success(`${person.name} deactivated & team transferred`);
      onDone();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={Boolean(person)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Choose Successor Before Deactivating Head</DialogTitle>
          <DialogDescription>
            {person.name} leads a branch or reporting team. Select who takes over their team before deactivation.
            {team && " The successor moves to " + team.name + " and takes its head role. The outgoing login loses that role."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleConfirm} className="space-y-3 text-xs">
          <div className="space-y-1">
            <Label>Successor Employee *</Label>
            <Select required value={successorId} onChange={(e) => setSuccessorId(e.target.value)}>
              <option value="">Select team successor...</option>
              {candidates.map((c) => (
                <option key={c.employeeId!} value={c.employeeId!}>
                  {c.name} ({c.empCode}) &bull; {c.roleName}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Reason *</Label>
            <Input
              required
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Resignation / Handover to Deputy"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Transfer Team &amp; Deactivate
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 6. MANAGE BRANCHES MODAL
// ==========================================

export function ManageBranchesModal({
  open,
  workspace,
  onClose,
  onDone,
}: {
  open: boolean;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [newDeptId, setNewDeptId] = useState("");
  const [deptName, setDeptName] = useState("");
  const [deptCode, setDeptCode] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [sectionError, setSectionError] = useState("");
  const customDepartment = newDeptId === "__NEW_DEPT__";
  const [newHeadRole, setNewHeadRole] = useState("EMPLOYEE");
  const [customRoleCode, setCustomRoleCode] = useState("");
  const [newColor, setNewColor] = useState("#0f766e");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [saving, setSaving] = useState(false);

  const availableRoles = workspace.roles?.length
    ? workspace.roles
    : [
        { code: "ADMIN", name: "Admin" },
        { code: "SALES_HEAD", name: "Sales Head" },
        { code: "PRODUCTION_HEAD", name: "Production Head" },
        { code: "STORE_HEAD", name: "Store Head" },
        { code: "EMPLOYEE", name: "Employee" },
      ];

  const resolvedRoleCode =
    newHeadRole === "__CUSTOM__"
      ? customRoleCode.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_") || "EMPLOYEE"
      : newHeadRole;

  async function runBranchAction(payload: Record<string, unknown>, msg: string) {
    setSectionError("");
    setSaving(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "MANAGE_BRANCH", ...payload }),
      });
      const d = await res.json();
      if (!res.ok) {
        if (payload.branchAction === "CREATE") setSectionError(d.error || "Section creation failed");
        else toast.error(d.error || "Branch update failed");
        return;
      }
      if (payload.branchAction === "CREATE") {
        setNewName("");
        setCustomRoleCode("");
        setDeptName("");
        setDeptCode("");
        setNewDeptId("");
      }
      toast.success(msg);
      onDone();
    } catch {
      toast.error("Could not save the section. Please retry.");
    } finally {
      setSaving(false);
    }
  }

  const activeBranches = workspace.branches.filter((b) => b.isActive);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto max-w-4xl">
        <DialogHeader>
          <DialogTitle>Manage Organisation Sections</DialogTitle>
          <DialogDescription>
            Add a new section (Manager, Sales, Accounts, or any user-defined role), rename sections, or hide empty ones.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-5 text-xs">
          {/* Left: Existing Sections */}
          <div className="space-y-2 min-w-0">
            <p className="font-semibold text-slate-800">
              Existing Sections ({workspace.branches.length})
            </p>
            {workspace.branches.length > 8 && <Input type="search" aria-label="Find existing section"
              placeholder="Find a section or team" value={sectionFilter} onChange={e => setSectionFilter(e.target.value)} />}
            <div className="max-h-[54vh] overflow-y-auto pr-1 space-y-2">
              {workspace.branches.filter(b => [b.name, b.headRoleCode, b.department?.name]
                .some(text => text?.toLowerCase().includes(sectionFilter.trim().toLowerCase()))).map((b) => {
                const roleTeams = activeBranches.filter(
                  (x) => x.headRoleCode === b.headRoleCode
                );
                const teamIdx = roleTeams.findIndex((x) => x.id === b.id);
                const displayName =
                  b.isActive && roleTeams.length > 1 && teamIdx >= 0
                    ? `${roleTeams[0].name} — Team ${teamIdx + 1}`
                    : b.name;
                const roleDisplayName =
                  availableRoles.find((r) => r.code === b.headRoleCode)?.name ?? b.headRoleCode;
                const isEditing = editingId === b.id;

                return (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: b.colorHex }}
                      />
                      {isEditing ? (
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <Input
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            className="h-7 text-xs flex-1"
                            autoFocus
                          />
                          <Button
                            size="sm"
                            variant="accent"
                            className="h-7 px-2.5 text-[11px] shrink-0"
                            disabled={saving || !editingName.trim()}
                            onClick={() => {
                              const nextName = editingName.trim();
                              if (nextName && nextName !== b.name) {
                                void runBranchAction(
                                  { branchAction: "UPDATE", branchId: b.id, name: nextName },
                                  "Section renamed"
                                );
                              }
                              setEditingId(null);
                            }}
                          >
                            Save
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] shrink-0"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                            <span className="truncate">{displayName}</span>
                            {b.isHidden && (
                              <Badge variant="outline" className="text-[10px] shrink-0">
                                Hidden
                              </Badge>
                            )}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            Role: {roleDisplayName} &bull; Dept: {b.department?.name ?? "None"} &bull; Limit: {b.maxTeamSizeWarning}
                          </p>
                        </div>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-[11px]"
                          disabled={saving}
                          onClick={() => {
                            setEditingId(b.id);
                            setEditingName(b.name);
                          }}
                        >
                          Rename
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-[11px]"
                          disabled={saving}
                          onClick={() =>
                            void runBranchAction(
                              {
                                branchAction: b.isHidden ? "UNHIDE" : "HIDE_EMPTY",
                                branchId: b.id,
                              },
                              b.isHidden ? "Section shown" : "Empty section hidden"
                            )
                          }
                        >
                          {b.isHidden ? "Unhide" : "Hide Empty"}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Add New Section Form */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3 h-fit">
            <div>
              <p className="font-semibold text-slate-900 text-sm">Add New Section</p>
              <p className="text-[11px] text-slate-500">
                Creates a new org column with a built-in or user-defined role.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="space-y-1">
                <Label>Section Name *</Label>
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Accounts, Quality, Technical R&D"
                  className="bg-white"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="section-dept">Linked Department</Label>
                <Select
                  id="section-dept"
                  value={newDeptId}
                  onChange={(e) => setNewDeptId(e.target.value)}
                  className="bg-white"
                >
                  <option value="">None</option>
                  <option value="__NEW_DEPT__">+ Add custom department</option>
                  {workspace.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                {customDepartment && <div className="mb-3 space-y-2 rounded-lg border border-indigo-100 bg-white p-3">
                  <Label htmlFor="org-dept-name">Department name *</Label>
                  <Input id="org-dept-name" placeholder="e.g. Quality Assurance" maxLength={100}
                    value={deptName} onChange={e => setDeptName(e.target.value)} />
                  <Label htmlFor="org-dept-code">Department code *</Label>
                  <Input id="org-dept-code" placeholder="e.g. QA" maxLength={24}
                    value={deptCode} onChange={e => setDeptCode(e.target.value.toUpperCase())} />
                  <p className="text-xs text-slate-500">Add Section will also create this department in HRM.</p>
                </div>}
                <Label>Section Head Role</Label>
                <Select
                  value={newHeadRole}
                  onChange={(e) => setNewHeadRole(e.target.value)}
                  className="bg-white"
                >
                  {availableRoles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
                  <option value="__CUSTOM__">+ Custom / User-defined Role...</option>
                </Select>
              </div>
              {newHeadRole === "__CUSTOM__" && (
                <div className="space-y-1">
                  <Label>Custom Role Name *</Label>
                  <Input
                    value={customRoleCode}
                    onChange={(e) => setCustomRoleCode(e.target.value)}
                    placeholder="e.g. QC_HEAD or ACCOUNTANT"
                    className="bg-white"
                  />
                </div>
              )}
              <div className="space-y-1">
                <Label>Section Color</Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="color"
                    value={newColor}
                    onChange={(e) => setNewColor(e.target.value)}
                    className="h-9 w-16 p-1 bg-white cursor-pointer"
                  />
                  <span className="font-mono text-[11px] text-slate-500">{newColor}</span>
                </div>
              </div>
            </div>

            {sectionError && <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-800">{sectionError}</p>}
            <Button
              variant="accent"
              size="sm"
              className="w-full"
              disabled={
                saving ||
                !newName.trim() ||
                (customDepartment && (deptName.trim().length < 2 || deptCode.trim().length < 2)) ||
                (newHeadRole === "__CUSTOM__" && !customRoleCode.trim())
              }
              onClick={() => {
                void runBranchAction(
                  {
                    branchAction: "CREATE",
                    name: newName,
                    departmentId: customDepartment ? null : newDeptId || null,
                    newDepartment: customDepartment ? { name: deptName, code: deptCode } : undefined,
                    headRoleCode: resolvedRoleCode,
                    colorHex: newColor,
                  },
                  `Created section ${newName}`
                );
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Section
            </Button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 7. ACTING HEAD (DELEGATION) MODAL
// ==========================================

export function ActingHeadModal({
  open,
  defaultBranchId,
  workspace,
  onClose,
  onDone,
}: {
  open: boolean;
  defaultBranchId?: string | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: () => void;
}) {
  const [branchId, setBranchId] = useState("");
  const [actingEmpId, setActingEmpId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [reason, setReason] = useState("Head on approved leave");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const chosenId = defaultBranchId || branchId || workspace.branches.find(b => b.isActive && !b.isHidden)?.id || "";
    if (chosenId) {
      setBranchId(chosenId);
      const br = workspace.branches.find((b) => b.id === chosenId);
      const suggestion = workspace.actingSuggestions.find((s) => s.branchId === chosenId);
      setActingEmpId(br?.actingHeadEmployeeId ?? "");
      setFromDate(br?.actingFrom ?? suggestion?.fromDate ?? "");
      setToDate(br?.actingTo ?? suggestion?.toDate ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultBranchId, workspace]);

  function chooseTeam(id: string) {
    const team = workspace.branches.find(b => b.id === id);
    setBranchId(id);
    setActingEmpId(team?.actingHeadEmployeeId ?? "");
    setFromDate(team?.actingFrom ?? "");
    setToDate(team?.actingTo ?? "");
  }
  const selectedTeam = workspace.branches.find(b => b.id === branchId);
  const candidates = workspace.people.filter(
    (p) => p.employeeId && p.employeeStatus !== "EXITED" && p.employeeId !== selectedTeam?.headEmployeeId
  );

  async function saveDelegation(clear = false) {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET_ACTING_HEAD",
          branchId,
          actingHeadEmployeeId: clear ? null : actingEmpId || null,
          actingFrom: clear ? null : fromDate,
          actingTo: clear ? null : toDate,
          reason: clear ? "Cleared acting Head delegation" : reason,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not update acting Head");
        return;
      }
      toast.success(clear ? "Acting Head cleared" : "Acting Head delegation saved");
      onDone();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-amber-600" />
            Acting Head Delegation (Leave Coverage)
          </DialogTitle>
          <DialogDescription>
            Temporarily route team HRM approvals to an Acting Head between start and end dates. Reverts automatically after end date.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          {workspace.actingSuggestions.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 space-y-1.5">
              <p className="font-semibold text-amber-950">Suggested From Leave Requests:</p>
              {workspace.actingSuggestions.map((s, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2">
                  <span>
                    {s.branchName} Head has {s.status.toLowerCase()} {s.policyName} ({formatDateIN(s.fromDate)} &ndash; {formatDateIN(s.toDate)})
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 bg-white text-[10px]"
                    onClick={() => {
                      chooseTeam(s.branchId);
                      setFromDate(s.fromDate);
                      setToDate(s.toDate);
                    }}
                  >
                    Use Dates
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1">
            <Label>Branch / Team</Label>
            <Select value={branchId} onChange={(e) => chooseTeam(e.target.value)}>
              {workspace.branches.filter(b => b.isActive && !b.isHidden).map((b) => {
                const roleTeams = workspace.branches.filter(
                  (x) => x.headRoleCode === b.headRoleCode && x.isActive && !x.isHidden
                );
                const teamIdx = roleTeams.findIndex((x) => x.id === b.id);
                const label =
                  roleTeams.length > 1 && teamIdx >= 0
                    ? `${roleTeams[0].name} — Team ${teamIdx + 1}`
                    : b.name;
                return (
                  <option key={b.id} value={b.id}>
                    {label}{" "}
                    {b.actingHeadEmployee
                      ? `(Delegated to ${b.actingHeadEmployee.fullName})`
                      : ""}
                  </option>
                );
              })}
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Acting Head Employee</Label>
            <Select value={actingEmpId} onChange={(e) => setActingEmpId(e.target.value)}>
              <option value="">Choose acting Head...</option>
              {candidates.map((c) => (
                <option key={c.employeeId!} value={c.employeeId!}>
                  {c.name} ({c.empCode}) &bull; {c.designation}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <Label>Start Date</Label>
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>End Date</Label>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1">
            <Label>Reason</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>

        <DialogFooter className="flex justify-between">
          <Button
            type="button"
            variant="outline"
            disabled={saving || !selectedTeam?.actingHeadEmployeeId}
            onClick={() => void saveDelegation(true)}
          >
            Clear Existing
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="accent"
              disabled={saving || !branchId || !actingEmpId || !fromDate || !toDate}
              onClick={() => void saveDelegation(false)}
            >
              Set Acting Head
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 8. 90-DAY ACCESS REVIEW MODAL
// ==========================================

export function AccessReviewModal({
  open,
  workspace,
  currentUserId,
  onClose,
  onDone,
}: {
  open: boolean;
  workspace: OrgWorkspaceDTO;
  currentUserId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const userRows = workspace.people.filter((p) => Boolean(p.userId));
  const [decisions, setDecisions] = useState<
    Record<string, { roleCode: string; status: "CONFIRMED" | "CHANGED" | "DEACTIVATE" }>
  >({});
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const map: Record<
      string,
      { roleCode: string; status: "CONFIRMED" | "CHANGED" | "DEACTIVATE" }
    > = {};
    for (const u of userRows) {
      if (u.userId) {
        map[u.userId] = {
          roleCode: u.roleCode || "EMPLOYEE",
          status: "CONFIRMED",
        };
      }
    }
    setDecisions(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function submitReview() {
    setSaving(true);
    try {
      const items = Object.entries(decisions).map(([userId, d]) => ({
        userId,
        confirmedRoleCode: d.roleCode,
        status: d.status,
      }));
      const res = await fetch("/api/settings/access-reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes, items }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Access review failed");
        return;
      }
      toast.success("90-day Access Review completed & logged");
      onDone();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-emerald-600" />
            Periodic Access Review (Every 90 Days)
          </DialogTitle>
          <DialogDescription>
            Confirm, update roles, or flag inactive logins for deactivation. Last review:{" "}
            {workspace.accessReviewStatus.lastReviewedAt
              ? formatDateIN(workspace.accessReviewStatus.lastReviewedAt)
              : "None recorded"}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[55vh] overflow-y-auto space-y-2 text-xs">
          {userRows.map((u) => {
            const dec = decisions[u.userId!] ?? {
              roleCode: u.roleCode || "EMPLOYEE",
              status: "CONFIRMED" as const,
            };
            const isSelf = u.userId === currentUserId;
            return (
              <div
                key={u.userId!}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{u.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {u.email} &bull; Last login:{" "}
                    {u.lastLoginAt ? formatDateIN(u.lastLoginAt) : "Never"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Select
                    className="h-7 w-36 text-[11px]"
                    disabled={isSelf || dec.status === "DEACTIVATE"}
                    value={dec.roleCode}
                    onChange={(e) =>
                      setDecisions((prev) => ({
                        ...prev,
                        [u.userId!]: {
                          roleCode: e.target.value,
                          status: e.target.value !== u.roleCode ? "CHANGED" : "CONFIRMED",
                        },
                      }))
                    }
                  >
                    {(workspace.roles?.length
                      ? workspace.roles
                      : [
                          { code: "ADMIN", name: "Admin" },
                          { code: "SALES_HEAD", name: "Sales Head" },
                          { code: "PRODUCTION_HEAD", name: "Production Head" },
                          { code: "STORE_HEAD", name: "Store Head" },
                          { code: "EMPLOYEE", name: "Employee" },
                        ]
                    ).map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    className="h-7 w-32 text-[11px]"
                    disabled={isSelf}
                    value={dec.status}
                    onChange={(e) =>
                      setDecisions((prev) => ({
                        ...prev,
                        [u.userId!]: {
                          ...dec,
                          status: e.target.value as "CONFIRMED" | "CHANGED" | "DEACTIVATE",
                        },
                      }))
                    }
                  >
                    <option value="CONFIRMED">Confirm</option>
                    <option value="CHANGED">Changed Role</option>
                    <option value="DEACTIVATE">Deactivate</option>
                  </Select>
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-1 text-xs">
          <Label>Review Notes (Optional)</Label>
          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Quarterly Q4 access check completed"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" disabled={saving} onClick={() => void submitReview()}>
            {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
            Complete Review &amp; Record Date
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 9. BULK INVITE WITH ROLE SELECTION MODAL
// ==========================================

export function BulkInviteModal({
  open,
  initialSelection,
  workspace,
  onClose,
  onDone,
}: {
  open: boolean;
  initialSelection?: Set<string> | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: () => void;
}) {
  const branchHeadEmpIds = new Set(
    workspace.branches.map((b) => b.headEmployeeId).filter((x): x is string => Boolean(x))
  );
  const candidates = workspace.people.filter(
    (p) =>
      (!initialSelection || initialSelection.has(p.nodeKey)) &&
      p.employeeStatus !== "EXITED" &&
      !(p.employeeId && branchHeadEmpIds.has(p.employeeId)) &&
      (p.portalStatus === "NO_LOGIN" ||
        (p.isActiveUser && !p.lastLoginAt && p.roleCode === "EMPLOYEE"))
  );

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const roleCode = "EMPLOYEE";
  const [branchId, setBranchId] = useState("");
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<
    Array<{ name: string; email: string; roleCode: string; invitePath: string }>
  >([]);

  const activeBranches = workspace.branches.filter((b) => b.isActive && !b.isHidden);

  useEffect(() => {
    if (open) {
      const noLoginKeys = candidates
        .filter((p) => p.portalStatus === "NO_LOGIN")
        .map((p) => p.nodeKey);
      setSelected(new Set(initialSelection ? candidates.map(c => c.nodeKey) : noLoginKeys));
      setBranchId(activeBranches[0]?.id ?? "");
      setResults([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const selectedInviteBranch = activeBranches.find((b) => b.id === branchId) ?? null;

  function toggleAll() {
    if (selected.size === candidates.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(candidates.map((c) => c.nodeKey)));
    }
  }

  async function sendBulkInvites() {
    const chosen = candidates.filter((c) => selected.has(c.nodeKey));
    if (chosen.length === 0) {
      toast.error("Select at least one person to invite.");
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BULK_ACTION",
          bulkAction: "INVITE",
          roleCode,
          branchId: branchId || null,
          userIds: chosen.map((c) => c.userId).filter(Boolean),
          employeeIds: chosen
            .filter((c) => !c.userId && c.employeeId)
            .map((c) => c.employeeId),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Bulk invite failed");
        return;
      }
      setResults(d.invites ?? []);
      toast.success(`Generated ${(d.invites ?? []).length} invite link(s) as ${roleCode}`);
    } finally {
      setSending(false);
    }
  }

  function dismiss() {
    if (sending) return;
    onClose();
    if (results.length) {
      setResults([]);
      onDone();
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && dismiss()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="h-5 w-5 text-amber-600" />
            Invite Pending Employees in Bulk
          </DialogTitle>
          <DialogDescription>
            Generate 72-hour links for pending employees in the selected team. Share the links manually. No email is sent.
          </DialogDescription>
        </DialogHeader>

        {results.length > 0 ? (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
              <span>
                <strong>{results.length} invite link(s) ready</strong> (valid for 72 hours, role:{" "}
                <strong>{results[0]?.roleCode}</strong>).
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 bg-white text-[11px]"
                onClick={() => {
                  const text = results
                    .map(
                      (r) =>
                        `${r.name} (${r.email}) [${r.roleCode}]: ${window.location.origin}${r.invitePath}`
                    )
                    .join("\n");
                  navigator.clipboard.writeText(text);
                  toast.success("Copied all invite links");
                }}
              >
                <Copy className="mr-1 h-3 w-3" /> Copy All
              </Button>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-2">
              {results.map((r) => (
                <div
                  key={r.email}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {r.name} <span className="text-slate-400">({r.roleCode})</span>
                    </p>
                    <p className="truncate font-mono text-[11px] text-slate-600">
                      {typeof window !== "undefined" ? `${window.location.origin}${r.invitePath}` : r.invitePath}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 text-[11px]"
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}${r.invitePath}`);
                      toast.success(`Copied invite for ${r.name}`);
                    }}
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button onClick={dismiss}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="space-y-1">
                <Label>Assign Portal Role</Label>
                <div className="flex h-9 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700">
                  Employee (Fixed for Bulk Invite)
                </div>
              </div>
              <div className="space-y-1">
                <Label>Assign to Section / Team *</Label>
                <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  {activeBranches.map((b) => {
                    const roleTeams = activeBranches.filter(
                      (x) => x.headRoleCode === b.headRoleCode
                    );
                    const teamIdx = roleTeams.findIndex((x) => x.id === b.id);
                    const label =
                      roleTeams.length > 1 && teamIdx >= 0
                        ? `${roleTeams[0].name} — Team ${teamIdx + 1}`
                        : b.name;
                    return (
                      <option key={b.id} value={b.id}>
                        {label} {b.headEmployee ? `(Head: ${brHeadName(b)})` : "(Vacant)"}
                      </option>
                    );
                  })}
                </Select>
              </div>
              <div className="sm:col-span-2 space-y-1">
                <Label>Section Head (Fixed)</Label>
                <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700">
                  {selectedInviteBranch?.headEmployee
                    ? `${selectedInviteBranch.headEmployee.fullName} (Fixed for selected section)`
                    : "Vacant — No Head assigned for this section yet"}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">
                Pending Employees ({candidates.length})
              </span>
              {candidates.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAll}
                  className="text-amber-700 font-medium hover:underline"
                >
                  {selected.size === candidates.length ? "Deselect All" : "Select All"}
                </button>
              )}
            </div>

            <div className="max-h-60 overflow-y-auto space-y-1.5 border border-slate-200 rounded-xl p-2">
              {candidates.length === 0 ? (
                <p className="py-6 text-center text-slate-500">
                  All active employees already have logins and have signed in.
                </p>
              ) : (
                candidates.map((c) => {
                  const checked = selected.has(c.nodeKey);
                  return (
                    <label
                      key={c.nodeKey}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 cursor-pointer ${
                        checked
                          ? "border-amber-300 bg-amber-50/50"
                          : "border-transparent hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(c.nodeKey)) next.delete(c.nodeKey);
                              else next.add(c.nodeKey);
                              return next;
                            });
                          }}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {c.name} {c.empCode ? `(${c.empCode})` : ""}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {c.email} &bull; {c.departmentName ?? "No Dept"}
                          </p>
                        </div>
                      </div>
                      <Badge variant={c.portalStatus === "NO_LOGIN" ? "warning" : "secondary"}>
                        {c.portalStatus === "NO_LOGIN" ? "No login" : "Never logged in"}
                      </Badge>
                    </label>
                  );
                })
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" disabled={sending} onClick={dismiss}>
                Cancel
              </Button>
              <Button
                variant="accent"
                disabled={sending || selected.size === 0 || !branchId}
                onClick={() => void sendBulkInvites()}
              >
                {sending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Generate Links ({selected.size})
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 10. SECTION FUNCTIONALITY & PART VISIBILITY MODAL
// ==========================================

const MODULE_SUB_PARTS: Record<string, Array<{ key: string; label: string }>> = {
  cms: [
    { key: "pages", label: "Website Pages & Banners" },
    { key: "products_showcase", label: "Public Product Catalogue" },
    { key: "media", label: "Media & Brochures" },
  ],
  crm: [
    { key: "leads", label: "Leads Pipeline" },
    { key: "customers", label: "Customers & Dealers" },
    { key: "activities", label: "Follow-ups & Activities" },
    { key: "assign_export", label: "Reassign & Export" },
  ],
  quotations_orders: [
    { key: "quotations", label: "Quotations" },
    { key: "sales_orders", label: "Sales Orders" },
    { key: "discounts", label: "Discounts & Approvals" },
    { key: "margin", label: "Cost / Margin Info" },
  ],
  catalogue_prices: [
    { key: "catalogue", label: "Product Specifications" },
    { key: "prices", label: "Rate & Price Lists" },
    { key: "propose_changes", label: "Propose Price Updates" },
  ],
  stock_inventory: [
    { key: "balances", label: "Stock Balances" },
    { key: "material_requests", label: "Material Requests / Issues" },
    { key: "adjustments", label: "Stock Adjustments" },
    { key: "alerts", label: "Low-Stock Alerts" },
  ],
  purchase: [
    { key: "suppliers", label: "Suppliers" },
    { key: "purchase_orders", label: "Purchase Orders (PO)" },
    { key: "grn", label: "GRN & Receiving" },
    { key: "rates", label: "Purchase Rates" },
  ],
  production: [
    { key: "bom", label: "BOM & Formulations" },
    { key: "orders", label: "Production Orders" },
    { key: "job_cards", label: "Job Cards" },
    { key: "qc", label: "Quality Control (QC)" },
  ],
  onsite_jobs: [
    { key: "requests", label: "Job Requests" },
    { key: "technicians", label: "Technician Assignment" },
    { key: "site_logs", label: "Site Logs & Completion" },
  ],
  accounting_billing: [
    { key: "invoices", label: "Tax Invoices & GST" },
    { key: "ledgers", label: "Party Ledgers" },
    { key: "outstanding", label: "Receivables / Outstanding" },
  ],
  hrm_self: [
    { key: "attendance", label: "Attendance & Check-in" },
    { key: "leave", label: "Leave & Balances" },
    { key: "payslips", label: "My Payslips" },
    { key: "expenses", label: "My Expenses" },
  ],
  hrm_team_approvals: [
    { key: "leave_approvals", label: "Team Leave Approvals" },
    { key: "attendance_reg", label: "Regularization & OT" },
    { key: "expense_stage1", label: "Stage 1 Expense Approvals" },
  ],
  hrm_performance: [
    { key: "goals", label: "Goals & KPIs" },
    { key: "reviews", label: "Appraisal Reviews" },
  ],
  hrm_admin_payroll: [
    { key: "employee_master", label: "All Employees & Salary" },
    { key: "payroll", label: "Monthly Payroll Run" },
    { key: "compliance", label: "PF / ESI / PT / TDS" },
    { key: "exit", label: "Exit & F&F Settlement" },
  ],
  hrm_team_reports: [
    { key: "headcount", label: "Team Headcount" },
    { key: "attendance_summary", label: "Team Attendance Reports" },
  ],
  settings_admin: [
    { key: "company", label: "Company & GST" },
    { key: "users", label: "Users & Org Chart" },
    { key: "permissions", label: "Permission Matrix" },
    { key: "audit", label: "Audit Log" },
  ],
};

interface DraftSectionModuleState {
  moduleKey: string;
  moduleLabel: string;
  accessLevel: string;
  scope: string;
  constraintsJson: Record<string, unknown> | null;
  visibleParts: Record<string, boolean>;
}

export function SectionFunctionalityModal({
  branch,
  workspace,
  onClose,
  onDone,
}: {
  branch: OrgBranchDTO | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: () => void;
}) {
  const [roleCode, setRoleCode] = useState("SALES_HEAD");
  const [rows, setRows] = useState<DraftSectionModuleState[]>([]);
  const [expandedModule, setExpandedModule] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const loadRoleRows = (targetRole: string) => {
    const entries = workspace.matrixByRole[targetRole] ?? workspace.matrixByRole["EMPLOYEE"] ?? [];
    setRows(
      entries.map((entry) => {
        const subParts = MODULE_SUB_PARTS[entry.moduleKey] ?? [];
        const savedParts = (entry.constraintsJson?.visibleParts ?? {}) as Record<string, boolean>;
        const visibleParts: Record<string, boolean> = {};
        for (const sp of subParts) {
          visibleParts[sp.key] = sp.key in savedParts ? Boolean(savedParts[sp.key]) : true;
        }
        return {
          moduleKey: entry.moduleKey,
          moduleLabel: entry.moduleLabel,
          accessLevel: entry.accessLevel,
          scope: entry.scope,
          constraintsJson: entry.constraintsJson ?? null,
          visibleParts,
        };
      })
    );
  };

  useEffect(() => {
    if (branch) {
      setRoleCode(branch.headRoleCode);
      setExpandedModule(null);
      setReason(`Updated functionality & visibility for ${branch.name}`);
      loadRoleRows(branch.headRoleCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch, workspace]);

  if (!branch) return null;

  const availableRoles = workspace.roles?.length
    ? workspace.roles
    : [
        { code: "ADMIN", name: "Admin" },
        { code: "SALES_HEAD", name: "Sales Head" },
        { code: "PRODUCTION_HEAD", name: "Production Head" },
        { code: "STORE_HEAD", name: "Store Head" },
        { code: "EMPLOYEE", name: "Employee" },
      ];

  async function saveFunctionality() {
    if (!branch) return;
    if (reason.trim().length < 3) {
      toast.error("Please enter a short reason (min 3 chars).");
      return;
    }
    setSaving(true);
    try {
      const updates = rows.map((r) => ({
        roleCode,
        moduleKey: r.moduleKey,
        accessLevel: r.accessLevel,
        scope: r.scope,
        constraintsJson: {
          ...(r.constraintsJson ?? {}),
          visibleParts: r.visibleParts,
        },
      }));
      const res = await fetch("/api/settings/permissions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_MATRIX",
          reason: reason.trim(),
          updates,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not save section functionality");
        return;
      }
      toast.success(`Saved functionality for ${roleCode}`);
      onDone();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={Boolean(branch)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-amber-600" />
            {branch.name} — Functionality &amp; Section Visibility
          </DialogTitle>
          <DialogDescription>
            Choose which portal sections are visible to this role, and which specific parts inside each section are accessible.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="space-y-1 flex-1">
              <Label>Configure Permissions For Role</Label>
              <Select
                value={roleCode}
                onChange={(e) => {
                  const next = e.target.value;
                  setRoleCode(next);
                  loadRoleRows(next);
                }}
              >
                {availableRoles.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name} ({r.code})
                  </option>
                ))}
              </Select>
            </div>
            <div className="text-[11px] text-slate-500 sm:text-right">
              <p>Section Head Default: <strong>{branch.headRoleCode}</strong></p>
              <p>Switch to <strong>EMPLOYEE</strong> to configure Executive access.</p>
            </div>
          </div>

          <div className="max-h-[46vh] overflow-y-auto space-y-2 pr-1">
            {rows.map((row) => {
              const isVisible = row.accessLevel !== "NONE";
              const subParts = MODULE_SUB_PARTS[row.moduleKey] ?? [];
              const isExpanded = expandedModule === row.moduleKey;
              const isLockedAdmin = roleCode === "ADMIN" && row.moduleKey === "settings_admin";
              const enabledPartCount = Object.values(row.visibleParts).filter(Boolean).length;

              return (
                <div
                  key={row.moduleKey}
                  className={`rounded-xl border p-2.5 transition-colors ${
                    isVisible
                      ? "border-slate-200 bg-white"
                      : "border-slate-200/70 bg-slate-50/70 opacity-80"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isVisible}
                        disabled={isLockedAdmin}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setRows((prev) =>
                            prev.map((x) =>
                              x.moduleKey === row.moduleKey
                                ? { ...x, accessLevel: checked ? "VIEW" : "NONE" }
                                : x
                            )
                          );
                        }}
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{row.moduleLabel}</p>
                        {isVisible && subParts.length > 0 && (
                          <p className="text-[10px] text-slate-500">
                            {enabledPartCount}/{subParts.length} part(s) visible
                          </p>
                        )}
                      </div>
                    </label>

                    <div className="flex items-center gap-1.5">
                      {isVisible && (
                        <>
                          <Select
                            className="h-7 w-24 text-[11px]"
                            disabled={isLockedAdmin}
                            value={row.accessLevel}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x) =>
                                  x.moduleKey === row.moduleKey
                                    ? { ...x, accessLevel: e.target.value }
                                    : x
                                )
                              )
                            }
                          >
                            <option value="FULL">Full</option>
                            <option value="EDIT">Edit</option>
                            <option value="VIEW">View</option>
                            <option value="OWN">Own</option>
                            <option value="ASSIGNED">Assigned</option>
                          </Select>
                          <Select
                            className="h-7 w-24 text-[11px]"
                            value={row.scope}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x) =>
                                  x.moduleKey === row.moduleKey
                                    ? { ...x, scope: e.target.value }
                                    : x
                                )
                              )
                            }
                          >
                            <option value="ALL">All</option>
                            <option value="TEAM">Team</option>
                            <option value="ASSIGNED">Assigned</option>
                            <option value="OWN">Own</option>
                          </Select>
                          {subParts.length > 0 && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px]"
                              onClick={() =>
                                setExpandedModule(isExpanded ? null : row.moduleKey)
                              }
                            >
                              {isExpanded ? "Hide Parts" : "Parts"}
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {isVisible && isExpanded && subParts.length > 0 && (
                    <div className="mt-2.5 border-t border-slate-100 pt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-6">
                      {subParts.map((sp) => (
                        <label
                          key={sp.key}
                          className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(row.visibleParts[sp.key])}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x) =>
                                  x.moduleKey === row.moduleKey
                                    ? {
                                        ...x,
                                        visibleParts: {
                                          ...x.visibleParts,
                                          [sp.key]: e.target.checked,
                                        },
                                      }
                                    : x
                                )
                              )
                            }
                          />
                          <span>{sp.label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <Label>Reason for Change *</Label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Audit reason for section / part visibility change"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" disabled={saving} onClick={() => void saveFunctionality()}>
            {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Save Functionality
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 11. SECTION AUDIT HISTORY MODAL
// ==========================================

export function SectionAuditModal({
  branch,
  workspace,
  onClose,
  onOpenFullAudit,
}: {
  branch: OrgBranchDTO | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onOpenFullAudit?: () => void;
}) {
  if (!branch) return null;

  const sectionIds = new Set(workspace.branches.filter(b => b.headRoleCode === branch.headRoleCode).map(b => b.id));
  const entityIds = new Set(sectionIds);
  if (branch.headEmployeeId) entityIds.add(branch.headEmployeeId);
  if (branch.deputyEmployeeId) entityIds.add(branch.deputyEmployeeId);
  if (branch.actingHeadEmployeeId) entityIds.add(branch.actingHeadEmployeeId);
  for (const p of workspace.people) {
    if (p.orgBranchId && sectionIds.has(p.orgBranchId)) {
      if (p.userId) entityIds.add(p.userId);
      if (p.employeeId) entityIds.add(p.employeeId);
    }
  }

  const seenIds = new Set<string>();
  const logs: Array<{
    id: string;
    action: string;
    entityType: string;
    before: unknown;
    after: unknown;
    actorName: string;
    createdAt: string;
  }> = [];

  for (const eid of entityIds) {
    for (const log of workspace.auditByEntity[eid] ?? []) {
      if (!seenIds.has(log.id)) {
        seenIds.add(log.id);
        logs.push(log);
      }
    }
  }

  // Also capture org-chart logs whose `after` references this branchId
  for (const entries of Object.values(workspace.auditByEntity)) {
    for (const log of entries) {
      if (seenIds.has(log.id)) continue;
      const afterObj =
        log.after && typeof log.after === "object"
          ? (log.after as Record<string, unknown>)
          : null;
      const movedHere = Array.isArray(afterObj?.diffs) && afterObj.diffs.some(diff =>
        sectionIds.has(diff.fromBranchId) || sectionIds.has(diff.toBranchId));
      if (afterObj && (movedHere || sectionIds.has(String(afterObj.branchId)) || sectionIds.has(String(afterObj.sourceBranchId)))) {
        seenIds.add(log.id);
        logs.push(log);
      }
    }
  }

  logs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return (
    <Dialog open={Boolean(branch)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-5 w-5 text-slate-700" />
            {branch.name} — Section Audit History
          </DialogTitle>
          <DialogDescription>
            Recent role, reporting-line, Head assignment, acting delegation, and invite changes inside{" "}
            <strong>{branch.name}</strong>.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[55vh] overflow-y-auto space-y-2 text-xs pr-1">
          {logs.length === 0 ? (
            <p className="py-8 text-center text-slate-500">
              No audit events recorded for {branch.name} yet.
            </p>
          ) : (
            logs.slice(0, 30).map((log) => (
              <div
                key={log.id}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px]">
                      {log.action}
                    </Badge>
                    <span className="text-[11px] text-slate-500">{log.entityType}</span>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {formatDateTimeIN(log.createdAt)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-700">
                  By <strong>{log.actorName}</strong>
                </p>
                {log.after != null && (
                  <p className="font-mono text-[10px] text-slate-500 break-all">
                    {JSON.stringify(log.after).slice(0, 180)}
                  </p>
                )}
              </div>
            ))
          )}
        </div>

        <DialogFooter>
          {onOpenFullAudit && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onClose();
                onOpenFullAudit();
              }}
            >
              Open Full Audit Log
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// 12. ADD TEAM IN SAME ROLE MODAL
// ==========================================

export function AddTeamSameRoleModal({
  sourceBranch,
  workspace,
  onClose,
  onDone,
}: {
  sourceBranch: OrgBranchDTO | null;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDone: () => void;
}) {
  const [headEmployeeId, setHeadEmployeeId] = useState("");
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (sourceBranch) {
      setHeadEmployeeId("");
      setMemberIds(new Set());
    }
  }, [sourceBranch]);

  if (!sourceBranch) return null;

  const leaders = new Set(workspace.branches.flatMap(b => [b.headEmployeeId, b.deputyEmployeeId]));
  const activeEmps = workspace.people.filter(
    (p) => p.employeeId && p.employeeStatus !== "EXITED" && p.roleCode !== "ADMIN" && !leaders.has(p.employeeId)
  );
  const roleLabel =
    workspace.roles?.find((r) => r.code === sourceBranch.headRoleCode)?.name ??
    sourceBranch.headRoleCode;
  const existingTeamsCount = workspace.branches.filter(
    (b) => b.headRoleCode === sourceBranch.headRoleCode && b.isActive && !b.isHidden
  ).length;
  const nextTeamLabel = `Team ${existingTeamsCount + 1}`;

  async function handleCreateTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!sourceBranch) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ADD_TEAM",
          sourceBranchId: sourceBranch.id,
          teamName: nextTeamLabel,
          headEmployeeId: headEmployeeId || null,
          memberEmployeeIds: Array.from(memberIds),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not create team");
        return;
      }
      toast.success(`${nextTeamLabel} added under ${sourceBranch.name}`);
      onDone();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={Boolean(sourceBranch)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-amber-600" />
            Add {nextTeamLabel} — {sourceBranch.name}
          </DialogTitle>
          <DialogDescription>
            Adds <strong>{nextTeamLabel}</strong> inside <strong>{sourceBranch.name}</strong> sharing the{" "}
            <strong>{roleLabel}</strong> role and permissions.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleCreateTeam} className="space-y-3 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between">
            <span className="text-slate-600">
              Section Role ({sourceBranch.name}):
            </span>
            <Badge variant="outline">
              {roleLabel} &bull; {nextTeamLabel}
            </Badge>
          </div>

          <div className="space-y-1">
            <Label>Team Head / Lead (Optional)</Label>
            <Select value={headEmployeeId} onChange={(e) => setHeadEmployeeId(e.target.value)}>
              <option value="">Leave vacant for now</option>
              {activeEmps.map((p) => (
                <option key={p.employeeId!} value={p.employeeId!}>
                  {p.name} ({p.empCode}) &bull; {p.roleName}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Add Executives / Members (Optional)</Label>
            <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 p-2 space-y-1">
              {activeEmps
                .filter((p) => p.employeeId !== headEmployeeId)
                .map((p) => {
                  const eid = p.employeeId!;
                  const checked = memberIds.has(eid);
                  return (
                    <label
                      key={eid}
                      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 cursor-pointer ${
                        checked ? "bg-amber-50" : "hover:bg-slate-50"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setMemberIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(eid)) next.delete(eid);
                              else next.add(eid);
                              return next;
                            });
                          }}
                        />
                        <span className="truncate font-medium text-slate-900">
                          {p.name} ({p.empCode})
                        </span>
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">{p.roleName}</span>
                    </label>
                  );
                })}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Add {nextTeamLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Unused icon guard
void KeyRound;
