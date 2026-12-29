"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { EmployeeGroup, EmployeeStatus, EmploymentType, HrmRole } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export interface HrmMastersData {
  branches?: Array<{ id: string; name: string }>;
  departments: Array<{ id: string; name: string; code: string }>;
  directoryLocations?: Array<{ id: string; name: string; isActive: boolean }>;
  workLocations: Array<{ id: string; name: string; type: string; selfieRequired: boolean }>;
  shifts: Array<{ id: string; name: string; type: string }>;
  managers: Array<{ id: string; empCode: string; fullName: string; designation: string }>;
  unlinkedUsers: Array<{ id: string; name: string; email: string; role: string }>;
}

const STEPS = [
  "Personal & Contact",
  "Job & Location",
  "Bank & Salary",
  "Statutory & Consent",
];

export function AddEmployeeWizard({
  masters,
  onCreated,
}: {
  masters: HrmMastersData;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const blankForm = () => ({
    firstName: "",
    lastName: "",
    email: "",
    personalEmail: "",
    phone: "",
    dateOfBirth: "",
    gender: "",
    bloodGroup: "",
    currentAddress: "",
    emergencyContactName: "",
    emergencyContactRelation: "",
    emergencyContactPhone: "",
    empCode: "",
    userId: "",
    orgBranchId: "",
    departmentId: "",
    designation: "",
    grade: "",
    empGroup: "OFFICE" as EmployeeGroup,
    reportingManagerId: "",
    employmentType: "PERMANENT" as EmploymentType,
    workLocationId: "",
    shiftId: "",
    status: "ACTIVE" as EmployeeStatus,
    hrmRole: "EMPLOYEE" as HrmRole,
    joiningDate: new Date(Date.now()+330*60000).toISOString().slice(0, 10),
    probationEndDate: "",
    bankName: "",
    bankAccountNumber: "",
    bankIfsc: "",
    bankBranch: "",
    basicSalary: "" as number | "",
    hra: 0,
    conveyanceAllowance: 0,
    medicalAllowance: 0,
    specialAllowance: 0,
    pfApplicable: true,
    esiApplicable: false,
    ptApplicable: true,
    aadhaarNumber: "",
    panNumber: "",
    uanNumber: "",
    esicNumber: "",
    dpdpConsentGiven: false,
  });

  const [form, setForm] = useState(blankForm);

  const gross =
    Number(form.basicSalary || 0) +
    Number(form.hra || 0) +
    Number(form.conveyanceAllowance || 0) +
    Number(form.medicalAllowance || 0) +
    Number(form.specialAllowance || 0);

  const selectedLocation = masters.workLocations.find((w) => w.id === form.workLocationId);
  const selfieMandatory =
    selectedLocation?.selfieRequired || form.empGroup === "PLANT" || form.empGroup === "FIELD";

  function validateStep(): boolean {
    if (step === 0) {
      if (!form.firstName.trim() || !form.lastName.trim() || !form.email.trim() || !form.phone.trim()) {
        toast.error("Please fill First Name, Last Name, Work Email, and Phone.");
        return false;
      }
    }
    if (step === 0 && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ||
      !/^[+\d ()-]+$/.test(form.phone.trim()) || form.phone.replace(/\D/g,"").length < 8)) {
      toast.error("Enter a valid work email and phone number.");
      return false;
    }
    if (step === 2 && (form.basicSalary === "" || [form.basicSalary, form.hra, form.conveyanceAllowance,
      form.medicalAllowance, form.specialAllowance].some(value => !Number.isFinite(value) || Number(value) < 0))) {
      toast.error("Enter a basic salary and use non-negative amounts.");
      return false;
    }
    if (step === 1 && form.dateOfBirth && form.joiningDate && form.dateOfBirth >= form.joiningDate) {
      toast.error("Date of birth must be earlier than the joining date.");
      return false;
    }
    if (step === 1) {
      if (!form.departmentId || form.designation.trim().length < 2 || !form.workLocationId || !form.shiftId || !form.joiningDate) {
        toast.error("Please complete Department, Designation, Location, Shift, and Joining Date.");
        return false;
      }
    }
    return true;
  }

  async function createEmployee() {
    if (submitting || step !== STEPS.length - 1 || !validateStep()) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/hrm/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          email: form.email.trim(), phone: form.phone.trim(),
          userId: form.userId || null,
          reportingManagerId: form.reportingManagerId || null,
          probationEndDate: form.probationEndDate || null,
          dateOfBirth: form.dateOfBirth || null,
          esiApplicable: gross <= 21000 ? form.esiApplicable : false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const issues = data.issues?.fieldErrors ?? {};
        const field = Object.keys(issues)[0];
        toast.error(field ? field + " — " + issues[field][0] : data.error || "Failed to add employee");
        return;
      }
      toast.success(`Added ${data.employee.fullName} (${data.employee.empCode})`);
      setOpen(false);
      setStep(0);
      setForm(blankForm());
      onCreated();
    } catch {
      toast.error("Could not confirm creation. Refresh the directory before retrying.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => {
      if (submitting) return;
      if (!next) { setStep(0); setForm(blankForm()); }
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button variant="accent">
          <Plus className="h-4 w-4" /> Add Employee
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Onboard New Employee</DialogTitle>
          <DialogDescription>
            Step {step + 1} of {STEPS.length}: {STEPS[step]}
          </DialogDescription>
        </DialogHeader>

        {/* Stepper */}
        <div className="grid grid-cols-4 gap-2">
          {STEPS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => idx <= step && setStep(idx)}
              className={`rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition-colors ${
                idx === step
                  ? "border-amber-500 bg-amber-50 text-amber-800"
                  : idx < step
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 cursor-pointer"
                  : "border-slate-200 bg-slate-50 text-slate-400"
              }`}
            >
              {idx + 1}. {label}
            </button>
          ))}
        </div>

        <form onSubmit={event => event.preventDefault()} className="space-y-4">
          {step === 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>First Name *</Label>
                <Input
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                  placeholder="e.g. Aarav"
                />
              </div>
              <div className="space-y-1">
                <Label>Last Name *</Label>
                <Input
                  value={form.lastName}
                  onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                  placeholder="e.g. Patel"
                />
              </div>
              <div className="space-y-1">
                <Label>Work Email *</Label>
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="aarav.p@joyousindustries.in"
                />
              </div>
              <div className="space-y-1">
                <Label>Phone *</Label>
                <Input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+91-9825012345"
                />
              </div>
              <div className="space-y-1">
                <Label>Date of Birth</Label>
                <Input
                  type="date"
                  value={form.dateOfBirth}
                  onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Gender</Label>
                  <Select
                    value={form.gender}
                    onChange={(e) => setForm({ ...form, gender: e.target.value })}
                  >
                    <option value="">Unspecified</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Blood Group</Label>
                  <Input
                    value={form.bloodGroup}
                    onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Current Address</Label>
                <Textarea
                  rows={2}
                  value={form.currentAddress}
                  onChange={(e) => setForm({ ...form, currentAddress: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Emergency Contact Name</Label>
                <Input
                  value={form.emergencyContactName}
                  onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Emergency Phone</Label>
                <Input
                  value={form.emergencyContactPhone}
                  onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })}
                />
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Employee Code (optional)</Label>
                <Input
                  value={form.empCode}
                  onChange={(e) => setForm({ ...form, empCode: e.target.value })}
                  placeholder="Auto-generated if blank"
                />
              </div>
              <div className="space-y-1">
                <Label>Department *</Label>
                <Select
                  value={form.departmentId}
                  onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                >
                  <option value="">Select department</option>
                  {masters.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
                  <Label>Organizational branch</Label>
                  <Select value={form.orgBranchId} onChange={e => setForm({ ...form, orgBranchId: e.target.value })}>
                    <option value="">Unassigned</option>
                    {masters.branches?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </Select>
              </div>
              <div className="space-y-1">
                <Label>Designation *</Label>
                <Input
                  value={form.designation}
                  onChange={(e) => setForm({ ...form, designation: e.target.value })}
                  placeholder="e.g. QC Chemist"
                />
              </div>
              <div className="space-y-1">
                <Label>Employee Group</Label>
                <Select
                  value={form.empGroup}
                  onChange={(e) => setForm({ ...form, empGroup: e.target.value as EmployeeGroup })}
                >
                  <option value="OFFICE">Office</option>
                  <option value="PLANT">Plant</option>
                  <option value="FIELD">Field</option>
                  <option value="ACCOUNTS">Accounts</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Work Location *</Label>
                <Select
                  value={form.workLocationId}
                  onChange={(e) => setForm({ ...form, workLocationId: e.target.value })}
                >
                  <option value="">Select work location</option>
                  {masters.workLocations.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Shift *</Label>
                <Select
                  value={form.shiftId}
                  onChange={(e) => setForm({ ...form, shiftId: e.target.value })}
                >
                  <option value="">Select shift</option>
                  {masters.shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Reporting Manager</Label>
                <Select
                  value={form.reportingManagerId}
                  onChange={(e) => setForm({ ...form, reportingManagerId: e.target.value })}
                >
                  <option value="">None (Top Level)</option>
                  {masters.managers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName} ({m.empCode})
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Employment Type</Label>
                <Select
                  value={form.employmentType}
                  onChange={(e) =>
                    setForm({ ...form, employmentType: e.target.value as EmploymentType })
                  }
                >
                  <option value="PERMANENT">Permanent</option>
                  <option value="CONTRACT">Contract</option>
                  <option value="TRAINEE">Trainee</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>HRM Role</Label>
                <Select
                  value={form.hrmRole}
                  onChange={(e) => setForm({ ...form, hrmRole: e.target.value as HrmRole })}
                >
                  <option value="EMPLOYEE">Employee</option>
                  <option value="MANAGER">Manager</option>
                  <option value="ACCOUNTANT">Accountant</option>
                  <option value="HR_ADMIN">HR Admin</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Joining Date *</Label>
                <Input
                  type="date"
                  value={form.joiningDate}
                  onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Link Existing App User (Optional)</Label>
                <Select
                  value={form.userId}
                  onChange={(e) => setForm({ ...form, userId: e.target.value })}
                >
                  <option value="">Not linked</option>
                  {masters.unlinkedUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email} - {u.role})
                    </option>
                  ))}
                </Select>
              </div>
              {selfieMandatory && (
                <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Check-in selfie will be required for this employee (Plant / Field policy).
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Bank Name</Label>
                  <Input
                    value={form.bankName}
                    onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Bank Account Number</Label>
                  <Input
                    value={form.bankAccountNumber}
                    onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>IFSC Code</Label>
                  <Input
                    value={form.bankIfsc}
                    onChange={(e) => setForm({ ...form, bankIfsc: e.target.value.toUpperCase() })}
                    placeholder="HDFC0000124"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Bank branch</Label>
                  <Input
                    value={form.bankBranch}
                    onChange={(e) => setForm({ ...form, bankBranch: e.target.value })}
                  />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Monthly Compensation Breakdown (INR)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label>Basic</Label>
                    <Input
                      type="number"
                      aria-label="Basic salary" min={0} step="0.01" required value={form.basicSalary}
                      onChange={(e) => setForm({ ...form, basicSalary: e.target.value === "" ? "" : Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>HRA</Label>
                    <Input
                      type="number"
                      value={form.hra}
                      onChange={(e) => setForm({ ...form, hra: Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Conveyance</Label>
                    <Input
                      type="number"
                      value={form.conveyanceAllowance}
                      onChange={(e) =>
                        setForm({ ...form, conveyanceAllowance: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Medical</Label>
                    <Input
                      type="number"
                      value={form.medicalAllowance}
                      onChange={(e) =>
                        setForm({ ...form, medicalAllowance: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Special Allow.</Label>
                    <Input
                      type="number"
                      value={form.specialAllowance}
                      onChange={(e) =>
                        setForm({ ...form, specialAllowance: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="rounded-lg bg-slate-900 text-white p-2.5 flex flex-col justify-center">
                    <span className="text-[11px] text-slate-300">Monthly Gross</span>
                    <span className="text-base font-bold text-amber-400">
                      ₹{gross.toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Aadhaar Number</Label>
                  <Input
                    value={form.aadhaarNumber}
                    onChange={(e) => setForm({ ...form, aadhaarNumber: e.target.value })}
                    placeholder="12-digit Aadhaar"
                  />
                </div>
                <div className="space-y-1">
                  <Label>PAN Number</Label>
                  <Input
                    value={form.panNumber}
                    onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })}
                    placeholder="ABCDE1234F"
                  />
                </div>
                <div className="space-y-1">
                  <Label>EPF UAN</Label>
                  <Input
                    value={form.uanNumber}
                    onChange={(e) => setForm({ ...form, uanNumber: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>ESIC Number</Label>
                  <Input
                    value={form.esicNumber}
                    onChange={(e) => setForm({ ...form, esicNumber: e.target.value })}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
                <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  DPDP Act Location Privacy Notice &amp; Consent
                </div>
                <p className="text-xs text-emerald-800 leading-relaxed">
                  Joyous Industries records GPS coordinates at check-in, check-out and field visits.
                  Employees can separately enable shift sharing, including background GPS, battery
                  and cellular details on Android. They can stop sharing at any time.
                </p>
                <label className="flex items-center gap-2 text-xs font-medium text-emerald-950 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.dpdpConsentGiven}
                    onChange={(e) => setForm({ ...form, dpdpConsentGiven: e.target.checked })}
                    className="h-4 w-4 rounded border-emerald-400"
                  />
                  Employee has acknowledged and accepted location capture terms (DPDP-2026-v1)
                </label>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-100 pt-3">
            <Button
              type="button"
              variant="outline"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
            {step < STEPS.length - 1 ? (
              <Button
                type="button"
                variant="accent"
                key="next-step"
                onClick={() => validateStep() && setStep((s) => Math.min(STEPS.length - 1, s + 1))}
              >
                Next <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button key="create-employee" type="button" onClick={createEmployee} variant="accent" disabled={submitting}>
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                Create Employee
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
