"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  MonitorOff,
  MoreVertical,
  Move,
  Plus,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { formatDateIN } from "@/lib/utils";
import { SYSTEM_ROLE_CODES } from "@/lib/rbac-matrix";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AccessReviewModal,
  ActingHeadModal,
  AddExecOrAdminModal,
  AddTeamSameRoleModal,
  AllocatePersonModal,
  BulkInviteModal,
  DeactivateHeadSuccessorModal,
  HeadAssignReplaceModal,
  ManageBranchesModal,
  NodeSidePanel,
  SectionAuditModal,
  SectionFunctionalityModal,
} from "./org-chart-dialogs";
import {
  DraftMoveChange,
  OrgBranchDTO,
  OrgPersonDTO,
  OrgWorkspaceDTO,
} from "./org-chart-types";

const minimumRoleWidth = 234;

// Size a page from the chart container, including the sidebar and browser zoom.
function useRolePage() {
  const [width, setWidth] = useState(0);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    if (!container) return;
    const measure = () => setWidth(container.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);
  // Phones use stacked cards. Larger screens have a single row of peers.
  const pageSize = width < 700 ? 5 : Math.max(1, Math.floor((width - 42) / minimumRoleWidth));
  return { setContainer, pageSize, query, setQuery, offset, setOffset };
}

// Anchor menus to the viewport so the horizontal role scroller never clips them.
function ChartMenu({ children, className }: { children: React.ReactNode; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    const trigger = menu.parentElement!.querySelector("button")!;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      const below = rect.bottom + 5;
      const top = below + menu.offsetHeight <= height - 8 ? below : rect.top - menu.offsetHeight - 5;
      menu.style.left = Math.max(8, Math.min(rect.right - menu.offsetWidth, width - menu.offsetWidth - 8)) + "px";
      menu.style.top = Math.max(8, Math.min(top, height - menu.offsetHeight - 8)) + "px";
    };
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, []);
  return <div ref={ref} className={"fixed max-h-[calc(100dvh-16px)] overflow-y-auto " + className}>{children}</div>;
}

function DeleteRoleDialog({ workspace, initialCode, onClose, onDeleted }: {
  initialCode: string;
  workspace: OrgWorkspaceDTO;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [code, setCode] = useState(initialCode);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const roles = workspace.roles ?? [];
  const role = roles.find(r => r.code === code);
  const filteredRoles = roles.filter(r => (r.name + " " + r.code).toLowerCase().includes(filter.trim().toLowerCase()));
  const teams = workspace.branches.filter(b => b.headRoleCode === code);
  const inUse = Boolean(role) && (teams.some(b => b.headEmployeeId || b.deputyEmployeeId || b.actingHeadEmployeeId)
    || workspace.people.some(p => p.roleCode === code || teams.some(b => b.id === p.orgBranchId)));

  async function remove() {
    if (!role || busy || inUse) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "DELETE_ROLE", roleCode: code, branchIds: teams.map(b => b.id) }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        setError(result.error || "Could not delete the role.");
        return;
      }
      toast.success(role.name + " deleted");
      onDeleted();
    } catch {
      setError("Could not confirm deletion. Refresh the chart and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete Role</DialogTitle>
          <DialogDescription>Select any role to review its linked teams and assignments before deletion.</DialogDescription>
        </DialogHeader>
        {roles.length ? (
          <div className="space-y-2">
            {roles.length > 10 && <input type="search" aria-label="Filter role list"
              placeholder="Find a role by name or code" value={filter} disabled={busy}
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
              onChange={e => { setFilter(e.target.value); setCode(""); setError(""); }} />}
            <label htmlFor="delete-role" className="text-sm font-medium">Role</label>
            <Select id="delete-role" value={code} disabled={busy}
              onChange={e => { setCode(e.target.value); setError(""); }}>
              <option value="">Select a role</option>
              {filteredRoles.map(r => <option key={r.code} value={r.code}>{r.name} ({r.code}){SYSTEM_ROLE_CODES.some(key => key === r.code) ? " - Built-in" : ""}</option>)}
            </Select>
          </div>
        ) : <p className="text-sm">There are no roles to delete.</p>}
        {role && <div className="space-y-2 rounded-lg bg-red-50 p-3 text-sm text-red-900">
          {code === "ADMIN" ? <p>Your active admin role is required to manage the portal.</p>
            : inUse ? <p>Reassign all users, employees and heads from this role and its teams first.</p>
            : <p>Delete <strong>{role.name}</strong> and its permissions? This cannot be undone.</p>}
          {teams.length > 0 && <>
            <p>{inUse ? "Linked sections and teams" : "These empty sections and teams will also be deleted"}</p>
            <ul className="list-disc pl-5">{teams.map(b => <li key={b.id}>{b.name}</li>)}</ul>
          </>}
        </div>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={busy || !role || inUse || code === "ADMIN"} onClick={remove}>
            {busy ? "Deleting…" : "Delete Role"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function getInitials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
}

function statusDotClass(status: OrgPersonDTO["portalStatus"]) {
  switch (status) {
    case "ACTIVE":
      return "bg-emerald-500";
    case "INVITED":
      return "bg-amber-500";
    case "NO_LOGIN":
      return "bg-slate-400";
    default:
      return "bg-rose-500";
  }
}

export function OrgChartWorkspace({
  currentUserId,
}: {
  currentUserId: string;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const { setContainer, pageSize, query, setQuery, offset, setOffset } = useRolePage();
  const [workspace, setWorkspace] = useState<OrgWorkspaceDTO | null>(null);

  // Branch collapse
  const [collapsedBranches, setCollapsedBranches] = useState<Record<string, boolean>>({});

  // Draft Mode
  const [draftMode, setDraftMode] = useState(false);
  const [draftChanges, setDraftChanges] = useState<DraftMoveChange[]>([]);
  const [draftReason, setDraftReason] = useState("Reorganized branch teams");
  const [applyingDraft, setApplyingDraft] = useState(false);

  // Bulk Selection
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkBranchId, setBulkBranchId] = useState("");

  // Drag & drop state
  const [draggedNodeKey, setDraggedNodeKey] = useState<string | null>(null);
  const gesture = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const [dropZone, setDropZone] = useState<string | null>(null);
  const suppressClick = useRef(false);
  const [dropConfirm, setDropConfirm] = useState<{
    person: OrgPersonDTO;
    targetBranch: OrgBranchDTO | null;
    targetHead: OrgPersonDTO | null;
    isReparenting: boolean;
  } | null>(null);

  // Active modals & Side Panel
  const [selectedNode, setSelectedNode] = useState<OrgPersonDTO | null>(null);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [allocateTarget, setAllocateTarget] = useState<{
    person: OrgPersonDTO;
    createLogin?: boolean;
    defaultBranchId?: string | null;
    defaultHeadEmployeeId?: string | null;
  } | null>(null);
  const [headModalBranch, setHeadModalBranch] = useState<OrgBranchDTO | null>(null);
  const [headModalAsDeputy, setHeadModalAsDeputy] = useState(false);
  const [addPersonModal, setAddPersonModal] = useState<{
    mode: "EXECUTIVE" | "ADMIN";
    branch?: OrgBranchDTO | null;
  } | null>(null);
  const [deactivateHeadTarget, setDeactivateHeadTarget] = useState<OrgPersonDTO | null>(null);
  const [adminDropdownOpen, setAdminDropdownOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [branchOptionsOpenId, setBranchOptionsOpenId] = useState<string | null>(null);
  const [hoveredHeadBranchId, setHoveredHeadBranchId] = useState<string | null>(null);
  const [functionalityBranch, setFunctionalityBranch] = useState<OrgBranchDTO | null>(null);
  const [auditBranch, setAuditBranch] = useState<OrgBranchDTO | null>(null);
  const [addTeamBranch, setAddTeamBranch] = useState<OrgBranchDTO | null>(null);
  const [manageBranchesOpen, setManageBranchesOpen] = useState(false);
  const [deleteRoleCode, setDeleteRoleCode] = useState<string | null>(null);
  const [actingHeadOpen, setActingHeadOpen] = useState(false);
  const [actingDefaultBranchId, setActingDefaultBranchId] = useState<string | null>(null);
  const [bulkInviteOpen, setBulkInviteOpen] = useState(false);
  const [inviteSelection, setInviteSelection] = useState<Set<string> | null>(null);
  const [accessReviewOpen, setAccessReviewOpen] = useState(false);
  const [topPanel, setTopPanel] = useState<"ALERTS" | "REVIEW" | "UNALLOCATED" | null>(null);
  const [credentialPopup, setCredentialPopup] = useState<{
    email: string;
    tempPassword?: string | null;
    inviteUrl?: string | null;
  } | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/org-chart", { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || "Could not load organisation chart");
        return;
      }
      const data = (await res.json()) as OrgWorkspaceDTO;
      setWorkspace(data);
    } catch {
      toast.error("Could not reach the organisation chart. Please retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const effectivePeople = useMemo(() => {
    if (!workspace) return [];
    if (!draftMode || draftChanges.length === 0) return workspace.people;

    const draftByKey = new Map(draftChanges.map((d) => [d.nodeKey, d]));
    const branchById = new Map(workspace.branches.map((b) => [b.id, b]));
    const personByEmpId = new Map(
      workspace.people.filter((p) => p.employeeId).map((p) => [p.employeeId!, p])
    );

    return workspace.people.map((p) => {
      const ch = draftByKey.get(p.nodeKey);
      if (!ch) return p;
      const br = ch.branchId ? branchById.get(ch.branchId) : null;
      const head = ch.reportingManagerId ? personByEmpId.get(ch.reportingManagerId) : null;
      let nextBucket: OrgPersonDTO["allocationBucket"] = p.allocationBucket;
      if (br) {
        if (br.headEmployeeId && br.headEmployeeId === p.employeeId) nextBucket = "BRANCH_HEAD";
        else if (br.headEmployeeId && ch.reportingManagerId) nextBucket = "BRANCH_TEAM";
        else if (br.headEmployeeId) nextBucket = "BRANCH_UNALLOCATED";
        else nextBucket = "GLOBAL_UNALLOCATED";
      } else {
        nextBucket = p.roleCode === "ADMIN" ? "ADMIN_ROOT" : "GLOBAL_UNALLOCATED";
      }
      return {
        ...p,
        orgBranchId: ch.branchId,
        reportingManagerId: ch.reportingManagerId,
        reportingManagerName: head?.name ?? null,
        roleCode: ch.roleCode ?? p.roleCode,
        allocationBucket: nextBucket,
      };
    });
  }, [workspace, draftMode, draftChanges]);

  async function runUserAction(person: OrgPersonDTO, action: string) {
    setOpenMenuKey(null);
    if (action === "VIEW_PROFILE" && person.employeeId) {
      router.push(`/hrm/employees/${person.employeeId}`);
      return;
    }
    if (action === "ALLOCATE" || action === "MOVE_BRANCH" || action === "CHANGE_HEAD" || action === "EDIT") {
      setAllocateTarget({ person });
      return;
    }
    if (action === "REMOVE_HEAD") {
      const ledBranch = workspace?.branches.find((b) => b.headEmployeeId === person.employeeId);
      if (!ledBranch) return;
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REMOVE_HEAD",
          branchId: ledBranch.id,
          reason: `Removed ${person.name} from Head role (${ledBranch.name})`,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not remove Head role");
        return;
      }
      toast.success(`${person.name} removed from Head role and moved to Unallocated`);
      await loadWorkspace();
      return;
    }
    if (!person.userId) {
      setAllocateTarget({ person });
      return;
    }

    if (action === "DEACTIVATE") {
      // Check if person leads a branch or team -> open successor chooser!
      const isHead = workspace?.branches.some((b) => b.headEmployeeId === person.employeeId);
      const hasReports = effectivePeople.some((p) => p.reportingManagerId === person.employeeId);
      if (isHead || hasReports) {
        setDeactivateHeadTarget(person);
        return;
      }
      const res = await fetch("/api/settings/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: person.userId, action: "UPDATE", isActive: false }),
      });
      const d = await res.json();
      if (!res.ok) {
        if (String(d.error || "").includes("SUCCESSOR_REQUIRED")) {
          setDeactivateHeadTarget(person);
          return;
        }
        toast.error(d.error || "Could not deactivate user");
        return;
      }
      toast.success(`${person.name} deactivated`);
      await loadWorkspace();
      return;
    }

    if (action === "REACTIVATE") {
      const res = await fetch("/api/settings/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: person.userId, action: "UPDATE", isActive: true }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Could not reactivate");
        return;
      }
      toast.success(`${person.name} reactivated`);
      await loadWorkspace();
      return;
    }

    const res = await fetch("/api/settings/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: person.userId, action }),
    });
    const d = await res.json();
    if (!res.ok) {
      toast.error(d.error || "Action failed");
      return;
    }
    if (d.oneTimePassword || d.invitePath) {
      setCredentialPopup({
        email: person.email,
        tempPassword: d.oneTimePassword,
        inviteUrl: d.invitePath ? `${window.location.origin}${d.invitePath}` : null,
      });
    } else {
      toast.success(`Completed ${action.toLowerCase().replace(/_/g, " ")} for ${person.name}`);
    }
    await loadWorkspace();
  }

  // Pointer capture keeps the source card mounted even when crossing other teams.
  function dragHandlers(person: OrgPersonDTO) {
    function reset() {
      gesture.current = null;
      setDraggedNodeKey(null);
      setDropZone(null);
    }
    function destination(e: React.PointerEvent) {
      return document.elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-team-drop]")?.dataset.teamDrop;
    }
    return {
      onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
        suppressClick.current = false;
        if (e.button !== 0 || e.pointerType === "touch" || !e.isPrimary ||
            (e.target as HTMLElement).closest("input, button, a")) return;
        gesture.current = { x: e.clientX, y: e.clientY, active: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
        const start = gesture.current;
        if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        if (!start.active && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
        start.active = true;
        setDraggedNodeKey(person.nodeKey);
        setDropZone(destination(e) ?? null);
      },
      onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
        if (!gesture.current) return;
        const moved = gesture.current.active;
        reset();
        if (!moved) return;
        suppressClick.current = true;
        const id = destination(e);
        if (id === "unallocated") handleDropOntoTarget(person, null, null);
        const team = workspace?.branches.find(b => b.id === id);
        if (team) handleDropOntoTarget(person, team,
          effectivePeople.find(p => team.headEmployeeId && p.employeeId === team.headEmployeeId) ?? null);
      },
      onLostPointerCapture: reset,
      onPointerCancel: reset,
      onClick() {
        if (!suppressClick.current) setSelectedNode(person);
      },
    };
  }

  function handleDropOntoTarget(person: OrgPersonDTO, targetBranch: OrgBranchDTO | null, targetHead: OrgPersonDTO | null) {
    if (!workspace || (person.employeeId && person.employeeId === targetHead?.employeeId)) return;
    if (person.employeeId && workspace.branches.some(b => b.headEmployeeId === person.employeeId || b.deputyEmployeeId === person.employeeId)) {
      toast.error("Use Move Branch / Edit Role to move a head or deputy.");
      return;
    }
    const isReparenting =
      Boolean(person.reportingManagerId) &&
      Boolean(targetHead?.employeeId) &&
      person.reportingManagerId !== targetHead?.employeeId;

    if (draftMode) {
      const nextBranchId = targetBranch?.id ?? targetHead?.orgBranchId ?? null;
      const nextHeadId = targetHead?.employeeId ?? targetBranch?.headEmployeeId ?? null;
      const fromLabel = person.reportingManagerName || "Unallocated";
      const toLabel =
        targetHead?.name || (targetBranch ? `${targetBranch.name} (Unallocated)` : "Unallocated");

      setDraftChanges((prev) => [
        ...prev.filter((c) => c.nodeKey !== person.nodeKey),
        {
          nodeKey: person.nodeKey,
          personName: person.name,
          userId: person.userId,
          employeeId: person.employeeId,
          fromLabel,
          toLabel,
          branchId: nextBranchId,
          reportingManagerId: nextHeadId,
        },
      ]);
      toast.info(`Draft queued: ${person.name} -> ${toLabel}`);
      return;
    }

    if (isReparenting || !person.orgBranchId || person.orgBranchId !== targetBranch?.id) {
      setDropConfirm({ person, targetBranch, targetHead, isReparenting });
      return;
    }

    void executeImmediateMove(person, targetBranch, targetHead);
  }

  async function executeImmediateMove(
    person: OrgPersonDTO,
    targetBranch: OrgBranchDTO | null,
    targetHead: OrgPersonDTO | null
  ) {
    const branchId = targetBranch?.id ?? targetHead?.orgBranchId ?? null;
    const reportingHeadEmployeeId =
      targetHead?.employeeId ?? targetBranch?.headEmployeeId ?? null;

    const res = await fetch("/api/settings/org-chart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "ALLOCATE",
        userId: person.userId,
        employeeId: person.employeeId,
        branchId,
        reportingHeadEmployeeId,
        reason: "Moved via Org Chart drag & drop",
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      toast.error(d.error || "Move failed");
      return;
    }
    toast.success(`Moved ${person.name}`);
    setDropConfirm(null);
    await loadWorkspace();
  }

  async function commitDraftChanges() {
    if (draftChanges.length === 0) return;
    const reason = draftReason.trim();
    if (reason.length < 3) {
      toast.error("Enter an audit reason of at least three characters.");
      return;
    }
    setApplyingDraft(true);
    try {
      const res = await fetch("/api/settings/org-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "APPLY_DRAFT",
          reason,
          changes: draftChanges.map((c) => ({
            userId: c.userId,
            employeeId: c.employeeId,
            branchId: c.branchId,
            reportingManagerId: c.reportingManagerId,
            roleCode: c.roleCode,
          })),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error || "Failed to apply draft changes");
        return;
      }
      toast.success(`Saved ${d.appliedCount} move(s) in one audit entry`);
      setDraftChanges([]);
      setDraftMode(false);
      await loadWorkspace();
    } finally {
      setApplyingDraft(false);
    }
  }

  function exportPngSnapshot() {
    if (!workspace) return;
    const colW = 240;
    const gap = 24;
    const pad = 32;
    const canvasW = Math.max(960, visibleBranches.length * (colW + gap) + pad * 2);
    const maxRows = Math.max(
      3,
      ...visibleBranches.map(
        (b) => effectivePeople.filter((p) => p.orgBranchId === b.id).length
      )
    );
    const canvasH = 260 + maxRows * 62;

    const canvas = document.createElement("canvas");
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, canvasW, canvasH);

    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, canvasW, 64);
    ctx.fillStyle = "#d97706";
    ctx.fillRect(24, 16, 32, 32);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 18px sans-serif";
    ctx.fillText("Joyous Industries — Organisation Chart", 70, 36);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#cbd5e1";
    ctx.fillText(
      `Generated ${new Date().toLocaleDateString("en-IN")} | Users: ${workspace.summary.totalUsers} | Unallocated: ${workspace.summary.unallocated}`,
      70,
      54
    );

    const adminW = 240;
    const adminX = (canvasW - adminW) / 2;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(adminX, 86, adminW, 44);
    ctx.fillStyle = "#fbbf24";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText("ADMIN", adminX + 14, 108);
    ctx.fillStyle = "#ffffff";
    ctx.font = "12px sans-serif";
    const rootNames = effectivePeople
      .filter((p) => p.isAdminRoot)
      .map((p) => p.name)
      .join(", ");
    ctx.fillText(rootNames || "System Admin", adminX + 14, 124);

    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(canvasW / 2, 130);
    ctx.lineTo(canvasW / 2, 152);
    ctx.stroke();

    const startX = (canvasW - (visibleBranches.length * colW + (visibleBranches.length - 1) * gap)) / 2;
    visibleBranches.forEach((b, idx) => {
      const x = startX + idx * (colW + gap);
      const cx = x + colW / 2;
      ctx.strokeStyle = "#94a3b8";
      ctx.beginPath();
      ctx.moveTo(canvasW / 2, 152);
      ctx.lineTo(cx, 152);
      ctx.lineTo(cx, 172);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, 172, colW, 38);
      ctx.fillStyle = b.colorHex;
      ctx.fillRect(x, 172, colW, 5);
      ctx.strokeStyle = "#cbd5e1";
      ctx.strokeRect(x, 172, colW, 38);
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 13px sans-serif";
      ctx.fillText(b.name, x + 12, 196);

      const branchMembers = effectivePeople.filter((p) => p.orgBranchId === b.id);
      const head = effectivePeople.find((p) => b.headEmployeeId && p.employeeId === b.headEmployeeId);
      const team = branchMembers.filter((p) => !b.headEmployeeId || p.employeeId !== b.headEmployeeId);

      let y = 224;
      ctx.fillStyle = head ? "#fffbeb" : "#fef2f2";
      ctx.fillRect(x + 8, y, colW - 16, 46);
      ctx.strokeStyle = head ? b.colorHex : "#ef4444";
      ctx.strokeRect(x + 8, y, colW - 16, 46);
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 12px sans-serif";
      ctx.fillText(head ? head.name : "Vacant: Add Head", x + 16, y + 20);
      ctx.font = "11px sans-serif";
      ctx.fillStyle = "#475569";
      ctx.fillText(head ? `${head.roleName} (${team.length})` : b.headRoleCode, x + 16, y + 36);

      y += 58;
      team.forEach((m) => {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x + 12, y, colW - 24, 42);
        ctx.strokeStyle = "#e2e8f0";
        ctx.strokeRect(x + 12, y, colW - 24, 42);
        ctx.fillStyle = "#0f172a";
        ctx.font = "600 11px sans-serif";
        ctx.fillText(m.name.slice(0, 26), x + 20, y + 17);
        ctx.fillStyle = "#64748b";
        ctx.font = "10px sans-serif";
        ctx.fillText(`${m.designation.slice(0, 28)} (${m.portalStatus})`, x + 20, y + 32);
        y += 50;
      });
    });

    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = "joyous-org-chart.png";
    a.click();
    toast.success("Downloaded Org Chart PNG");
  }

  async function runBulkAction(bulkAction: "ALLOCATE" | "MOVE" | "DEACTIVATE") {
    if (!workspace) return;
    const selectedPeople = effectivePeople.filter((p) => selectedKeys.has(p.nodeKey));
    if (selectedPeople.length === 0) return;
    const moving = bulkAction === "ALLOCATE" || bulkAction === "MOVE";
    const targetBr = moving ? workspace.branches.find(b => b.id === bulkBranchId) : null;
    if (moving && !targetBr) return;
    if (moving && selectedPeople.some(p => p.employeeId && workspace.branches.some(b =>
      b.headEmployeeId === p.employeeId || b.deputyEmployeeId === p.employeeId))) {
      toast.error("Move heads and deputies individually using Edit Role.");
      return;
    }
    if (draftMode && targetBr) {
      const moves = selectedPeople.map(p => ({
        nodeKey: p.nodeKey, personName: p.name, userId: p.userId, employeeId: p.employeeId,
        fromLabel: p.reportingManagerName || "Unallocated",
        toLabel: targetBr.headEmployee?.fullName ?? targetBr.name,
        branchId: targetBr.id, reportingManagerId: targetBr.headEmployeeId,
      }));
      setDraftChanges(prev => [...prev.filter(c => !selectedKeys.has(c.nodeKey)), ...moves]);
      setSelectedKeys(new Set());
      setBulkMoveOpen(false);
      return;
    }
    if (bulkAction === "DEACTIVATE" && selectedPeople.some(p => !p.userId || p.userId === currentUserId)) {
      toast.error("Select other users with portal logins to deactivate.");
      return;
    }
    if (bulkAction === "DEACTIVATE" && !window.confirm("Deactivate " + selectedPeople.length + " selected logins?")) return;

    const res = await fetch("/api/settings/org-chart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "BULK_ACTION",
        bulkAction,
        userIds: selectedPeople.map((p) => p.userId).filter(Boolean),
        employeeIds: selectedPeople.filter((p) => !p.userId && p.employeeId).map((p) => p.employeeId),
        branchId: targetBr?.id || null,
        reportingHeadEmployeeId:
          bulkAction === "ALLOCATE" || bulkAction === "MOVE"
            ? targetBr?.headEmployeeId ?? null
            : null,
        reason: `Bulk ${bulkAction.toLowerCase()} (${selectedPeople.length} people)`,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      toast.error(d.error || "Bulk action failed");
      return;
    }
    toast.success(`Bulk ${bulkAction.toLowerCase()} completed`);
    setSelectedKeys(new Set());
    setBulkMoveOpen(false);
    await loadWorkspace();
  }

  function renderPersonCard(
    person: OrgPersonDTO,
    options?: { isHead?: boolean; teamCount?: number; accentColor?: string; headBranchName?: string }
  ) {
    const isSelected = selectedKeys.has(person.nodeKey);
    const hasDraft = draftChanges.some((c) => c.nodeKey === person.nodeKey);

    return (
      <div
        key={person.nodeKey}
        data-org-node={person.nodeKey}
        {...dragHandlers(person)}
        className={`relative rounded-xl border bg-white p-2.5 shadow-2xs transition-all cursor-grab active:cursor-grabbing select-none ${
          hasDraft
            ? "border-indigo-400 bg-indigo-50/40"
            : options?.isHead
            ? "border-slate-300 shadow-sm hover:border-amber-400"
            : "border-slate-200 hover:border-amber-300"
        }`}
        style={
          options?.isHead && options?.accentColor
            ? { borderLeftWidth: 4, borderLeftColor: options.accentColor }
            : undefined
        }
      >
        <div className="flex items-start justify-between gap-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <input
              type="checkbox"
              checked={isSelected}
              onClick={(e) => e.stopPropagation()}
              onChange={() => {
                setSelectedKeys((prev) => {
                  const next = new Set(prev);
                  if (next.has(person.nodeKey)) next.delete(person.nodeKey);
                  else next.add(person.nodeKey);
                  return next;
                });
              }}
              className="rounded border-slate-300"
            />
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white">
              {getInitials(person.name)}
              <span
                className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white ${statusDotClass(
                  person.portalStatus
                )}`}
                title={person.portalStatus}
              />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 [overflow-wrap:anywhere]">{person.name}</p>
              <p title={person.designation} className="truncate text-[10px] text-slate-500">{person.designation}</p>
            </div>
          </div>

          <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() =>
                setOpenMenuKey((k) => (k === person.nodeKey ? null : person.nodeKey))
              }
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label={`Actions for ${person.name}`}
            >
              <MoreVertical className="h-3.5 w-3.5" />
            </button>

            {openMenuKey === person.nodeKey && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setOpenMenuKey(null)} />
                <ChartMenu className="w-48 rounded-lg border border-slate-200 bg-white py-1 shadow-lg z-40 text-[11px]">
                  {person.employeeId && (
                    <button
                      type="button"
                      onClick={() => void runUserAction(person, "VIEW_PROFILE")}
                      className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                    >
                      View Profile
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void runUserAction(person, "CHANGE_HEAD")}
                    className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                  >
                    Change Reporting Head
                  </button>
                  <button
                    type="button"
                    onClick={() => void runUserAction(person, "EDIT")}
                    className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                  >
                    Move Branch / Edit Role
                  </button>
                  {options?.isHead && (
                    <button
                      type="button"
                      onClick={() => void runUserAction(person, "REMOVE_HEAD")}
                      className="block w-full px-3 py-1.5 text-left text-amber-700 hover:bg-amber-50"
                    >
                      Remove from Head Role
                    </button>
                  )}
                  {person.userId ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void runUserAction(person, "RESET_PASSWORD")}
                        className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                      >
                        Reset Password
                      </button>
                      <button
                        type="button"
                        onClick={() => void runUserAction(person, "SEND_INVITE")}
                        className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                      >
                        Generate Invite Link
                      </button>
                      <button
                        type="button"
                        onClick={() => void runUserAction(person, "FORCE_LOGOUT")}
                        className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                      >
                        Force Logout All Devices
                      </button>
                      {person.userId !== currentUserId && (
                        <button
                          type="button"
                          onClick={() =>
                            void runUserAction(
                              person,
                              person.isActiveUser ? "DEACTIVATE" : "REACTIVATE"
                            )
                          }
                          className={`block w-full px-3 py-1.5 text-left font-medium hover:bg-slate-50 ${
                            person.isActiveUser ? "text-rose-600" : "text-emerald-700"
                          }`}
                        >
                          {person.isActiveUser ? "Deactivate User" : "Reactivate User"}
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setOpenMenuKey(null); setAllocateTarget({ person, createLogin: true }); }}
                      className="block w-full px-3 py-1.5 text-left font-medium text-amber-700 hover:bg-amber-50"
                    >
                      Create Portal Login
                    </button>
                  )}
                </ChartMenu>
              </>
            )}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1">
          <Badge variant="outline" className="text-[10px]">
            {person.roleName}
          </Badge>
          {options?.isHead && person.roleCode === "ADMIN" && (
            <Badge variant="secondary" className="text-[10px]">
              {options.headBranchName ? `${options.headBranchName} Head` : "Head"}
            </Badge>
          )}
          {person.isDeputyHead && (
            <Badge variant="warning" className="text-[10px]">
              Deputy
            </Badge>
          )}
          {person.portalStatus === "NO_LOGIN" && (
            <Badge variant="warning" className="text-[10px]">
              No login
            </Badge>
          )}
          {options?.isHead && typeof options.teamCount === "number" && (
            <Badge variant="secondary" className="text-[10px]">
              People: {options.teamCount}
            </Badge>
          )}
        </div>
      </div>
    );
  }

  if (!workspace && !loading) return <Button variant="outline" onClick={() => void loadWorkspace()}>Retry loading organisation chart</Button>;
  if (loading || !workspace) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-600" />
        Loading organisation chart...
      </div>
    );
  }

  const visibleBranches = workspace.branches.filter((b) => b.isActive && !b.isHidden);
  const allGroups: Array<{
    roleCode: string;
    primaryBranch: OrgBranchDTO;
    teams: OrgBranchDTO[];
  }> = [];
  const groupByRole = new Map<string, (typeof allGroups)[number]>();
  for (const b of visibleBranches) {
    let grp = groupByRole.get(b.headRoleCode);
    if (!grp) {
      grp = { roleCode: b.headRoleCode, primaryBranch: b, teams: [] };
      groupByRole.set(b.headRoleCode, grp);
      allGroups.push(grp);
    }
    grp.teams.push(b);
  }
  const needle = query.trim().toLowerCase();
  const names = new Map(workspace.roles?.map(r => [r.code, r.name]));
  const matches = needle ? allGroups.filter(group => [
    group.roleCode, names.get(group.roleCode),
    ...group.teams.flatMap(t => [t.name, t.department?.name, t.headEmployee?.fullName]),
  ].some(value => value?.toLowerCase().includes(needle))) : allGroups;
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const page = Math.min(Math.floor(offset / pageSize), pages - 1);
  const start = page * pageSize;
  const roleGroups = matches.slice(start, start + pageSize);
  function changePage(next: number) {
    setOffset(next * pageSize);
    setHoveredHeadBranchId(null);
    setBranchOptionsOpenId(null);
    setOpenMenuKey(null);
  }
  const adminRoots = effectivePeople.filter(
    (p) => (p.isAdminRoot || p.roleCode === "ADMIN") && p.isActiveUser
  );
  const globalUnallocated = effectivePeople.filter(
    (p) =>
      (p.allocationBucket === "GLOBAL_UNALLOCATED" ||
        p.allocationBucket === "BRANCH_UNALLOCATED") &&
      p.employeeStatus !== "EXITED"
  );

  const alertCount =
    (workspace.alerts.vacantBranches.length > 0 ? 1 : 0) +
    (workspace.alerts.onlyOneAdmin || workspace.alerts.tooManyAdmins ? 1 : 0) +
    (workspace.alerts.exitedActiveLogins.length > 0 ? 1 : 0) +
    (workspace.alerts.oversizedTeams.length > 0 ? 1 : 0);

  return (
    <div ref={setContainer} className="space-y-4">
      {/* Compact 1-Line Top Bar (Click any option to expand) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-2xs text-xs">
          <button
            type="button"
            onClick={() => setTopPanel((cur) => (cur === "ALERTS" ? null : "ALERTS"))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
              topPanel === "ALERTS"
                ? "border-amber-400 bg-amber-50 text-amber-950"
                : alertCount > 0
                ? "border-amber-200 bg-amber-50/60 text-amber-900 hover:bg-amber-50"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            <ShieldAlert className={`h-3.5 w-3.5 ${alertCount > 0 ? "text-amber-600" : "text-slate-400"}`} />
            <span>Alerts ({alertCount})</span>
            <ChevronDown
              className={`h-3.5 w-3.5 opacity-70 transition-transform ${
                topPanel === "ALERTS" ? "rotate-180" : ""
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => setTopPanel((cur) => (cur === "REVIEW" ? null : "REVIEW"))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
              topPanel === "REVIEW"
                ? "border-slate-400 bg-slate-100 text-slate-900"
                : workspace.accessReviewStatus.isDue
                ? "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
                : "border-emerald-200 bg-emerald-50/60 text-emerald-900 hover:bg-emerald-50"
            }`}
          >
            <UserCheck
              className={`h-3.5 w-3.5 ${
                workspace.accessReviewStatus.isDue ? "text-slate-600" : "text-emerald-600"
              }`}
            />
            <span>90-Day Access Review</span>
            <Badge
              variant={workspace.accessReviewStatus.isDue ? "warning" : "secondary"}
              className="text-[10px] px-1.5 py-0"
            >
              {workspace.accessReviewStatus.isDue ? "Due" : "OK"}
            </Badge>
            <ChevronDown
              className={`h-3.5 w-3.5 opacity-70 transition-transform ${
                topPanel === "REVIEW" ? "rotate-180" : ""
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => setTopPanel((cur) => (cur === "UNALLOCATED" ? null : "UNALLOCATED"))}
            data-team-drop="unallocated"
            style={dropZone === "unallocated" ? { outline: "2px solid #6366f1" } : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
              topPanel === "UNALLOCATED"
                ? "border-amber-400 bg-amber-50 text-amber-950"
                : globalUnallocated.length > 0
                ? "border-amber-300 bg-amber-50/70 text-amber-950 hover:bg-amber-50"
                : "border-emerald-200 bg-emerald-50/60 text-emerald-900 hover:bg-emerald-50"
            }`}
          >
            <Layers
              className={`h-3.5 w-3.5 ${
                globalUnallocated.length > 0 ? "text-amber-600" : "text-emerald-600"
              }`}
            />
            <span>Unallocated ({globalUnallocated.length})</span>
            <ChevronDown
              className={`h-3.5 w-3.5 opacity-70 transition-transform ${
                topPanel === "UNALLOCATED" ? "rotate-180" : ""
              }`}
            />
          </button>
        </div>

        {/* Expanded Option 1: Alerts */}
        {topPanel === "ALERTS" && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
            {alertCount === 0 ? (
              <p className="text-xs text-emerald-700 font-medium">
                No active org chart or admin alerts right now.
              </p>
            ) : (
              <>
                {workspace.alerts.vacantBranches.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                      <strong>Vacant Head Alert:</strong>{" "}
                      {workspace.alerts.vacantBranches.map((b) => b.name).join(", ")} has no Head assigned.
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 bg-white text-[11px]"
                      onClick={() => {
                        const first = workspace.branches.find(
                          (b) => b.id === workspace.alerts.vacantBranches[0].id
                        );
                        if (first) setHeadModalBranch(first);
                      }}
                    >
                      Assign Head
                    </Button>
                  </div>
                )}

                {(workspace.alerts.onlyOneAdmin || workspace.alerts.tooManyAdmins) && (
                  <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
                    <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
                    {workspace.alerts.onlyOneAdmin
                      ? "Only 1 active Admin exists — keeping at least 2 active Admins is recommended."
                      : `${workspace.alerts.adminCount} active Admins exist (more than 3 Admins — review admin privileges).`}
                  </div>
                )}

                {workspace.alerts.exitedActiveLogins.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs text-rose-900">
                    <span>
                      <strong>Exited Employee Active Login:</strong>{" "}
                      {workspace.alerts.exitedActiveLogins.map((e) => e.name).join(", ")} marked Exited in HRM but still active.
                    </span>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-6 text-[11px]"
                      onClick={async () => {
                        for (const ex of workspace.alerts.exitedActiveLogins) {
                          await fetch("/api/settings/org-chart", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "FIX_EXITED_USER", userId: ex.userId }),
                          });
                        }
                        toast.success("Deactivated exited employee logins");
                        await loadWorkspace();
                      }}
                    >
                      Deactivate All
                    </Button>
                  </div>
                )}

                {workspace.alerts.oversizedTeams.length > 0 && (
                  <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-blue-900">
                    <AlertTriangle className="h-4 w-4 text-blue-700 shrink-0" />
                    <span>
                      <strong>Oversized Team:</strong>{" "}
                      {workspace.alerts.oversizedTeams
                        .map((t) => `${t.branchName} (${t.teamCount}/${t.limit})`)
                        .join(", ")}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Expanded Option 2: 90-Day Access Review */}
        {topPanel === "REVIEW" && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300 bg-slate-100 px-3.5 py-2.5 text-xs text-slate-800">
            <span>
              <strong>
                {workspace.accessReviewStatus.isDue
                  ? "90-Day Access Review Due:"
                  : "Access Review Up to Date:"}
              </strong>{" "}
              {workspace.accessReviewStatus.lastReviewedAt
                ? `Last reviewed ${formatDateIN(workspace.accessReviewStatus.lastReviewedAt)}`
                : "No periodic access review recorded yet."}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 bg-white text-[11px]"
              onClick={() => setAccessReviewOpen(true)}
            >
              Review Access Now
            </Button>
          </div>
        )}

        {/* Expanded Option 3: Unallocated Strip */}
        {topPanel === "UNALLOCATED" && (
          <Card
            className="border-amber-300 bg-amber-50/40"
            data-team-drop="unallocated"
            style={dropZone === "unallocated" ? { outline: "2px solid #6366f1" } : undefined}
          >
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm text-amber-950 flex items-center gap-2">
                    <Layers className="h-4 w-4 text-amber-600" />
                    Unallocated ({globalUnallocated.length})
                  </CardTitle>
                  <CardDescription className="text-[11px] text-amber-800">
                    Drag a person card onto any Branch or Head below, or click Allocate (touch-friendly).
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {globalUnallocated.length === 0 ? (
                <div className="rounded-lg border border-dashed border-emerald-300 bg-emerald-50/60 py-4 text-center text-xs font-medium text-emerald-800">
                  Everyone is allocated
                </div>
              ) : (
                <div className="flex flex-wrap gap-2.5">
                  {globalUnallocated.map((p) => (
                    <div
                      key={p.nodeKey}
                      data-org-node={p.nodeKey}
                      {...dragHandlers(p)}
                      className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-2xs cursor-grab active:cursor-grabbing select-none hover:border-amber-400"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white">
                        {getInitials(p.name)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900">{p.name}</p>
                        <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                          <span>{p.roleCode ? p.roleName : "Employee (No login)"}</span>
                          {p.empCode && <span>&bull; {p.empCode}</span>}
                          <span>
                            &bull;{" "}
                            {p.portalStatus === "INVITED"
                              ? "Invited"
                              : p.lastLoginAt
                              ? `Login ${formatDateIN(p.lastLoginAt)}`
                              : p.portalStatus === "NO_LOGIN"
                              ? "No login"
                              : "Never logged in"}
                          </span>
                        </div>
                      </div>
                      {!p.userId && (
                        <Badge variant="warning" className="text-[10px]">
                          No login
                        </Badge>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] shrink-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAllocateTarget({ person: p });
                        }}
                      >
                        Allocate
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {selectedKeys.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-900 bg-slate-900 px-3.5 py-2.5 text-xs text-white">
          <span className="flex items-center gap-1.5">
            <CheckSquare className="h-4 w-4 text-amber-400" />
            <strong>{selectedKeys.size}</strong> selected
          </span>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              className="h-7 text-[11px]"
              onClick={() => {
                const firstBr = workspace.branches.find((b) => b.isActive && !b.isHidden);
                setBulkBranchId(firstBr?.id ?? "");
                setBulkMoveOpen(true);
              }}
            >
              Allocate / Move
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="h-7 text-[11px]"
              onClick={() => {
                setInviteSelection(new Set(selectedKeys));
                setBulkInviteOpen(true);
              }}
            >
              Prepare Invites
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-[11px]"
              onClick={() => void runBulkAction("DEACTIVATE")}
            >
              Deactivate
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-[11px] text-slate-300"
              onClick={() => setSelectedKeys(new Set())}
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {draftMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-950">
          <span className="flex items-center gap-2">
            <Move className="h-4 w-4 text-indigo-600" />
            <strong>Draft / Rearrange Mode:</strong>{" "}
            {draftChanges.length === 0
              ? "Drag employees or select them and use Allocate / Move to queue changes."
              : `${draftChanges.length} change(s) queued for batch commit.`}
          </span>
          <div className="flex items-center gap-1.5">
            {draftChanges.length > 0 && (
              <input aria-label="Draft audit reason" value={draftReason}
                className="w-44 rounded border border-indigo-200 bg-white px-2 py-1"
                onChange={e => setDraftReason(e.target.value)} />
            )}
            {draftChanges.length > 0 && (
              <Button
                size="sm"
                variant="accent"
                disabled={applyingDraft}
                className="h-7 text-[11px]"
                onClick={() => void commitDraftChanges()}
              >
                {applyingDraft && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                Apply {draftChanges.length} Change(s)
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 bg-white text-[11px]"
              onClick={() => {
                if (
                  draftChanges.length > 0 &&
                  !window.confirm("Discard queued draft changes?")
                ) {
                  return;
                }
                setDraftChanges([]);
                setDraftMode(false);
              }}
            >
              Exit Draft Mode
            </Button>
          </div>
        </div>
      )}

      {(allGroups.length > pageSize || query) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 text-xs">
          <input type="search" aria-label="Search roles" placeholder="Search roles, departments or heads"
            value={query} onChange={e => { setQuery(e.target.value); changePage(0); }}
            className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm sm:w-80" />
          <div className="flex flex-wrap items-center gap-2">
            <span aria-live="polite" className="mr-1 text-slate-600">
              {matches.length === 1 ? "1 matching role" : matches.length ? `${start + 1}-${start + roleGroups.length} of ${matches.length} roles` : "No matching roles"}
            </span>
            {pages > 1 && <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" className="size-8 px-0" aria-label="Previous roles" disabled={!page}
                onClick={() => changePage(page - 1)}><ChevronLeft className="size-4" /></Button>
              <Select aria-label="Role page" className="h-8 w-32 text-xs" value={page}
                onChange={e => changePage(Number(e.target.value))}>
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i} value={i}>Page {i + 1} of {pages}</option>
                ))}
              </Select>
              <Button variant="outline" size="sm" className="size-8 px-0" aria-label="Next roles" disabled={page + 1 === pages}
                onClick={() => changePage(page + 1)}><ChevronRight className="size-4" /></Button>
            </div>}
            {query && <Button variant="outline" size="sm" onClick={() => { setQuery(""); changePage(0); }}>Clear search</Button>}
          </div>
        </div>
      )}
      {/* DESKTOP GRAPHICAL TREE VIEW */}
      <div className="hidden md:block overflow-visible rounded-2xl border border-slate-200 bg-slate-100/70 p-4 sm:p-5">
        <div className="w-full">
          {/* Top ADMIN Root Node */}
          <div className="flex flex-col items-center">
            <div
              className="relative z-40 w-80 rounded-2xl border-2 border-slate-900 bg-slate-900 px-4 py-3.5 text-white shadow-lg"
              onMouseEnter={() => {
                if (!optionsOpen) setAdminDropdownOpen(true);
              }}
              onMouseLeave={() => setAdminDropdownOpen(false)}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOptionsOpen(false);
                    setAdminDropdownOpen((v) => !v);
                  }}
                  className="flex items-center gap-2 text-left"
                >
                  <ShieldCheck className="h-5 w-5 text-amber-400" />
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                    ADMIN
                  </span>
                </button>
                <div className="relative">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 border-slate-700 bg-slate-800 text-[11px] text-white hover:bg-slate-700 hover:text-white"
                    onClick={() => {
                      setAdminDropdownOpen(false);
                      setOptionsOpen((v) => !v);
                    }}
                  >
                    <Settings2 className="mr-1 h-3.5 w-3.5 text-amber-400" />
                    Options
                    <ChevronDown className="ml-1 h-3 w-3 opacity-80" />
                  </Button>

                  {optionsOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-20"
                        onClick={() => setOptionsOpen(false)}
                      />
                      <div className="absolute right-0 z-30 mt-1.5 w-60 rounded-xl border border-slate-200 bg-white py-1.5 text-xs text-slate-800 shadow-xl">
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            setAddPersonModal({ mode: "ADMIN" });
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                        >
                          <Plus className="h-3.5 w-3.5 text-amber-600" />
                          Add Admin
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            setManageBranchesOpen(true);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                        >
                          <Layers className="h-3.5 w-3.5 text-indigo-600" />
                          Add New Section
                        </button>
                        <button
                          type="button"
                          disabled={draftChanges.length > 0}
                          title={draftChanges.length ? "Apply or discard draft moves first" : undefined}
                          onClick={() => {
                            setOptionsOpen(false);
                            setDeleteRoleCode("");
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete Role
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            setActingHeadOpen(true);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                        >
                          <CalendarClock className="h-3.5 w-3.5 text-amber-600" />
                          Acting Head (Delegation)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            setAccessReviewOpen(true);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                        >
                          <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                          Review Access (90-Day Audit)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            setBulkInviteOpen(true);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                        >
                          <Link2 className="h-3.5 w-3.5 text-sky-600" />
                          Invite Pending Employees (Bulk)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            if (draftMode && draftChanges.length > 0) {
                              if (!window.confirm("Discard queued draft changes?")) return;
                              setDraftChanges([]);
                            }
                            setDraftMode((v) => !v);
                          }}
                          className="flex w-full items-center justify-between px-3 py-2 text-left font-medium hover:bg-slate-50"
                        >
                          <span className="flex items-center gap-2">
                            <Move className="h-3.5 w-3.5 text-indigo-600" />
                            Draft / Rearrange Mode
                          </span>
                          <span
                            className={`text-[10px] font-bold ${
                              draftMode ? "text-indigo-600" : "text-slate-400"
                            }`}
                          >
                            {draftMode ? "ON" : "OFF"}
                          </span>
                        </button>

                        <div className="my-1 border-t border-slate-100" />
                        <div className="px-3 py-1.5 space-y-1.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Export Org Chart
                          </p>
                          <div className="grid grid-cols-3 gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setOptionsOpen(false);
                                window.open("/api/settings/org-chart/export?format=pdf", "_blank");
                              }}
                              className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 px-1.5 py-1 text-[11px] font-medium hover:bg-slate-50"
                            >
                              <FileText className="h-3 w-3 text-rose-600" /> PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOptionsOpen(false);
                                window.open("/api/settings/org-chart/export?format=excel", "_blank");
                              }}
                              className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 px-1.5 py-1 text-[11px] font-medium hover:bg-slate-50"
                            >
                              <FileSpreadsheet className="h-3 w-3 text-emerald-600" /> Excel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOptionsOpen(false);
                                exportPngSnapshot();
                              }}
                              className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 px-1.5 py-1 text-[11px] font-medium hover:bg-slate-50"
                            >
                              <ImageIcon className="h-3 w-3 text-amber-600" /> PNG
                            </button>
                          </div>
                        </div>

                        <div className="my-1 border-t border-slate-100" />
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            router.push("/settings?tab=audit&filter=security");
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                        >
                          <History className="h-3.5 w-3.5 text-slate-600" />
                          View Security / Audit Log
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {adminDropdownOpen && !optionsOpen && (
                <div className="absolute left-0 right-0 top-full z-20 pt-1.5">
                  <div className="rounded-2xl border border-slate-700 bg-slate-900 p-2.5 text-white shadow-2xl space-y-1.5">
                    {adminRoots.map((adm) => {
                      const ledBranches = workspace.branches.filter(
                        (b) => b.isActive && adm.employeeId && b.headEmployeeId === adm.employeeId
                      );
                      return (
                        <div
                          key={adm.nodeKey}
                          data-org-node={adm.nodeKey}
                          onClick={() => {
                            setAdminDropdownOpen(false);
                            setSelectedNode(adm);
                          }}
                          className="flex items-center justify-between gap-2 rounded-lg bg-slate-800/90 px-2.5 py-2 cursor-pointer hover:bg-slate-800"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-600 text-[10px] font-bold">
                              {getInitials(adm.name)}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold">{adm.name}</p>
                              <p className="truncate text-[10px] text-slate-400">{adm.designation}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {ledBranches.map((b) => (
                              <Badge
                                key={b.id}
                                variant="secondary"
                                className="text-[10px] bg-slate-700 text-slate-100 border-slate-600"
                              >
                                {b.name} Head
                              </Badge>
                            ))}
                            <Badge variant="warning" className="text-[10px]">
                              Admin
                            </Badge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Vertical Trunk SVG */}
            <svg width="4" height="28" className="text-slate-300">
              <line x1="2" y1="0" x2="2" y2="28" stroke="#94a3b8" strokeWidth="2" />
            </svg>
          </div>

          {/* All sections report directly to Admin, regardless of team count. */}
          <div role="region" aria-label="Roles reporting to Admin" className="flex w-full items-start justify-center">
            {roleGroups.map((group, idx) => {
                        const branch = group.primaryBranch;
                        const teams = group.teams;
                        const isMultiTeam = teams.length > 1;
                        const primaryHeadPerson = effectivePeople.find(
                          (p) => branch.headEmployeeId && p.employeeId === branch.headEmployeeId
                        );
                        const branchOptsOpen = branchOptionsOpenId === branch.id;
                        const isHoveredSection = teams.some((t) => hoveredHeadBranchId === t.id);
                        const isFirst = idx === 0;
                        const isLast = idx === roleGroups.length - 1;

                        return (
                          <div
                            key={group.roleCode}
                            style={{ minWidth: minimumRoleWidth }}
                            className={`relative flex flex-col items-center px-1.5 ${
                              branchOptsOpen || isHoveredSection ? "z-30" : "z-10"
                            } ${
                              isMultiTeam
                                ? "flex-[2_1_520px] max-w-[680px]"
                                : "flex-1 max-w-[310px]"
                            }`}
                          >
                            {/* Pixel-aligned Horizontal T-Connector */}
                            {roleGroups.length > 1 && (
                              <span
                                className={`pointer-events-none absolute top-0 h-0.5 bg-slate-300 ${
                                  isFirst
                                    ? "left-1/2 right-0"
                                    : isLast
                                    ? "left-0 right-1/2"
                                    : "inset-x-0"
                                }`}
                              />
                            )}
                            {/* Vertical Drop Connector */}
                            <div className="h-5 w-0.5 bg-slate-300" />

                    {/* Outer Role / Section Card Container */}
                    <div
                      className="relative w-full rounded-2xl border border-slate-200 bg-white shadow-sm overflow-visible"
                      style={{ borderTopWidth: 4, borderTopColor: branch.colorHex }}
                    >
                      <div className="flex min-h-[60px] items-center justify-between gap-2 rounded-t-2xl border-b border-slate-100 bg-slate-50/70 px-3.5 py-2.5">
                        <h3 title={branch.name} className="min-w-0 text-sm font-bold text-slate-900 [overflow-wrap:anywhere]">
                          {branch.name}
                        </h3>

                        <div className="relative">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-0.5 px-1.5 text-[11px] bg-white"
                            onClick={() =>
                              setBranchOptionsOpenId((cur) =>
                                cur === branch.id ? null : branch.id
                              )
                            }
                          >
                            Options
                            <ChevronDown className="ml-1 h-3 w-3 opacity-70" />
                          </Button>

                          {branchOptsOpen && (
                            <>
                              <div
                                className="fixed inset-0 z-20"
                                onClick={() => setBranchOptionsOpenId(null)}
                              />
                              <ChartMenu className="z-30 w-60 rounded-xl border border-slate-200 bg-white py-1.5 text-xs text-slate-800 shadow-xl">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBranchOptionsOpenId(null);
                                    setAddPersonModal({ mode: "EXECUTIVE", branch });
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                                >
                                  <Plus className="h-3.5 w-3.5 text-amber-600" />
                                  Add Executive
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBranchOptionsOpenId(null);
                                    setHeadModalAsDeputy(Boolean(primaryHeadPerson));
                                    setHeadModalBranch(branch);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                                >
                                  <UserPlus className="h-3.5 w-3.5 text-indigo-600" />
                                  Add Head
                                </button>
                                {primaryHeadPerson && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBranchOptionsOpenId(null);
                                      setHeadModalAsDeputy(false);
                                      setHeadModalBranch(branch);
                                    }}
                                    className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                                  >
                                    <UserPlus className="h-3.5 w-3.5 text-slate-600" />
                                    Replace / Deputy Head
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBranchOptionsOpenId(null);
                                    setAddTeamBranch(branch);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                                >
                                  <Layers className="h-3.5 w-3.5 text-sky-600" />
                                  Add Team (Same Role)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBranchOptionsOpenId(null);
                                    setFunctionalityBranch(branch);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                                >
                                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                                  Functionality
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBranchOptionsOpenId(null);
                                    setActingDefaultBranchId(branch.id);
                                    setActingHeadOpen(true);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                                >
                                  <CalendarClock className="h-3.5 w-3.5 text-amber-600" />
                                  Set Acting Head
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBranchOptionsOpenId(null);
                                    setAuditBranch(branch);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium hover:bg-slate-50"
                                >
                                  <History className="h-3.5 w-3.5 text-slate-600" />
                                  View Section Audit History
                                </button>
                                <button type="button" disabled={draftChanges.length > 0}
                                  onClick={() => { setBranchOptionsOpenId(null); setDeleteRoleCode(group.roleCode); }}
                                  className="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2 text-left font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
                                  <Trash2 className="size-3.5" /> Delete Role
                                </button>
                              </ChartMenu>
                            </>
                          )}
                        </div>
                      </div>

                      <div
                        className={
                          isMultiTeam
                            ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,235px),1fr))] gap-3 p-3"
                            : "p-3"
                        }
                      >
                        {teams.map((team, teamIdx) => {
                          const headPerson = effectivePeople.find(
                            (p) => team.headEmployeeId && p.employeeId === team.headEmployeeId
                          );
                          const teamMembers = effectivePeople
                            .filter(
                              (p) =>
                                p.orgBranchId === team.id &&
                                (!team.headEmployeeId || p.employeeId !== team.headEmployeeId) &&
                                p.allocationBucket === "BRANCH_TEAM"
                            )
                            .sort((a, b) => {
                              const aRank = a.isDeputyHead ? 0 : a.roleCode !== "EMPLOYEE" ? 1 : 2;
                              const bRank = b.isDeputyHead ? 0 : b.roleCode !== "EMPLOYEE" ? 1 : 2;
                              return aRank - bRank || a.name.localeCompare(b.name);
                            });
                          const showExecutives =
                            teamMembers.length > 0 && (draftMode || hoveredHeadBranchId === team.id ||
                              teamMembers.some(member => member.nodeKey === draggedNodeKey) ||
                              teamMembers.some(member => member.nodeKey === openMenuKey));
                          const teamLabel = `Team ${teamIdx + 1}`;

                          return (
                            <div
                              key={team.id}
                              data-team-drop={team.id}
                              style={dropZone === team.id ? { outline: "2px solid #6366f1", outlineOffset: 3 } : undefined}
                              onMouseEnter={() => {
                                if (!branchOptsOpen) setHoveredHeadBranchId(team.id);
                              }}
                              onMouseLeave={() =>
                                setHoveredHeadBranchId((cur) => (cur === team.id ? null : cur))
                              }
                              className={
                                isMultiTeam
                                  ? "rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 space-y-2"
                                  : "relative"
                              }
                            >
                              {isMultiTeam && (
                                <div className="flex items-center justify-between gap-1 px-0.5">
                                  <span className="text-[11px] font-bold text-slate-700">
                                    {teamLabel}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAddPersonModal({ mode: "EXECUTIVE", branch: team })
                                    }
                                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
                                  >
                                    + Exec
                                  </button>
                                </div>
                              )}

                              {team.actingHeadEmployee && team.actingFrom && team.actingTo && (
                                <div className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-900">
                                  Acting Head: <strong>{team.actingHeadEmployee.fullName}</strong> (
                                  {team.actingFrom} &rarr; {team.actingTo})
                                </div>
                              )}

                              {headPerson ? (
                                renderPersonCard(headPerson, {
                                  isHead: true,
                                  teamCount: teamMembers.length,
                                  accentColor: branch.colorHex,
                                  headBranchName: branch.name,
                                })
                              ) : (
                                <p className="py-3 text-center text-[11px] text-slate-400">
                                  No Head assigned yet.
                                </p>
                              )}

                              {showExecutives && (
                                <div className="mt-3 border-t border-slate-100 pt-3">
                                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                    Executives ({teamMembers.length})
                                  </p>
                                  <div className="relative pl-4 space-y-2 border-l-2 border-slate-200 ml-2">
                                    {teamMembers.map((member) => (
                                      <div key={member.nodeKey} className="relative">
                                        <span className="absolute -left-4 top-5 w-3.5 h-0.5 bg-slate-200" />
                                        {renderPersonCard(member)}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                          </div>
                        );
            })}
          </div>
        </div>
      </div>

      {/* MOBILE RESPONSIVE ACCORDIONS */}
      <div className="md:hidden space-y-3">
        <Card className="border-slate-900 bg-slate-900 text-white">
          <CardHeader className="p-3.5 flex flex-row flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setAdminDropdownOpen((v) => !v)}
              className="flex items-center gap-1.5 text-left"
            >
              <CardTitle className="text-sm text-amber-400">ADMIN</CardTitle>
            </button>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-slate-700 bg-slate-800 text-[11px] text-white hover:bg-slate-700"
                onClick={() => setAddPersonModal({ mode: "ADMIN" })}
              >
                Add Admin
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-slate-700 bg-slate-800 text-[11px] text-white hover:bg-slate-700"
                onClick={() => setManageBranchesOpen(true)}
              >
                Section
              </Button>
              <Button size="sm" variant="outline" className="h-7 border-slate-700 bg-slate-800 text-[11px] text-red-300"
                disabled={draftChanges.length > 0} onClick={() => setDeleteRoleCode("")}>
                Delete Role
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-slate-700 bg-slate-800 text-[11px] text-white hover:bg-slate-700"
                onClick={() => setBulkInviteOpen(true)}
              >
                Invite
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-slate-700 bg-slate-800 text-[11px] text-white hover:bg-slate-700"
                onClick={() => setActingHeadOpen(true)}
              >
                Acting
              </Button>
            </div>
          </CardHeader>
          {adminDropdownOpen && (
            <CardContent className="px-3.5 pb-3.5 space-y-2">
              {adminRoots.map((a) => {
                const ledBranches = workspace.branches.filter(
                  (b) => b.isActive && a.employeeId && b.headEmployeeId === a.employeeId
                );
                return (
                  <div
                    key={a.nodeKey}
                    onClick={() => setSelectedNode(a)}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium"
                  >
                    <span>
                      {a.name} &bull; {a.designation}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {ledBranches.map((b) => (
                        <Badge
                          key={b.id}
                          variant="secondary"
                          className="text-[10px] bg-slate-700 text-slate-100"
                        >
                          {b.name} Head
                        </Badge>
                      ))}
                      <Badge variant="warning" className="text-[10px]">
                        Admin
                      </Badge>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          )}
        </Card>

        {roleGroups.map((group) => {
          const branch = group.primaryBranch;
          const isCollapsed = Boolean(collapsedBranches[branch.id]);

          return (
            <Card key={group.roleCode} style={{ borderTopWidth: 4, borderTopColor: branch.colorHex }}>
              <CardHeader
                className="p-3.5 cursor-pointer"
                onClick={() =>
                  setCollapsedBranches((prev) => ({ ...prev, [branch.id]: !prev[branch.id] }))
                }
              >
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-sm">{branch.name}</CardTitle>
                  </div>
                  {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </div>
              </CardHeader>
              {!isCollapsed && (
                <CardContent className="px-3.5 pb-3.5 space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs flex-1"
                      onClick={() => setAddTeamBranch(branch)}
                    >
                      Add Team
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs flex-1"
                      onClick={() => setFunctionalityBranch(branch)}
                    >
                      Functionality
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 flex-1 text-xs text-red-700"
                      disabled={draftChanges.length > 0} onClick={() => setDeleteRoleCode(group.roleCode)}>
                      Delete Role
                    </Button>
                  </div>
                  {group.teams.map((team, tIdx) => {
                    const headPerson = effectivePeople.find(
                      (p) => team.headEmployeeId && p.employeeId === team.headEmployeeId
                    );
                    const teamMembers = effectivePeople
                      .filter(
                        (p) =>
                          p.orgBranchId === team.id &&
                          (!team.headEmployeeId || p.employeeId !== team.headEmployeeId) &&
                          p.allocationBucket === "BRANCH_TEAM"
                      )
                      .sort((a, b) => {
                        const aRank = a.isDeputyHead ? 0 : a.roleCode !== "EMPLOYEE" ? 1 : 2;
                        const bRank = b.isDeputyHead ? 0 : b.roleCode !== "EMPLOYEE" ? 1 : 2;
                        return aRank - bRank || a.name.localeCompare(b.name);
                      });
                    return (
                      <div
                        key={team.id}
                        className={
                          group.teams.length > 1
                            ? "rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 space-y-2"
                            : "space-y-2"
                        }
                      >
                        {group.teams.length > 1 && (
                          <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                            <span>Team {tIdx + 1}</span>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[10px]"
                              onClick={() => setAddPersonModal({ mode: "EXECUTIVE", branch: team })}
                            >
                              + Exec
                            </Button>
                          </div>
                        )}
                        {headPerson &&
                          renderPersonCard(headPerson, {
                            isHead: true,
                            teamCount: teamMembers.length,
                            headBranchName: branch.name,
                          })}
                        {teamMembers.map((m) => renderPersonCard(m))}
                      </div>
                    );
                  })}
                </CardContent>
              )}
            </Card>
          );
        })}
      </div>

      {/* Drag & Drop Confirmation Dialog */}
      <Dialog open={Boolean(dropConfirm)} onOpenChange={(o) => !o && setDropConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Reporting Line Change</DialogTitle>
            <DialogDescription>
              Review how moving <strong>{dropConfirm?.person.name}</strong> affects reporting &amp; approvals:
            </DialogDescription>
          </DialogHeader>
          {dropConfirm && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <p>
                <strong>Reporting Manager:</strong>{" "}
                {dropConfirm.person.reportingManagerName ?? "Unassigned"} &rarr;{" "}
                <strong>{dropConfirm.targetHead?.name ?? "Unassigned"}</strong>
              </p>
              <p>
                <strong>Branch / Dept:</strong>{" "}
                {dropConfirm.targetBranch?.name ?? "Unallocated"}
              </p>
              <p>
                <strong>HRM Approval Routing:</strong> Leave, Overtime, Regularization, and Expense claims will route to{" "}
                <strong>{dropConfirm.targetHead?.name ?? "Admin"}</strong>.
              </p>
              <p>
                <strong>Data Scope:</strong> Head&apos;s Team scope updates immediately.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDropConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              onClick={() =>
                dropConfirm &&
                void executeImmediateMove(
                  dropConfirm.person,
                  dropConfirm.targetBranch,
                  dropConfirm.targetHead
                )
              }
            >
              Confirm Move
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Move Dialog */}
      <Dialog open={bulkMoveOpen} onOpenChange={setBulkMoveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bulk Allocate / Move ({selectedKeys.size} Selected)</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium">Target Section / Team</label>
              <Select
                value={bulkBranchId}
                onChange={(e) => {
                  const nextB = e.target.value;
                  setBulkBranchId(nextB);
                }}
              >
                {workspace.branches
                  .filter((b) => b.isActive && !b.isHidden)
                  .map((b) => {
                    const roleTeams = workspace.branches.filter(
                      (x) => x.isActive && !x.isHidden && x.headRoleCode === b.headRoleCode
                    );
                    const teamIdx = roleTeams.findIndex((x) => x.id === b.id);
                    const label =
                      roleTeams.length > 1 && teamIdx >= 0
                        ? `${roleTeams[0].name} — Team ${teamIdx + 1}`
                        : b.name;
                    return (
                      <option key={b.id} value={b.id}>
                        {label} {b.headEmployee ? `(Head: ${b.headEmployee.fullName})` : "(Vacant)"}
                      </option>
                    );
                  })}
              </Select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Section Head (Fixed)</label>
              {(() => {
                const selectedBr = workspace.branches.find((b) => b.id === bulkBranchId);
                return (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700 font-medium">
                    {selectedBr?.headEmployee
                      ? `${selectedBr.headEmployee.fullName} (Fixed for this section)`
                      : "Vacant — No Head assigned for this section yet"}
                  </div>
                );
              })()}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkMoveOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              disabled={!bulkBranchId}
              onClick={() => void runBulkAction("ALLOCATE")}
            >
              {draftMode ? "Queue Draft Move" : "Apply Bulk Move"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* One-time Password / Invite Link Display */}
      <Dialog open={Boolean(credentialPopup)} onOpenChange={(o) => !o && setCredentialPopup(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share Portal Credentials Securely</DialogTitle>
            <DialogDescription>Account: {credentialPopup?.email}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            {credentialPopup?.tempPassword && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
                <p className="font-semibold text-amber-950">One-Time Temporary Password</p>
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-sm font-bold text-slate-900 select-all">
                    {credentialPopup.tempPassword}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      navigator.clipboard.writeText(credentialPopup.tempPassword!);
                      toast.success("Password copied");
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
            {credentialPopup?.inviteUrl && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                <p className="font-semibold text-slate-900">Set-Password Invite Link</p>
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-[11px] break-all text-slate-700 select-all">
                    {credentialPopup.inviteUrl}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      navigator.clipboard.writeText(credentialPopup.inviteUrl!);
                      toast.success("Invite link copied");
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button onClick={() => setCredentialPopup(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Side Panel & Action Modals */}
      <NodeSidePanel
        person={selectedNode}
        workspace={workspace}
        onClose={() => setSelectedNode(null)}
        onActionClick={(act, p) => {
          setSelectedNode(null);
          void runUserAction(p, act);
        }}
      />

      <AllocatePersonModal
        person={allocateTarget?.person ?? null}
        workspace={workspace}
        defaultCreateLogin={allocateTarget?.createLogin}
        defaultBranchId={allocateTarget?.defaultBranchId}
        defaultHeadEmployeeId={allocateTarget?.defaultHeadEmployeeId}
        onClose={() => setAllocateTarget(null)}
        onDone={(cred) => {
          if (cred) setCredentialPopup(cred);
          void loadWorkspace();
        }}
      />

      <HeadAssignReplaceModal
        branch={headModalBranch}
        defaultAsDeputy={headModalAsDeputy}
        workspace={workspace}
        onClose={() => {
          setHeadModalBranch(null);
          setHeadModalAsDeputy(false);
        }}
        onDone={(cred) => {
          if (cred) setCredentialPopup(cred);
          void loadWorkspace();
        }}
      />

      <AddExecOrAdminModal
        mode={addPersonModal?.mode ?? null}
        branch={addPersonModal?.branch}
        workspace={workspace}
        onClose={() => setAddPersonModal(null)}
        onDone={(cred) => {
          if (cred) setCredentialPopup(cred);
          void loadWorkspace();
        }}
      />

      <DeactivateHeadSuccessorModal
        key={deactivateHeadTarget?.nodeKey}
        person={deactivateHeadTarget}
        workspace={workspace}
        onClose={() => setDeactivateHeadTarget(null)}
        onDone={() => void loadWorkspace()}
      />

      {deleteRoleCode !== null && <DeleteRoleDialog initialCode={deleteRoleCode}
        workspace={workspace}
        onClose={() => setDeleteRoleCode(null)}
        onDeleted={() => {
          setDeleteRoleCode(null);
          void loadWorkspace();
        }}
      />}
      <ManageBranchesModal
        open={manageBranchesOpen}
        workspace={workspace}
        onClose={() => setManageBranchesOpen(false)}
        onDone={() => void loadWorkspace()}
      />

      <ActingHeadModal
        open={actingHeadOpen}
        defaultBranchId={actingDefaultBranchId}
        workspace={workspace}
        onClose={() => {
          setActingHeadOpen(false);
          setActingDefaultBranchId(null);
        }}
        onDone={() => void loadWorkspace()}
      />

      <BulkInviteModal
        open={bulkInviteOpen}
        workspace={workspace}
        initialSelection={inviteSelection}
        onClose={() => {
          setBulkInviteOpen(false);
          setInviteSelection(null);
        }}
        onDone={() => {
          setSelectedKeys(new Set());
          void loadWorkspace();
        }}
      />

      <AccessReviewModal
        open={accessReviewOpen}
        workspace={workspace}
        currentUserId={currentUserId}
        onClose={() => setAccessReviewOpen(false)}
        onDone={() => void loadWorkspace()}
      />

      <SectionFunctionalityModal
        branch={functionalityBranch}
        workspace={workspace}
        onClose={() => setFunctionalityBranch(null)}
        onDone={() => void loadWorkspace()}
      />

      <SectionAuditModal
        branch={auditBranch}
        workspace={workspace}
        onClose={() => setAuditBranch(null)}
        onOpenFullAudit={() => router.push("/settings?tab=audit&filter=security")}
      />

      <AddTeamSameRoleModal
        sourceBranch={addTeamBranch}
        workspace={workspace}
        onClose={() => setAddTeamBranch(null)}
        onDone={() => void loadWorkspace()}
      />
    </div>
  );
}

// Unused icon reference guard
void Download;
void KeyRound;
void Link2;
void MonitorOff;
void UserPlus;
void UserX;
