"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  History,
  Landmark,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { formatDateIN, formatDateTimeIN, formatINR } from "@/lib/utils";
import {
  calculateSalarySplitFromGross,
  DEFAULT_STANDARD_PAYROLL_RULES,
  validateSalaryStructureQuality,
} from "@/modules/hrm/payroll/calculations";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PayrollWorkspacePayload } from "@/components/hrm/payroll/payroll-types";

function FieldHelp({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] text-slate-500 mt-1 leading-snug">{children}</p>;
}

function estimateMonthlyTakeHome(params: {
  grossMonthly: number;
  basic: number;
  pfApplicable: boolean;
  pfOnFullBasic: boolean;
  pfWageCeiling?: number;
  esiWageCeiling?: number;
}): number {
  const gross = Math.max(0, params.grossMonthly);
  if (gross <= 0) return 0;
  const pfCap = params.pfWageCeiling ?? 25000;
  const pfBase = params.pfApplicable
    ? params.pfOnFullBasic
      ? params.basic
      : Math.min(params.basic, pfCap)
    : 0;
  const pfEmp = Math.round(pfBase * 0.12);
  const esiCap = params.esiWageCeiling ?? 21000;
  const esiEmp = gross <= esiCap ? Math.ceil(gross * 0.0075) : 0;
  const pt = gross > 12000 ? 200 : 0;
  return Math.max(0, Math.round(gross - pfEmp - esiEmp - pt));
}

/* ============================================================================
 * SCREEN 2: SALARY (Employees)
 * ============================================================================ */

export function SalaryManagementView({
  workspace,
  minBasicPercent = 50,
  onReload,
}: {
  workspace: PayrollWorkspacePayload;
  minBasicPercent?: number;
  onReload: () => Promise<void>;
}) {
  const structures = workspace.employeeStructures ?? [];
  const rules = workspace.standardRules ?? DEFAULT_STANDARD_PAYROLL_RULES;
  const declarations = workspace.taxDeclarations ?? [];
  const canEdit = workspace.permissions.canEditStructures;

  const [search, setSearch] = useState("");
  const [editEmp, setEditEmp] = useState<(typeof structures)[number] | null>(null);
  const [historyEmp, setHistoryEmp] = useState<(typeof structures)[number] | null>(null);
  const [declModalOpen, setDeclModalOpen] = useState(false);

  // Edit Salary Form (ONLY "What HR can change")
  const [grossInput, setGrossInput] = useState("25000");
  const [showSplit, setShowSplit] = useState(false);
  const [basic, setBasic] = useState("12500");
  const [hra, setHra] = useState("5000");
  const [spec, setSpec] = useState("7500");
  const [conveyance, setConveyance] = useState("0");
  const [medical, setMedical] = useState("0");
  const [otherAll, setOtherAll] = useState("0");
  const [overtimeEligible, setOvertimeEligible] = useState(true);
  const [pfApp, setPfApp] = useState(true);
  const [pfFull, setPfFull] = useState(false);
  const [taxRegime, setTaxRegime] = useState<"NEW" | "OLD">("NEW");
  const [bankName, setBankName] = useState("");
  const [bankAcc, setBankAcc] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");
  const [uanNumber, setUanNumber] = useState("");
  const [esicNumber, setEsicNumber] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [revReason, setRevReason] = useState("Annual salary revision");
  const [busy, setBusy] = useState(false);

  // Bulk Increment Modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDeptId, setBulkDeptId] = useState("");
  const [bulkPct, setBulkPct] = useState("8");
  const [bulkEff, setBulkEff] = useState(new Date().toISOString().slice(0, 10));
  const [bulkReason, setBulkReason] = useState("Annual appraisal increment");
  const [bulkPreview, setBulkPreview] = useState<
    Array<{ employeeId: string; fullName: string; oldGross: number; newGross: number; newCtc: number }>
  >([]);

  const filtered = structures.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.fullName.toLowerCase().includes(q) ||
      s.empCode.toLowerCase().includes(q) ||
      s.departmentName.toLowerCase().includes(q)
    );
  });

  const pendingDeclCount = declarations.filter((d) => d.status === "SUBMITTED").length;

  function openEditModal(emp: (typeof structures)[number]) {
    const cur = emp.current;
    const gross = cur?.grossMonthly ?? 20000;
    const split = calculateSalarySplitFromGross({
      grossMonthly: gross,
      basicPercent: rules.defaultBasicPercent,
      hraPercentOfBasic: rules.defaultHraPercentOfBasic,
    });
    setEditEmp(emp);
    setGrossInput(String(gross));
    setShowSplit(false);
    setBasic(String(cur ? cur.basic : split.basic));
    setHra(String(cur ? cur.hra : split.hra));
    setSpec(String(cur ? cur.specialAllowance : split.specialAllowance));
    setConveyance(String(cur ? cur.conveyanceAllowance : 0));
    setMedical(String(cur ? cur.medicalAllowance : 0));
    setOtherAll(String(cur ? cur.otherAllowances : 0));
    setOvertimeEligible(emp.overtimeEligible ?? true);
    setPfApp(cur?.pfApplicable ?? true);
    setPfFull(cur?.pfOnFullBasic ?? false);
    setTaxRegime((cur?.taxRegime as "NEW" | "OLD") || "NEW");
    setBankName(emp.bankName ?? "");
    setBankAcc("");
    setBankIfsc(emp.bankIfsc ?? "");
    setUanNumber(emp.uanNumber ?? "");
    setEsicNumber(emp.esicNumber ?? "");
    setEffectiveFrom(new Date().toISOString().slice(0, 10));
    setRevReason(cur ? "Salary revision" : "Initial salary setup");
  }

  function handleGrossChange(nextGrossRaw: string) {
    setGrossInput(nextGrossRaw);
    const val = Number(nextGrossRaw);
    if (!Number.isFinite(val) || val < 0) return;
    const split = calculateSalarySplitFromGross({
      grossMonthly: val,
      basicPercent: rules.defaultBasicPercent,
      hraPercentOfBasic: rules.defaultHraPercentOfBasic,
    });
    setBasic(String(split.basic));
    setHra(String(split.hra));
    setSpec(String(split.specialAllowance));
    setConveyance("0");
    setMedical("0");
    setOtherAll("0");
  }

  const parsedGross = Number(grossInput) || 0;
  const parsedBasic = Number(basic) || 0;
  const parsedHra = Number(hra) || 0;
  const parsedSpec = Number(spec) || 0;
  const parsedConv = Number(conveyance) || 0;
  const parsedMed = Number(medical) || 0;
  const parsedOther = Number(otherAll) || 0;

  const qualityCheck = validateSalaryStructureQuality({
    basic: parsedBasic,
    hra: parsedHra,
    conveyanceAllowance: parsedConv,
    medicalAllowance: parsedMed,
    specialAllowance: parsedSpec,
    otherAllowances: parsedOther,
    grossMonthly: parsedGross,
    minBasicPercent,
  });
  const sumMatchesGross = !qualityCheck.issues.some((i) => i.code === "COMPONENTS_MISMATCH");
  const basicBelowThreshold = qualityCheck.issues.some(
    (i) => i.code === "BASIC_BELOW_MIN_PERCENT"
  );

  const liveEstimateTakeHome = estimateMonthlyTakeHome({
    grossMonthly: qualityCheck.componentsSum,
    basic: parsedBasic,
    pfApplicable: pfApp,
    pfOnFullBasic: pfFull,
    pfWageCeiling: rules.pfCeilingFromSep17,
    esiWageCeiling: rules.esiWageCeiling,
  });

  async function saveSalaryRevision(e: React.FormEvent) {
    e.preventDefault();
    if (!editEmp) return;
    if (!sumMatchesGross) {
      toast.error(
        `Components sum to ${formatINR(qualityCheck.componentsSum)}, which does not match Gross (${formatINR(parsedGross)}).`
      );
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        action: "UPSERT_STRUCTURE",
        employeeId: editEmp.employeeId,
        effectiveFrom,
        basic: parsedBasic,
        hra: parsedHra,
        conveyanceAllowance: parsedConv,
        medicalAllowance: parsedMed,
        specialAllowance: parsedSpec,
        otherAllowances: parsedOther,
        pfApplicable: pfApp,
        pfOnFullBasic: pfFull,
        taxRegime,
        overtimeEligible,
        revisionReason: revReason.trim() || "Manual salary revision",
        bankName: bankName.trim() || null,
        bankIfsc: bankIfsc.trim().toUpperCase() || null,
        uanNumber: uanNumber.trim() || null,
        esicNumber: esicNumber.trim() || null,
      };
      if (bankAcc.trim().length > 0) {
        payload.bankAccountNumber = bankAcc.trim();
      }

      const res = await fetch("/api/hrm/payroll/structures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to save salary structure");
        return;
      }
      toast.success(`Salary saved for ${editEmp.fullName}`);
      setEditEmp(null);
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  async function runBulkRevision(apply: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll/structures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BULK_REVISION",
          departmentId: bulkDeptId || undefined,
          incrementPercent: Number(bulkPct),
          effectiveFrom: bulkEff,
          reason: bulkReason,
          apply,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Bulk increment failed");
        return;
      }
      if (apply) {
        toast.success(`Applied ${bulkPct}% increment to ${data.result.count} employees`);
        setBulkOpen(false);
        setBulkPreview([]);
        await onReload();
      } else {
        setBulkPreview(data.result.preview || []);
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifyDecl(id: string, status: "VERIFIED" | "REJECTED") {
    const res = await fetch("/api/hrm/payroll/declarations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    if (res.ok) {
      toast.success(`Tax declaration marked ${status}`);
      await onReload();
    } else {
      toast.error("Unable to update declaration");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Employee Salary</h3>
          <p className="text-xs text-slate-500">
            Enter monthly Gross salary; Basic (50%), HRA (40% of Basic), and Special Allowance fill automatically. Backdated effective dates generate arrears in the next run.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDeclModalOpen(true)}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            Tax Declarations
            {pendingDeclCount > 0 && (
              <Badge variant="outline" className="ml-1 border-amber-300 bg-amber-50 text-amber-800 text-[10px]">
                {pendingDeclCount} pending
              </Badge>
            )}
          </Button>
          {canEdit && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setBulkPreview([]);
                setBulkOpen(true);
              }}
            >
              <TrendingUp className="h-3.5 w-3.5" /> Bulk increment
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          placeholder="Search employee name, code, or department..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-72 h-9 text-xs"
        />
        <span className="text-xs text-slate-500">{filtered.length} employees</span>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table className="joy-list">
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Monthly Gross</TableHead>
                <TableHead>Basic<div className="text-[10px]"><span className="text-violet-600">Basic</span> + <span className="text-emerald-700">allowances</span></div></TableHead>
                <TableHead>Take-home estimate</TableHead>
                <TableHead>Setup &amp; Bank Warnings</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((emp) => {
                const cur = emp.current;
                const estTakeHome = cur
                  ? estimateMonthlyTakeHome({
                      grossMonthly: cur.grossMonthly,
                      basic: cur.basic,
                      pfApplicable: cur.pfApplicable,
                      pfOnFullBasic: cur.pfOnFullBasic,
                      pfWageCeiling: rules.pfCeilingFromSep17,
                      esiWageCeiling: rules.esiWageCeiling,
                    })
                  : 0;
                const missingBank = !emp.bankAccountMasked || !emp.bankIfsc;
                const missingUan = (cur?.pfApplicable ?? true) && !emp.uanNumber;
                const missingEsic = (cur?.grossMonthly ?? 0) <= rules.esiWageCeiling && !emp.esicNumber;
                const basicLow =
                  cur && cur.grossMonthly > 0
                    ? Math.round((cur.basic / cur.grossMonthly) * 100) < minBasicPercent
                    : false;

                return (
                  <TableRow key={emp.employeeId}>
                    <TableCell>
                      <p className="text-xs font-semibold text-slate-900">
                        {emp.fullName}{" "}
                        <span className="font-normal text-slate-500">({emp.empCode})</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {emp.departmentName} &bull; {cur?.taxRegime ?? "NEW"} Regime
                        {emp.overtimeEligible ? " • OT Eligible" : ""}
                      </p>
                    </TableCell>
                    <TableCell data-label="Monthly gross" className="text-xs font-bold text-slate-900">
                      {cur ? formatINR(cur.grossMonthly) : <span className="text-red-600">Not set</span>}
                    </TableCell>
                    <TableCell data-label="Basic" className="text-xs text-slate-700">
                      {cur ? formatINR(cur.basic) : "—"}
                      {cur && cur.grossMonthly > 0 && <div className="mt-2 flex h-2 w-32 overflow-hidden rounded-full bg-emerald-500" title={"Basic + allowances · estimated deductions " + formatINR(cur.grossMonthly-estTakeHome)}>
                        <span className="bg-violet-500" style={{width: Math.min(100,100*cur.basic/cur.grossMonthly)+"%"}}/>
                      </div>}
                    </TableCell>
                    <TableCell data-label="Est. take-home" className="text-xs font-semibold text-emerald-700">
                      {cur ? formatINR(estTakeHome) : "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {!cur && (
                          <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700 text-[10px]">
                            No Salary
                          </Badge>
                        )}
                        {missingBank && (
                          <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700 text-[10px]">
                            Missing Bank
                          </Badge>
                        )}
                        {missingUan && (
                          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[10px]">
                            Missing UAN
                          </Badge>
                        )}
                        {missingEsic && cur && (
                          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[10px]">
                            Missing ESIC
                          </Badge>
                        )}
                        {basicLow && (
                          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[10px]">
                            Basic &lt; {minBasicPercent}%
                          </Badge>
                        )}
                        {cur && !missingBank && !missingUan && !basicLow && (
                          <span className="text-[11px] text-emerald-700 font-medium">Complete</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right space-x-1.5">
                      {canEdit && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => openEditModal(emp)}
                        >
                          <Edit3 className="h-3 w-3" /> Edit
                        </Button>
                      )}
                      {emp.history.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-slate-600"
                          onClick={() => setHistoryEmp(emp)}
                        >
                          <History className="h-3 w-3" /> {emp.history.length}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Edit Salary Modal — ONLY What HR Can Change */}
      <Dialog open={Boolean(editEmp)} onOpenChange={(o) => !o && setEditEmp(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Edit Salary &mdash; {editEmp?.fullName} ({editEmp?.empCode})
            </DialogTitle>
            <DialogDescription>
              Enter Monthly Gross to auto-fill Basic (50%), HRA (40% of Basic), and Special Allowance. Statutory rates follow Standard Rules.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={saveSalaryRevision} className="space-y-4 text-xs">
            {/* 1. Primary Monthly Gross + Auto-Split */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-bold text-slate-900">Monthly Gross Salary (INR)</Label>
                <button
                  type="button"
                  onClick={() => setShowSplit((v) => !v)}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  {showSplit ? "Hide split" : "Edit split"}
                </button>
              </div>
              <Input
                type="number"
                min={0}
                value={grossInput}
                onChange={(e) => handleGrossChange(e.target.value)}
                className="bg-white text-sm font-bold"
              />
              <FieldHelp>
                Auto-split: Basic {formatINR(parsedBasic)} ({rules.defaultBasicPercent}%) &bull; HRA{" "}
                {formatINR(parsedHra)} ({rules.defaultHraPercentOfBasic}% of Basic) &bull; Special Allowance{" "}
                {formatINR(parsedSpec)} &bull; Est. Take-home:{" "}
                <strong className="text-emerald-700">{formatINR(liveEstimateTakeHome)}</strong>
              </FieldHelp>

              {showSplit && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-blue-100">
                  <div>
                    <Label>Basic Pay</Label>
                    <Input type="number" min={0} value={basic} onChange={(e) => setBasic(e.target.value)} className="bg-white" />
                    <FieldHelp>Must be at least {minBasicPercent}% of Gross.</FieldHelp>
                  </div>
                  <div>
                    <Label>HRA</Label>
                    <Input type="number" min={0} value={hra} onChange={(e) => setHra(e.target.value)} className="bg-white" />
                    <FieldHelp>House Rent Allowance (default 40% of Basic).</FieldHelp>
                  </div>
                  <div>
                    <Label>Special Allowance</Label>
                    <Input type="number" min={0} value={spec} onChange={(e) => setSpec(e.target.value)} className="bg-white" />
                    <FieldHelp>Balancing allowance so sum matches Gross.</FieldHelp>
                  </div>
                </div>
              )}

              {(!sumMatchesGross || basicBelowThreshold) && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>
                    {!sumMatchesGross
                      ? `Split sum (${formatINR(qualityCheck.componentsSum)}) must match Monthly Gross (${formatINR(parsedGross)}).`
                      : `Basic is ${qualityCheck.basicPercentOfGross}% of Gross, below the ${minBasicPercent}% minimum check.`}
                  </span>
                </div>
              )}
            </div>

            {/* 2. Eligibility & Statutory Switches */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label>Overtime Eligible</Label>
                <Select
                  value={overtimeEligible ? "YES" : "NO"}
                  onChange={(e) => setOvertimeEligible(e.target.value === "YES")}
                >
                  <option value="YES">Yes (Paid at 2x)</option>
                  <option value="NO">No</option>
                </Select>
                <FieldHelp>When Yes, approved overtime hours pay Gross / 26 / 8 × 2x.</FieldHelp>
              </div>
              <div>
                <Label>PF Applicable</Label>
                <Select
                  value={pfApp ? "YES" : "NO"}
                  onChange={(e) => setPfApp(e.target.value === "YES")}
                >
                  <option value="YES">Yes (Default)</option>
                  <option value="NO">No</option>
                </Select>
                <label className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={pfFull}
                    disabled={!pfApp}
                    onChange={(e) => setPfFull(e.target.checked)}
                  />
                  PF on full Basic (no ceiling)
                </label>
              </div>
              <div>
                <Label>Tax Regime (Sec 192)</Label>
                <Select
                  value={taxRegime}
                  onChange={(e) => setTaxRegime(e.target.value as "NEW" | "OLD")}
                >
                  <option value="NEW">New Regime (Default)</option>
                  <option value="OLD">Old Regime</option>
                </Select>
                <FieldHelp>
                  {taxRegime === "OLD" && !editEmp?.hasVerifiedOldDecl
                    ? "Old Regime applies only after HR verifies their Tax Declaration."
                    : "New Regime uses ₹75,000 standard deduction and 87A rebate."}
                </FieldHelp>
              </div>
            </div>

            {/* 3. Bank Details & UAN / ESIC */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-900">Bank Details &amp; Statutory IDs</p>
                {(!bankAcc && !editEmp?.bankAccountMasked) || !bankIfsc || (!uanNumber && pfApp) ? (
                  <span className="text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" /> Incomplete payout / UAN data
                  </span>
                ) : null}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <Label>Bank Name</Label>
                  <Input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="HDFC Bank" />
                  <FieldHelp>Salary disbursement bank.</FieldHelp>
                </div>
                <div>
                  <Label>Bank Account Number</Label>
                  <Input
                    value={bankAcc}
                    onChange={(e) => setBankAcc(e.target.value)}
                    placeholder={editEmp?.bankAccountMasked || "Enter account number"}
                  />
                  <FieldHelp>
                    {editEmp?.bankAccountMasked
                      ? `Stored: ${editEmp.bankAccountMasked}. Leave blank to keep existing.`
                      : "Required for Bank Transfer CSV export."}
                  </FieldHelp>
                </div>
                <div>
                  <Label>IFSC Code</Label>
                  <Input value={bankIfsc} onChange={(e) => setBankIfsc(e.target.value)} placeholder="HDFC0000123" />
                  <FieldHelp>11-character bank branch IFSC.</FieldHelp>
                </div>
                <div>
                  <Label>UAN Number</Label>
                  <Input value={uanNumber} onChange={(e) => setUanNumber(e.target.value)} placeholder="100123456789" />
                  <FieldHelp>Required if PF Applicable is Yes.</FieldHelp>
                </div>
                <div>
                  <Label>ESIC IP Number</Label>
                  <Input value={esicNumber} onChange={(e) => setEsicNumber(e.target.value)} placeholder="3100123456" />
                  <FieldHelp>Required when Monthly Gross is ₹21,000 or less.</FieldHelp>
                </div>
              </div>
            </div>

            {/* 4. Effective From & Reason */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label>Effective From</Label>
                <Input
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  required
                />
                <FieldHelp>Backdated dates automatically compute arrears in the next run.</FieldHelp>
              </div>
              <div>
                <Label>Revision Reason</Label>
                <Input
                  value={revReason}
                  onChange={(e) => setRevReason(e.target.value)}
                  placeholder="e.g. Annual increment / role confirmation"
                  required
                />
                <FieldHelp>Saved in the employee&apos;s salary revision history and audit log.</FieldHelp>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditEmp(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !sumMatchesGross}>
                Save Salary Revision
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Salary Revision History Modal */}
      <Dialog open={Boolean(historyEmp)} onOpenChange={(o) => !o && setHistoryEmp(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Salary Revision History &mdash; {historyEmp?.fullName}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {historyEmp?.history.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    Effective {formatDateIN(h.effectiveFrom)}{" "}
                    {h.isCurrent && <Badge className="ml-1 text-[10px]">Current</Badge>}
                  </p>
                  <p className="text-slate-500">{h.revisionReason || "Initial / Revised"}</p>
                </div>
                <div className="text-right">
                  <p className="font-bold">Gross {formatINR(h.grossMonthly)}</p>
                  <p className="text-slate-500">Cost to company {formatINR(h.ctcMonthly)}</p>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Bulk Department Increment Modal */}
      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Bulk Salary Increment</DialogTitle>
            <DialogDescription>
              Preview percentage increment by department before applying. Backdated dates feed arrears automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <Label>Department</Label>
                <Select value={bulkDeptId} onChange={(e) => setBulkDeptId(e.target.value)}>
                  <option value="">All Departments</option>
                  {(workspace.departments ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
                <FieldHelp>Select one department or apply company-wide.</FieldHelp>
              </div>
              <div>
                <Label>Increment %</Label>
                <Input type="number" step="0.5" value={bulkPct} onChange={(e) => setBulkPct(e.target.value)} />
                <FieldHelp>Percentage increase applied to monthly Gross.</FieldHelp>
              </div>
              <div>
                <Label>Effective From</Label>
                <Input type="date" value={bulkEff} onChange={(e) => setBulkEff(e.target.value)} />
                <FieldHelp>Past dates generate arrears in the next payroll run.</FieldHelp>
              </div>
            </div>
            <div>
              <Label>Revision Reason</Label>
              <Input value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} />
              <FieldHelp>Saved against each employee&apos;s salary history.</FieldHelp>
            </div>

            {bulkPreview.length > 0 && (
              <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Old Gross</TableHead>
                      <TableHead>New Gross</TableHead>
                      <TableHead>New Cost to company</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bulkPreview.map((p) => (
                      <TableRow key={p.employeeId}>
                        <TableCell className="text-xs font-medium">{p.fullName}</TableCell>
                        <TableCell className="text-xs">{formatINR(p.oldGross)}</TableCell>
                        <TableCell className="text-xs font-bold text-emerald-700">
                          {formatINR(p.newGross)}
                        </TableCell>
                        <TableCell className="text-xs">{formatINR(p.newCtc)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => runBulkRevision(false)} disabled={busy}>
                Preview
              </Button>
              <Button
                type="button"
                disabled={busy || bulkPreview.length === 0}
                onClick={() => runBulkRevision(true)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                Apply to {bulkPreview.length} Employees
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Tax Declarations Verification Modal */}
      <Dialog open={declModalOpen} onOpenChange={setDeclModalOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Employee Tax Declarations (FY {workspace.fyYear})</DialogTitle>
            <DialogDescription>
              Old Tax Regime only applies when an employee has a Verified declaration here.
            </DialogDescription>
          </DialogHeader>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Regime</TableHead>
                  <TableHead>80C / 80D</TableHead>
                  <TableHead>HRA / Home Loan</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {declarations.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-6 text-xs text-slate-500">
                      No tax declarations submitted yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  declarations.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="text-xs font-semibold">
                        {d.employee.fullName} ({d.employee.empCode})
                      </TableCell>
                      <TableCell className="text-xs">{d.taxRegime}</TableCell>
                      <TableCell className="text-xs">
                        {formatINR(d.section80C)} / {formatINR(d.section80D)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {formatINR(d.hraRentPaid)} / {formatINR(d.homeLoanInterest)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={d.status === "VERIFIED" ? "info" : "outline"}>{d.status}</Badge>
                      </TableCell>
                      <TableCell className="space-x-1">
                        {canEdit && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs text-emerald-700"
                              onClick={() => void verifyDecl(d.id, "VERIFIED")}
                            >
                              Verify
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs text-red-600"
                              onClick={() => void verifyDecl(d.id, "REJECTED")}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ============================================================================
 * READ-ONLY STANDARD RULES VIEW (Super Admin Edit + Reason + History)
 * ============================================================================ */

export function StandardRulesView({
  workspace,
  onClose,
  onReload,
}: {
  workspace: PayrollWorkspacePayload;
  onClose: () => void;
  onReload: () => Promise<void>;
}) {
  const rules = workspace.standardRules ?? DEFAULT_STANDARD_PAYROLL_RULES;
  const history = workspace.standardRuleHistory ?? [];
  const isSuperAdmin = workspace.permissions.isSuperAdmin;

  const [editOpen, setEditOpen] = useState(false);
  const [effFrom, setEffFrom] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [pfCeilingFromSep17, setPfCeilingFromSep17] = useState(String(rules.pfCeilingFromSep17));
  const [pfCeilingBeforeSep17, setPfCeilingBeforeSep17] = useState(String(rules.pfCeilingBeforeSep17));
  const [pfEdliPct, setPfEdliPct] = useState(String(rules.pfEdliPercent));
  const [pfAdminPct, setPfAdminPct] = useState(String(rules.pfAdminPercent));
  const [esiCeiling, setEsiCeiling] = useState(String(rules.esiWageCeiling));
  const [minBasicPct, setMinBasicPct] = useState(String(rules.minBasicPercent));
  const [defaultBasicPct, setDefaultBasicPct] = useState(String(rules.defaultBasicPercent));
  const [defaultHraPct, setDefaultHraPct] = useState(String(rules.defaultHraPercentOfBasic));
  const [busy, setBusy] = useState(false);

  async function saveStandardRuleRevision(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      toast.error("Please enter a reason for changing Standard Rules.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "STANDARD_RULES",
          effectiveFrom: effFrom,
          reason: reason.trim(),
          rules: {
            pfCeilingBeforeSep17: Number(pfCeilingBeforeSep17),
            pfCeilingFromSep17: Number(pfCeilingFromSep17),
            pfEdliPercent: Number(pfEdliPct),
            pfAdminPercent: Number(pfAdminPct),
            esiWageCeiling: Number(esiCeiling),
            defaultBasicPercent: Number(defaultBasicPct),
            defaultHraPercentOfBasic: Number(defaultHraPct),
            minBasicPercent: Number(minBasicPct),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to update Standard Rules");
        return;
      }
      toast.success("Standard Rule version saved (past months remain reproducible)");
      setEditOpen(false);
      setReason("");
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <BookOpenCheck className="h-4 w-4 text-blue-600" />
            Standard Rules (Company &amp; Statutory Defaults)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Fixed by law and company policy so HR never has to re-enter rates each month.{" "}
            <strong className="text-amber-700">Verify these rates with your CA.</strong>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isSuperAdmin && (
            <Button type="button" size="sm" variant="outline" onClick={() => setEditOpen(true)}>
              <Edit3 className="h-3.5 w-3.5" /> Edit
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </Button>
        </div>
      </div>

      {/* Plain Read-Only Rule Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <Card>
          <CardHeader className="pb-1.5">
            <CardTitle className="text-sm">1. Paid Days &amp; Default Salary Split</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-slate-600">
            <p>
              <strong>Paid Days:</strong> Days in month minus LOP days (pulled from approved Leave and Attendance).
            </p>
            <p>
              <strong>Default Split:</strong> Basic {rules.defaultBasicPercent}% of Gross, HRA{" "}
              {rules.defaultHraPercentOfBasic}% of Basic, Special Allowance = remaining balance.
            </p>
            <p>
              <strong>Minimum Basic Check:</strong> Flags structures below {rules.minBasicPercent}% Basic in Check step.
            </p>
            <p>
              <strong>Rounding:</strong> Nearest Rupee (ESI rounded up to next rupee).
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1.5">
            <CardTitle className="text-sm">2. Provident Fund (PF &amp; EDLI)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-slate-600">
            <p>
              <strong>Employee &amp; Employer:</strong> {rules.pfEmployeePercent}% employee, {rules.pfEmployerPercent}% employer on PF wages (Basic).
            </p>
            <p>
              <strong>Employer Split:</strong> {rules.pfEpfPercent}% EPF + {rules.pfEpsPercent}% EPS.
            </p>
            <p>
              <strong>Wage Ceiling:</strong> {formatINR(rules.pfCeilingFromSep17)} effective 17 Sep 2026 (
              {formatINR(rules.pfCeilingBeforeSep17)} before; Sep 2026 calculated as a split month).
            </p>
            <p>
              <strong>EDLI &amp; Admin Charges:</strong> {rules.pfEdliPercent}% EDLI + {rules.pfAdminPercent}% admin charges included in Cost to company.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1.5">
            <CardTitle className="text-sm">3. ESI &amp; Gujarat Professional Tax</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-slate-600">
            <p>
              <strong>ESI Rates:</strong> Employee {rules.esiEmployeePercent}% &amp; Employer {rules.esiEmployerPercent}% of Gross when Gross is {formatINR(rules.esiWageCeiling)} or less.
            </p>
            <p>
              <strong>Contribution Period:</strong> Apr&ndash;Sep &amp; Oct&ndash;Mar continuation rule preserved automatically.
            </p>
            <p>
              <strong>Gujarat PT Slabs:</strong> Up to ₹12,000 = ₹0 &bull; Above ₹12,000 = ₹200/month.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1.5">
            <CardTitle className="text-sm">4. Overtime &amp; TDS (Sec 192)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-slate-600">
            <p>
              <strong>Overtime Formula:</strong> Approved hours only, Hourly rate = Monthly Gross / {rules.overtimeDivisorDays} / {rules.overtimeDivisorHours} &times; {rules.overtimeMultiplier}x (for overtime-eligible employees).
            </p>
            <p>
              <strong>TDS Default:</strong> New Tax Regime (Standard Deduction {formatINR(rules.tdsStandardDeductionNew)}, 87A rebate up to {formatINR(rules.tdsRebateLimitNew)}, {rules.tdsCessPercent}% cess). Monthly TDS = remaining annual tax / remaining months.
            </p>
            <p>
              <strong>Old Regime:</strong> Used only when the employee has a Verified tax declaration.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Change History */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Clock className="h-4 w-4 text-slate-600" />
            Standard Rules Change History (Non-Destructive Versions)
          </CardTitle>
          <CardDescription className="text-xs">
            Previous rule versions are preserved permanently so locked and past months always reproduce exact totals.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Effective From</TableHead>
                <TableHead>PF Cap (From 17 Sep 26)</TableHead>
                <TableHead>ESI Cap / Min Basic %</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Changed By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-5 text-xs text-slate-500">
                    Using baseline system Standard Rules (no custom revisions saved yet).
                  </TableCell>
                </TableRow>
              ) : (
                history.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell className="text-xs font-semibold">{formatDateIN(v.effectiveFrom)}</TableCell>
                    <TableCell className="text-xs">
                      {formatINR(v.rules.pfCeilingFromSep17)} (prior {formatINR(v.rules.pfCeilingBeforeSep17)})
                    </TableCell>
                    <TableCell className="text-xs">
                      ESI {formatINR(v.rules.esiWageCeiling)} &bull; Min Basic {v.rules.minBasicPercent}%
                    </TableCell>
                    <TableCell className="text-xs text-slate-700">{v.reason}</TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {v.actorName} ({formatDateTimeIN(v.changedAt)})
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Super Admin Edit Standard Rules Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Standard Rules (Super Admin Only)</DialogTitle>
            <DialogDescription>
              Creates a new effective-dated rule snapshot without overwriting past months.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveStandardRuleRevision} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label>Effective From</Label>
                <Input type="date" value={effFrom} onChange={(e) => setEffFrom(e.target.value)} required />
                <FieldHelp>Date from which the updated rule applies.</FieldHelp>
              </div>
              <div>
                <Label>Minimum Basic % Check</Label>
                <Input type="number" min={10} max={90} value={minBasicPct} onChange={(e) => setMinBasicPct(e.target.value)} required />
                <FieldHelp>Flags structures with Basic % below this threshold.</FieldHelp>
              </div>
              <div>
                <Label>PF Cap Before 17 Sep 2026</Label>
                <Input type="number" value={pfCeilingBeforeSep17} onChange={(e) => setPfCeilingBeforeSep17(e.target.value)} required />
                <FieldHelp>Historical EPF wage cap (default ₹15,000).</FieldHelp>
              </div>
              <div>
                <Label>PF Cap From 17 Sep 2026</Label>
                <Input type="number" value={pfCeilingFromSep17} onChange={(e) => setPfCeilingFromSep17(e.target.value)} required />
                <FieldHelp>Current EPF wage ceiling (default ₹25,000).</FieldHelp>
              </div>
              <div>
                <Label>PF EDLI % / Admin %</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  <Input type="number" step="0.1" value={pfEdliPct} onChange={(e) => setPfEdliPct(e.target.value)} aria-label="EDLI %" />
                  <Input type="number" step="0.1" value={pfAdminPct} onChange={(e) => setPfAdminPct(e.target.value)} aria-label="Admin %" />
                </div>
                <FieldHelp>Added to Cost to company (default 0.5% / 0.5%).</FieldHelp>
              </div>
              <div>
                <Label>ESI Wage Ceiling</Label>
                <Input type="number" value={esiCeiling} onChange={(e) => setEsiCeiling(e.target.value)} required />
                <FieldHelp>Gross limit for ESI eligibility (default ₹21,000).</FieldHelp>
              </div>
              <div>
                <Label>Default Basic % of Gross</Label>
                <Input type="number" min={10} max={90} value={defaultBasicPct} onChange={(e) => setDefaultBasicPct(e.target.value)} required />
                <FieldHelp>Auto-fill split % (default 50%).</FieldHelp>
              </div>
              <div>
                <Label>Default HRA % of Basic</Label>
                <Input type="number" min={0} max={100} value={defaultHraPct} onChange={(e) => setDefaultHraPct(e.target.value)} required />
                <FieldHelp>Auto-fill HRA % (default 40% of Basic).</FieldHelp>
              </div>
            </div>
            <div>
              <Label>Reason for Change (Required)</Label>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Updated per EPFO Gazette notification & CA review"
                required
              />
              <FieldHelp>Logged in change history &amp; audit trail.</FieldHelp>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Save Rule Version
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ============================================================================
 * PER-MONTH MODALS FOR MONTHLY PAYROLL: LOANS & ONE-TIME ADDITIONS
 * ============================================================================ */

export function MonthlyLoansDialog({
  open,
  onOpenChange,
  workspace,
  onReload,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  workspace: PayrollWorkspacePayload;
  onReload: () => Promise<void>;
}) {
  const loans = workspace.loans ?? [];
  const employees = workspace.employeeStructures ?? [];
  const canEdit = workspace.permissions.isHrAdmin;

  const [empId, setEmpId] = useState(employees[0]?.employeeId || "");
  const [type, setType] = useState<"LOAN" | "ADVANCE">("LOAN");
  const [amount, setAmount] = useState("20000");
  const [emi, setEmi] = useState("4000");
  const [startMonth, setStartMonth] = useState(String(workspace.month));
  const [startYear, setStartYear] = useState(String(workspace.year));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function issueLoan(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll/loans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE",
          employeeId: empId || employees[0]?.employeeId,
          type,
          amount: Number(amount),
          monthlyEmi: Number(emi),
          startMonth: Number(startMonth),
          startYear: Number(startYear),
          reason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Unable to issue loan/advance");
        return;
      }
      toast.success("Loan / Advance issued & queued for EMI deduction");
      setReason("");
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  async function skipEmi(loanId: string) {
    const res = await fetch("/api/hrm/payroll/loans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "SKIP_EMI",
        loanId,
        month: workspace.month,
        year: workspace.year,
        reason: `Skipped EMI for ${workspace.month}/${workspace.year}`,
      }),
    });
    if (res.ok) {
      toast.success("EMI skipped for this month");
      await onReload();
    } else {
      toast.error("Failed to skip EMI");
    }
  }

  async function forecloseLoan(id: string) {
    const res = await fetch("/api/hrm/payroll/loans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "FORECLOSE",
        id,
        reason: "Settled / foreclosed by HR",
      }),
    });
    if (res.ok) {
      toast.success("Loan / Advance foreclosed");
      await onReload();
    } else {
      toast.error("Failed to foreclose loan");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Banknote className="h-4 w-4 text-blue-600" />
            Loans &amp; Advances
          </DialogTitle>
          <DialogDescription>
            Issue a new loan or salary advance, or Skip / Foreclose an active EMI before calculating payroll.
          </DialogDescription>
        </DialogHeader>

        {canEdit && (
          <form onSubmit={issueLoan} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 text-xs">
            <p className="font-bold text-slate-900">Issue Loan or Advance</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <Label>Employee</Label>
                <Select value={empId} onChange={(e) => setEmpId(e.target.value)}>
                  {employees.map((em) => (
                    <option key={em.employeeId} value={em.employeeId}>
                      {em.fullName} ({em.empCode})
                    </option>
                  ))}
                </Select>
                <FieldHelp>Select employee receiving the loan/advance.</FieldHelp>
              </div>
              <div>
                <Label>Type</Label>
                <Select value={type} onChange={(e) => setType(e.target.value as "LOAN" | "ADVANCE")}>
                  <option value="LOAN">Employee Loan</option>
                  <option value="ADVANCE">Salary Advance</option>
                </Select>
                <FieldHelp>Recovered monthly as EMI deduction.</FieldHelp>
              </div>
              <div>
                <Label>Total Amount (INR)</Label>
                <Input type="number" min={100} value={amount} onChange={(e) => setAmount(e.target.value)} className="bg-white" required />
                <FieldHelp>Principal disbursed to employee.</FieldHelp>
              </div>
              <div>
                <Label>Monthly EMI (INR)</Label>
                <Input type="number" min={100} value={emi} onChange={(e) => setEmi(e.target.value)} className="bg-white" required />
                <FieldHelp>Deducted each month until repaid.</FieldHelp>
              </div>
              <div>
                <Label>Start Month / Year</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  <Input type="number" min={1} max={12} value={startMonth} onChange={(e) => setStartMonth(e.target.value)} className="bg-white" />
                  <Input type="number" min={2024} max={2030} value={startYear} onChange={(e) => setStartYear(e.target.value)} className="bg-white" />
                </div>
                <FieldHelp>First payroll month to start deducting.</FieldHelp>
              </div>
              <div>
                <Label>Reason</Label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Medical / Family emergency" className="bg-white" required />
                <FieldHelp>Recorded in employee loan ledger.</FieldHelp>
              </div>
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              <Plus className="h-3.5 w-3.5" /> Add Loan / Advance
            </Button>
          </form>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Principal</TableHead>
                <TableHead>Monthly EMI</TableHead>
                <TableHead>Balance</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loans.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-5 text-xs text-slate-500">
                    No active loans or advances.
                  </TableCell>
                </TableRow>
              ) : (
                loans.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs font-semibold">
                      {l.employee.fullName} ({l.employee.empCode})
                      <span className="block text-[10px] font-normal text-slate-500">
                        {l.type} &bull; Start {l.startMonth}/{l.startYear}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs">{formatINR(l.amount)}</TableCell>
                    <TableCell className="text-xs font-semibold">{formatINR(l.monthlyEmi)}</TableCell>
                    <TableCell className="text-xs font-bold text-amber-700">
                      {formatINR(l.remainingAmount)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{l.status}</Badge>
                    </TableCell>
                    <TableCell className="space-x-1">
                      {canEdit && l.status === "ACTIVE" && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() => void skipEmi(l.id)}
                          >
                            Skip
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs text-red-600"
                            onClick={() => void forecloseLoan(l.id)}
                          >
                            Foreclose
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function MonthlyAdditionsDialog({
  open,
  onOpenChange,
  workspace,
  onReload,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  workspace: PayrollWorkspacePayload;
  onReload: () => Promise<void>;
}) {
  const incentives = workspace.incentives ?? [];
  const employees = workspace.employeeStructures ?? [];
  const canEdit = workspace.permissions.isHrAdmin;

  const [empId, setEmpId] = useState(employees[0]?.employeeId || "");
  const [category, setCategory] = useState<"BONUS" | "SALES_INCENTIVE" | "PERFORMANCE_BONUS" | "FESTIVAL_BONUS">("BONUS");
  const [amount, setAmount] = useState("5000");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);

  async function syncCrm() {
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll/incentives", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SYNC_CRM",
          month: workspace.month,
          year: workspace.year,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "CRM incentive sync failed");
        return;
      }
      toast.success(`Synced ${data.syncedCount} CRM sales incentives (${formatINR(data.totalIncentive)})`);
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  async function addEntry(e: React.FormEvent) {
    e.preventDefault();
    if (desc.trim().length < 3) {
      toast.error("Please provide a short reason for this addition.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll/incentives", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE",
          employeeId: empId || employees[0]?.employeeId,
          month: workspace.month,
          year: workspace.year,
          category,
          amount: Number(amount),
          description: desc.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to add one-time addition");
        return;
      }
      toast.success("One-time addition saved for this month");
      setDesc("");
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-600" />
            Incentives, Bonus &amp; One-time Additions ({workspace.month}/{workspace.year})
          </DialogTitle>
          <DialogDescription>
            Add one-time incentives, bonuses, or arrears, or sync confirmed CRM sales order incentives for this month.
          </DialogDescription>
        </DialogHeader>

        {canEdit && (
          <form onSubmit={addEntry} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-slate-900">Add One-time Incentive / Bonus</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void syncCrm()} disabled={busy}>
                <RefreshCw className="h-3.5 w-3.5" /> Sync CRM Incentives
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <Label>Employee</Label>
                <Select value={empId} onChange={(e) => setEmpId(e.target.value)}>
                  {employees.map((em) => (
                    <option key={em.employeeId} value={em.employeeId}>
                      {em.fullName} ({em.empCode})
                    </option>
                  ))}
                </Select>
                <FieldHelp>Included in Gross earnings on Calculate.</FieldHelp>
              </div>
              <div>
                <Label>Type</Label>
                <Select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as typeof category)}
                >
                  <option value="BONUS">One-time Bonus</option>
                  <option value="SALES_INCENTIVE">Sales Incentive</option>
                  <option value="PERFORMANCE_BONUS">Performance Bonus</option>
                  <option value="FESTIVAL_BONUS">Festival / Arrears Bonus</option>
                </Select>
                <FieldHelp>Tagged on the payslip as Incentive / Bonus.</FieldHelp>
              </div>
              <div>
                <Label>Amount (INR)</Label>
                <Input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} className="bg-white" required />
                <FieldHelp>Gross rupee amount added to this month.</FieldHelp>
              </div>
            </div>
            <div>
              <Label>Reason (Required)</Label>
              <Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Monthly dispatch target bonus / arrears" className="bg-white" required />
              <FieldHelp>Shown in payroll breakdown &amp; audit trail.</FieldHelp>
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              <Plus className="h-3.5 w-3.5" /> Save Addition
            </Button>
          </form>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Month</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {incentives.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-5 text-xs text-slate-500">
                    No incentive or bonus entries recorded yet.
                  </TableCell>
                </TableRow>
              ) : (
                incentives.map((inc) => (
                  <TableRow key={inc.id}>
                    <TableCell className="text-xs font-semibold">{inc.employee.fullName}</TableCell>
                    <TableCell className="text-xs">{inc.month}/{inc.year}</TableCell>
                    <TableCell className="text-xs">{inc.category}</TableCell>
                    <TableCell className="text-xs font-bold text-emerald-700">
                      {formatINR(inc.amount)}
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">{inc.description}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * EMPLOYEE SELF-SERVICE VIEW (Employee sees own payslips only)
 * ============================================================================ */

export function MyPayslipsAndDeclarationsView({
  workspace,
  onReload,
}: {
  workspace: PayrollWorkspacePayload;
  onReload: () => Promise<void>;
}) {
  const my = workspace.myPayroll;
  const decl = my?.taxDeclaration;

  const [regime, setRegime] = useState<"NEW" | "OLD">(
    (decl?.taxRegime as "NEW" | "OLD") || "NEW"
  );
  const [sec80C, setSec80C] = useState(String(decl?.section80C ?? 0));
  const [sec80D, setSec80D] = useState(String(decl?.section80D ?? 0));
  const [hraRent, setHraRent] = useState(String(decl?.hraRentPaid ?? 0));
  const [homeLoan, setHomeLoan] = useState(String(decl?.homeLoanInterest ?? 0));
  const [otherDed, setOtherDed] = useState(String(decl?.otherDeductions ?? 0));
  const [prevInc, setPrevInc] = useState(String(decl?.previousEmployerIncome ?? 0));
  const [prevTds, setPrevTds] = useState(String(decl?.previousEmployerTds ?? 0));
  const [saving, setSaving] = useState(false);

  if (!my || !my.employee) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-slate-600">
          No employee profile linked to your login.
        </CardContent>
      </Card>
    );
  }

  async function submitDeclaration(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/payroll/declarations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fyYear: workspace.fyYear,
          taxRegime: regime,
          section80C: Number(sec80C),
          section80D: Number(sec80D),
          hraRentPaid: Number(hraRent),
          homeLoanInterest: Number(homeLoan),
          otherDeductions: Number(otherDed),
          previousEmployerIncome: Number(prevInc),
          previousEmployerTds: Number(prevTds),
        }),
      });
      if (!res.ok) {
        toast.error("Failed to save tax declaration");
        return;
      }
      toast.success("FY tax declaration submitted for HR verification");
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  const currentStruct = my.structures[0];

  return (
    <div className="space-y-4">
      <div className="joy-stats">
        <div data-tone="sky">Gross · FY {workspace.fyYear}<strong>{formatINR(my.ytdTotals.gross)}</strong></div>
        <div data-tone="mint">Take-home this year<strong>{formatINR(my.ytdTotals.net)}</strong></div>
        <div data-tone="lilac">Deductions this year<p className="mt-2">PF {formatINR(my.ytdTotals.pf)} · TDS {formatINR(my.ytdTotals.tds)}</p></div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-blue-600" />
            My Released Payslips
          </CardTitle>
          <CardDescription className="text-xs">
            Download a PDF to see your pay and deductions for the month.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table className="joy-list">
            <TableHeader>
              <TableRow>
                <TableHead>Month</TableHead>
                <TableHead>Paid / LOP</TableHead>
                <TableHead>Gross</TableHead>
                <TableHead>Deductions</TableHead>
                <TableHead>Take-home</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Download</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {my.payslips.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-6 text-slate-500">
                    No approved/released payslips yet.
                  </TableCell>
                </TableRow>
              ) : (
                my.payslips.map((ps) => (
                  <TableRow key={ps.id}>
                    <TableCell className="text-xs font-semibold">
                      {ps.periodLabel} ({ps.runType})
                    </TableCell>
                    <TableCell className="text-xs">
                      {ps.workingDays - ps.lopDays}d paid / {ps.lopDays}d LOP
                    </TableCell>
                    <TableCell data-label="Gross" className="text-xs">{formatINR(ps.grossEarnings)}</TableCell>
                    <TableCell data-label="Deductions" className="text-xs">{formatINR(ps.totalDeductions)}</TableCell>
                    <TableCell data-label="Take-home" className="text-xs font-bold text-emerald-700">
                      {formatINR(ps.netPay)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{ps.isHeld ? "HELD" : ps.runStatus}</Badge>
                    </TableCell>
                    <TableCell>
                      <a
                        href={`/api/hrm/payroll/export?type=payslip&itemId=${ps.id}`}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-600 hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" /> PDF Payslip
                      </a>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Landmark className="h-4 w-4 text-slate-700" />
              Current Salary &amp; Bank Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {currentStruct ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded bg-slate-50 p-2">
                  <p className="text-slate-400">Basic</p>
                  <p className="font-bold">{formatINR(currentStruct.basic)}</p>
                </div>
                <div className="rounded bg-slate-50 p-2">
                  <p className="text-slate-400">HRA</p>
                  <p className="font-bold">{formatINR(currentStruct.hra)}</p>
                </div>
                <div className="rounded bg-slate-50 p-2">
                  <p className="text-slate-400">Gross Monthly</p>
                  <p className="font-bold text-slate-900">{formatINR(currentStruct.grossMonthly)}</p>
                </div>
                <div className="rounded bg-slate-50 p-2">
                  <p className="text-slate-400">Cost to company</p>
                  <p className="font-bold text-blue-700">{formatINR(currentStruct.ctcMonthly)}</p>
                </div>
              </div>
            ) : (
              <p className="text-slate-500">Salary structure pending HR setup.</p>
            )}
            <p className="text-slate-500 pt-1">
              Bank: <strong>{my.employee.bankName || "-"}</strong> ({my.employee.bankAccountNumber || "Not set"}) &bull; IFSC:{" "}
              <strong>{my.employee.bankIfsc || "-"}</strong>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-base flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Tax Declaration (FY {workspace.fyYear})
            </CardTitle>
            {decl && (
              <Badge variant={decl.status === "VERIFIED" ? "info" : "outline"}>{decl.status}</Badge>
            )}
          </CardHeader>
          <CardContent>
            <form onSubmit={submitDeclaration} className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label>Preferred Tax Regime</Label>
                  <Select value={regime} onChange={(e) => setRegime(e.target.value as "NEW" | "OLD")}>
                    <option value="NEW">New Regime (Default)</option>
                    <option value="OLD">Old Regime</option>
                  </Select>
                  <FieldHelp>New Regime has Section 87A rebate up to ₹12L; Old requires verification.</FieldHelp>
                </div>
                <div>
                  <Label>Sec 80C (PF / PPF / ELSS)</Label>
                  <Input type="number" value={sec80C} onChange={(e) => setSec80C(e.target.value)} />
                  <FieldHelp>Annual declared 80C investments (up to ₹1,50,000).</FieldHelp>
                </div>
                <div>
                  <Label>Sec 80D (Medical Insurance)</Label>
                  <Input type="number" value={sec80D} onChange={(e) => setSec80D(e.target.value)} />
                  <FieldHelp>Annual health insurance premium.</FieldHelp>
                </div>
                <div>
                  <Label>Annual HRA Rent Paid</Label>
                  <Input type="number" value={hraRent} onChange={(e) => setHraRent(e.target.value)} />
                  <FieldHelp>Annual rent paid for Old Regime exemption.</FieldHelp>
                </div>
                <div>
                  <Label>Home Loan Interest (Sec 24)</Label>
                  <Input type="number" value={homeLoan} onChange={(e) => setHomeLoan(e.target.value)} />
                  <FieldHelp>Annual housing loan interest paid.</FieldHelp>
                </div>
                <div>
                  <Label>Other Deductions</Label>
                  <Input type="number" value={otherDed} onChange={(e) => setOtherDed(e.target.value)} />
                  <FieldHelp>NPS / education loan deductions.</FieldHelp>
                </div>
                <div>
                  <Label>Previous Employer Income</Label>
                  <Input type="number" value={prevInc} onChange={(e) => setPrevInc(e.target.value)} />
                  <FieldHelp>Taxable income earned before joining this FY.</FieldHelp>
                </div>
                <div>
                  <Label>Previous Employer TDS</Label>
                  <Input type="number" value={prevTds} onChange={(e) => setPrevTds(e.target.value)} />
                  <FieldHelp>TDS already deducted by prior employer.</FieldHelp>
                </div>
              </div>
              <Button type="submit" size="sm" disabled={saving}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Submit Tax Declaration
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
