"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  Briefcase,
  Download,
  Eye,
  EyeOff,
  FileText,
  History,
  Landmark,
  Loader2,
  Plus,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  User,
} from "lucide-react";
import {
  DocumentCategory,
  EmployeeGroup,
  EmployeeStatus,
  EmploymentEventType,
  EmploymentType,
  HrmRole,
} from "@prisma/client";
import { formatDateIN } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { HrmMastersData } from "@/components/hrm/add-employee-wizard";

export interface EmployeeProfileData {
  id: string;
  empCode: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  personalEmail: string | null;
  phone: string;
  dateOfBirth: string | null;
  gender: string | null;
  maritalStatus: string | null;
  bloodGroup: string | null;
  currentAddress: string | null;
  permanentAddress: string | null;
  emergencyContactName: string | null;
  emergencyContactRelation: string | null;
  emergencyContactPhone: string | null;
  aadhaarNumber: string | null;
  aadhaarMasked: boolean;
  panNumber: string | null;
  uanNumber: string | null;
  esicNumber: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankMasked: boolean;
  bankIfsc: string | null;
  bankBranch: string | null;
  departmentId: string | null;
  department: { id: string; name: string; code: string } | null;
  designation: string;
  grade: string | null;
  empGroup: EmployeeGroup;
  reportingManagerId: string | null;
  reportingManager: { id: string; empCode: string; fullName: string; designation: string } | null;
  employmentType: EmploymentType;
  workLocationId: string | null;
  workLocation: { id: string; name: string; type: string; selfieRequired: boolean } | null;
  shiftId: string | null;
  shift: { id: string; name: string; startTime: string; endTime: string } | null;
  status: EmployeeStatus;
  hrmRole: HrmRole;
  joiningDate: string;
  probationEndDate: string | null;
  exitDate: string | null;
  dpdpConsentGiven: boolean;
  dpdpConsentAt: string | null;
  documents: Array<{
    id: string;
    category: DocumentCategory;
    title: string;
    fileUrl: string;
    fileName: string;
    mimeType: string | null;
    createdAt: string;
  }>;
  history: Array<{
    id: string;
    eventType: EmploymentEventType;
    effectiveDate: string;
    fromValue: string | null;
    toValue: string | null;
    remarks: string | null;
  }>;
}

export interface ProfilePermissions {
  canEdit: boolean;
  canEditPersonal: boolean;
  canRevealAadhaar: boolean;
  canRevealBank: boolean;
}

const DOC_CATEGORIES: Record<DocumentCategory, string> = {
  AADHAAR: "Aadhaar Card",
  PAN: "PAN Card",
  CERTIFICATE: "Education / Certificate",
  OFFER_LETTER: "Offer Letter",
  EXPERIENCE_LETTER: "Experience Letter",
  OTHER: "Other Document",
};

export function RecordsTab({
  employee,
  permissions,
  masters,
  onReload,
  onRevealSensitive,
}: {
  employee: EmployeeProfileData;
  permissions: ProfilePermissions;
  masters: HrmMastersData;
  onReload: () => Promise<void>;
  onRevealSensitive: (reveal: boolean) => Promise<void>;
}) {
  const [editingPersonal, setEditingPersonal] = useState(false);
  const [editingJob, setEditingJob] = useState(false);
  const [editingBank, setEditingBank] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revealing, setRevealing] = useState(false);

  const [personalForm, setPersonalForm] = useState({
    firstName: employee.firstName,
    lastName: employee.lastName,
    phone: employee.phone,
    personalEmail: employee.personalEmail ?? "",
    dateOfBirth: employee.dateOfBirth ? employee.dateOfBirth.slice(0, 10) : "",
    gender: employee.gender ?? "",
    bloodGroup: employee.bloodGroup ?? "",
    currentAddress: employee.currentAddress ?? "",
    permanentAddress: employee.permanentAddress ?? "",
    emergencyContactName: employee.emergencyContactName ?? "",
    emergencyContactRelation: employee.emergencyContactRelation ?? "",
    emergencyContactPhone: employee.emergencyContactPhone ?? "",
  });

  const [jobForm, setJobForm] = useState({
    departmentId: employee.departmentId ?? "",
    designation: employee.designation,
    grade: employee.grade ?? "",
    empGroup: employee.empGroup,
    reportingManagerId: employee.reportingManagerId ?? "",
    employmentType: employee.employmentType,
    workLocationId: employee.workLocationId ?? "",
    shiftId: employee.shiftId ?? "",
    status: employee.status,
    hrmRole: employee.hrmRole,
    joiningDate: employee.joiningDate.slice(0, 10),
    probationEndDate: employee.probationEndDate ? employee.probationEndDate.slice(0, 10) : "",
  });

  const [bankForm, setBankForm] = useState({
    bankName: employee.bankName ?? "",
    bankAccountNumber: employee.bankMasked ? "" : employee.bankAccountNumber ?? "",
    bankIfsc: employee.bankIfsc ?? "",
    bankBranch: employee.bankBranch ?? "",
    aadhaarNumber: employee.aadhaarMasked ? "" : employee.aadhaarNumber ?? "",
    panNumber: employee.panNumber ?? "",
    uanNumber: employee.uanNumber ?? "",
    esicNumber: employee.esicNumber ?? "",
  });

  // Document upload
  const [docCategory, setDocCategory] = useState<DocumentCategory>("AADHAAR");
  const [docTitle, setDocTitle] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string; mime: string | null } | null>(
    null
  );

  // History modal
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyForm, setHistoryForm] = useState({
    eventType: "PROMOTION" as EmploymentEventType,
    effectiveDate: new Date().toISOString().slice(0, 10),
    fromValue: "",
    toValue: "",
    remarks: "",
  });

  async function savePatch(payload: Record<string, unknown>, onDone: () => void) {
    setSaving(true);
    try {
      const res = await fetch(`/api/hrm/employees/${employee.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Update failed");
        return;
      }
      toast.success("Employee record updated");
      onDone();
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  async function toggleReveal() {
    setRevealing(true);
    try {
      const next = employee.aadhaarMasked && employee.bankMasked;
      await onRevealSensitive(next);
      if (next) {
        toast.info("Sensitive fields unmasked (access recorded in audit log)");
      }
    } finally {
      setRevealing(false);
    }
  }

  async function handleDocUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!docFile || !docTitle.trim()) {
      toast.error("Provide document title and select a file.");
      return;
    }
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append("category", docCategory);
      fd.append("title", docTitle.trim());
      fd.append("file", docFile);
      const res = await fetch(`/api/hrm/employees/${employee.id}/documents`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Upload failed");
        return;
      }
      toast.success("Document uploaded");
      setDocTitle("");
      setDocFile(null);
      await onReload();
    } finally {
      setUploadingDoc(false);
    }
  }

  async function handleDeleteDoc(docId: string) {
    const res = await fetch(`/api/hrm/employees/${employee.id}/documents?docId=${docId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      toast.error("Failed to remove document");
      return;
    }
    toast.success("Document deleted");
    await onReload();
  }

  async function handleAddHistory(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/hrm/employees/${employee.id}/history`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(historyForm),
      });
      if (!res.ok) {
        toast.error("Failed to add timeline event");
        return;
      }
      toast.success("Timeline event recorded");
      setHistoryOpen(false);
      setHistoryForm({
        eventType: "PROMOTION",
        effectiveDate: new Date().toISOString().slice(0, 10),
        fromValue: "",
        toValue: "",
        remarks: "",
      });
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Personal & Contact Card */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-amber-600" />
              <CardTitle className="text-base">Personal &amp; Emergency Contact</CardTitle>
            </div>
            {permissions.canEditPersonal && !editingPersonal && (
              <Button size="sm" variant="outline" onClick={() => setEditingPersonal(true)}>
                Edit
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {editingPersonal ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  {permissions.canEdit && (
                    <>
                      <div className="space-y-1">
                        <Label>First Name</Label>
                        <Input
                          value={personalForm.firstName}
                          onChange={(e) =>
                            setPersonalForm({ ...personalForm, firstName: e.target.value })
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>Last Name</Label>
                        <Input
                          value={personalForm.lastName}
                          onChange={(e) =>
                            setPersonalForm({ ...personalForm, lastName: e.target.value })
                          }
                        />
                      </div>
                    </>
                  )}
                  <div className="space-y-1">
                    <Label>Phone</Label>
                    <Input
                      value={personalForm.phone}
                      onChange={(e) => setPersonalForm({ ...personalForm, phone: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Personal Email</Label>
                    <Input
                      value={personalForm.personalEmail}
                      onChange={(e) =>
                        setPersonalForm({ ...personalForm, personalEmail: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Blood Group</Label>
                    <Input
                      value={personalForm.bloodGroup}
                      onChange={(e) =>
                        setPersonalForm({ ...personalForm, bloodGroup: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Date of Birth</Label>
                    <Input
                      type="date"
                      value={personalForm.dateOfBirth}
                      onChange={(e) =>
                        setPersonalForm({ ...personalForm, dateOfBirth: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Current Address</Label>
                  <Textarea
                    rows={2}
                    value={personalForm.currentAddress}
                    onChange={(e) =>
                      setPersonalForm({ ...personalForm, currentAddress: e.target.value })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Emergency Contact</Label>
                    <Input
                      value={personalForm.emergencyContactName}
                      onChange={(e) =>
                        setPersonalForm({ ...personalForm, emergencyContactName: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Emergency Phone</Label>
                    <Input
                      value={personalForm.emergencyContactPhone}
                      onChange={(e) =>
                        setPersonalForm({ ...personalForm, emergencyContactPhone: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" onClick={() => setEditingPersonal(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="accent"
                    size="sm"
                    disabled={saving}
                    onClick={() => savePatch(personalForm, () => setEditingPersonal(false))}
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Save
                  </Button>
                </div>
              </div>
            ) : (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Work Email</dt>
                  <dd className="font-medium break-all">{employee.email}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Phone</dt>
                  <dd className="font-medium">{employee.phone}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Personal Email</dt>
                  <dd>{employee.personalEmail || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">DOB / Blood Group</dt>
                  <dd>
                    {formatDateIN(employee.dateOfBirth)} &bull; {employee.bloodGroup || "—"}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-xs text-slate-500">Current Address</dt>
                  <dd>{employee.currentAddress || "—"}</dd>
                </div>
                <div className="col-span-2 border-t border-slate-100 pt-2">
                  <dt className="text-xs text-slate-500">Emergency Contact</dt>
                  <dd className="font-medium">
                    {employee.emergencyContactName || "—"}{" "}
                    {employee.emergencyContactRelation
                      ? `(${employee.emergencyContactRelation})`
                      : ""}{" "}
                    {employee.emergencyContactPhone ? `• ${employee.emergencyContactPhone}` : ""}
                  </dd>
                </div>
              </dl>
            )}
          </CardContent>
        </Card>

        {/* Job Information Card */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-amber-600" />
              <CardTitle className="text-base">Job &amp; Reporting Details</CardTitle>
            </div>
            {permissions.canEdit && !editingJob && (
              <Button size="sm" variant="outline" onClick={() => setEditingJob(true)}>
                Edit
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {editingJob ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Department</Label>
                  <Select
                    value={jobForm.departmentId}
                    onChange={(e) => setJobForm({ ...jobForm, departmentId: e.target.value })}
                  >
                    {masters.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Designation</Label>
                  <Input
                    value={jobForm.designation}
                    onChange={(e) => setJobForm({ ...jobForm, designation: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Work Location</Label>
                  <Select
                    value={jobForm.workLocationId}
                    onChange={(e) => setJobForm({ ...jobForm, workLocationId: e.target.value })}
                  >
                    {masters.workLocations.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Shift</Label>
                  <Select
                    value={jobForm.shiftId}
                    onChange={(e) => setJobForm({ ...jobForm, shiftId: e.target.value })}
                  >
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
                    value={jobForm.reportingManagerId}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, reportingManagerId: e.target.value })
                    }
                  >
                    <option value="">Top Management</option>
                    {masters.managers
                      .filter((m) => m.id !== employee.id)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} ({m.empCode})
                        </option>
                      ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Employment Type</Label>
                  <Select
                    value={jobForm.employmentType}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, employmentType: e.target.value as EmploymentType })
                    }
                  >
                    <option value="PERMANENT">Permanent</option>
                    <option value="CONTRACT">Contract</option>
                    <option value="TRAINEE">Trainee</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Status</Label>
                  <Select
                    value={jobForm.status}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, status: e.target.value as EmployeeStatus })
                    }
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="ON_PROBATION">On Probation</option>
                    <option value="ON_LEAVE">On Leave</option>
                    <option value="NOTICE_PERIOD">Notice Period</option>
                    <option value="EXITED">Exited</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>HRM Role</Label>
                  <Select
                    value={jobForm.hrmRole}
                    onChange={(e) => setJobForm({ ...jobForm, hrmRole: e.target.value as HrmRole })}
                  >
                    <option value="EMPLOYEE">Employee</option>
                    <option value="MANAGER">Manager</option>
                    <option value="ACCOUNTANT">Accountant</option>
                    <option value="HR_ADMIN">HR Admin</option>
                  </Select>
                </div>
                <div className="col-span-2 flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" onClick={() => setEditingJob(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="accent"
                    size="sm"
                    disabled={saving}
                    onClick={() =>
                      savePatch(
                        {
                          ...jobForm,
                          reportingManagerId: jobForm.reportingManagerId || null,
                          probationEndDate: jobForm.probationEndDate || null,
                        },
                        () => setEditingJob(false)
                      )
                    }
                  >
                    Save Job Details
                  </Button>
                </div>
              </div>
            ) : (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Department</dt>
                  <dd className="font-medium">{employee.department?.name ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Designation / Grade</dt>
                  <dd className="font-medium">
                    {employee.designation} {employee.grade ? `(${employee.grade})` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Work Location</dt>
                  <dd>{employee.workLocation?.name ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Shift</dt>
                  <dd>
                    {employee.shift
                      ? `${employee.shift.name} (${employee.shift.startTime}–${employee.shift.endTime})`
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Employment Type</dt>
                  <dd>
                    {employee.employmentType} &bull; Group: {employee.empGroup}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Reporting Manager</dt>
                  <dd>{employee.reportingManager?.fullName ?? "Top Management"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Joining Date</dt>
                  <dd>{formatDateIN(employee.joiningDate)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">DPDP Location Consent</dt>
                  <dd>
                    {employee.dpdpConsentGiven ? (
                      <Badge variant="success">Granted ({formatDateIN(employee.dpdpConsentAt)})</Badge>
                    ) : (
                      <Badge variant="warning">Pending</Badge>
                    )}
                  </dd>
                </div>
              </dl>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Bank & Statutory Masked Card */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 space-y-0">
          <div className="flex items-center gap-2">
            <Landmark className="h-4 w-4 text-amber-600" />
            <div>
              <CardTitle className="text-base">Bank &amp; Statutory Details</CardTitle>
              <CardDescription className="text-xs">
                Aadhaar and Bank Account numbers are masked by role. Unmasking is recorded in the audit log.
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {(permissions.canRevealAadhaar || permissions.canRevealBank) && (
              <Button size="sm" variant="outline" onClick={toggleReveal} disabled={revealing}>
                {employee.aadhaarMasked && employee.bankMasked ? (
                  <>
                    <Eye className="h-3.5 w-3.5" /> Reveal Sensitive
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3.5 w-3.5" /> Mask
                  </>
                )}
              </Button>
            )}
            {permissions.canEdit && !editingBank && (
              <Button size="sm" variant="outline" onClick={() => setEditingBank(true)}>
                Edit
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {editingBank ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label>Bank Name</Label>
                <Input
                  value={bankForm.bankName}
                  onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Account Number (blank keeps existing)</Label>
                <Input
                  value={bankForm.bankAccountNumber}
                  onChange={(e) => setBankForm({ ...bankForm, bankAccountNumber: e.target.value })}
                  placeholder="Enter new account #"
                />
              </div>
              <div className="space-y-1">
                <Label>IFSC</Label>
                <Input
                  value={bankForm.bankIfsc}
                  onChange={(e) => setBankForm({ ...bankForm, bankIfsc: e.target.value.toUpperCase() })}
                />
              </div>
              <div className="space-y-1">
                <Label>Branch</Label>
                <Input
                  value={bankForm.bankBranch}
                  onChange={(e) => setBankForm({ ...bankForm, bankBranch: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Aadhaar (blank keeps existing)</Label>
                <Input
                  value={bankForm.aadhaarNumber}
                  onChange={(e) => setBankForm({ ...bankForm, aadhaarNumber: e.target.value })}
                  placeholder="12-digit Aadhaar"
                />
              </div>
              <div className="space-y-1">
                <Label>PAN</Label>
                <Input
                  value={bankForm.panNumber}
                  onChange={(e) => setBankForm({ ...bankForm, panNumber: e.target.value.toUpperCase() })}
                />
              </div>
              <div className="space-y-1">
                <Label>EPF UAN</Label>
                <Input
                  value={bankForm.uanNumber}
                  onChange={(e) => setBankForm({ ...bankForm, uanNumber: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>ESIC Number</Label>
                <Input
                  value={bankForm.esicNumber}
                  onChange={(e) => setBankForm({ ...bankForm, esicNumber: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setEditingBank(false)}>
                  Cancel
                </Button>
                <Button
                  variant="accent"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    const payload: Record<string, unknown> = {
                      bankName: bankForm.bankName,
                      bankIfsc: bankForm.bankIfsc,
                      bankBranch: bankForm.bankBranch,
                      panNumber: bankForm.panNumber,
                      uanNumber: bankForm.uanNumber,
                      esicNumber: bankForm.esicNumber,
                    };
                    if (bankForm.bankAccountNumber.trim()) {
                      payload.bankAccountNumber = bankForm.bankAccountNumber.trim();
                    }
                    if (bankForm.aadhaarNumber.trim()) {
                      payload.aadhaarNumber = bankForm.aadhaarNumber.trim();
                    }
                    savePatch(payload, () => setEditingBank(false));
                  }}
                >
                  Save Bank &amp; Statutory
                </Button>
              </div>
            </div>
          ) : (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Bank Name &amp; Branch</dt>
                <dd className="font-medium">
                  {employee.bankName || "—"} {employee.bankBranch ? `(${employee.bankBranch})` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 flex items-center gap-1">
                  Account No.{" "}
                  {employee.bankMasked && <ShieldAlert className="h-3 w-3 text-amber-600" />}
                </dt>
                <dd className="font-mono font-medium">{employee.bankAccountNumber || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">IFSC Code</dt>
                <dd className="font-mono">{employee.bankIfsc || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 flex items-center gap-1">
                  Aadhaar No.{" "}
                  {employee.aadhaarMasked && <ShieldAlert className="h-3 w-3 text-amber-600" />}
                </dt>
                <dd className="font-mono font-medium">{employee.aadhaarNumber || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">PAN</dt>
                <dd className="font-mono">{employee.panNumber || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">EPF UAN</dt>
                <dd className="font-mono">{employee.uanNumber || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">ESIC Number</dt>
                <dd className="font-mono">{employee.esicNumber || "—"}</dd>
              </div>
            </dl>
          )}
        </CardContent>
      </Card>

      {/* Documents & Employment History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-amber-600" />
              <CardTitle className="text-base">Employee Documents</CardTitle>
            </div>
            <CardDescription className="text-xs">
              Aadhaar, PAN, certificates, offer &amp; experience letters (max 5 MB).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {permissions.canEditPersonal && (
              <form
                onSubmit={handleDocUpload}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Select
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value as DocumentCategory)}
                  >
                    {Object.entries(DOC_CATEGORIES).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </Select>
                  <Input
                    placeholder="Document title (e.g. Offer Letter)"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                  />
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <Input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
                    onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                    className="text-xs"
                  />
                  <Button type="submit" size="sm" variant="accent" disabled={uploadingDoc}>
                    {uploadingDoc ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    Upload
                  </Button>
                </div>
              </form>
            )}

            {employee.documents.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">No documents uploaded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {employee.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{doc.title}</p>
                      <p className="text-xs text-slate-500">
                        {DOC_CATEGORIES[doc.category]} &bull; {doc.fileName}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        title="Preview"
                        onClick={() =>
                          setPreviewDoc({ title: doc.title, url: doc.fileUrl, mime: doc.mimeType })
                        }
                      >
                        <Eye className="h-4 w-4 text-slate-600" />
                      </Button>
                      <Button asChild size="icon" variant="ghost" title="Download">
                        <a href={doc.fileUrl} download={doc.fileName}>
                          <Download className="h-4 w-4 text-slate-600" />
                        </a>
                      </Button>
                      {permissions.canEdit && (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          title="Delete"
                          onClick={() => handleDeleteDoc(doc.id)}
                        >
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Employment History Timeline */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-amber-600" />
              <div>
                <CardTitle className="text-base">Employment History Timeline</CardTitle>
                <CardDescription className="text-xs">
                  Promotions, transfers, increments, and milestones.
                </CardDescription>
              </div>
            </div>
            {permissions.canEdit && (
              <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    <Plus className="h-3.5 w-3.5" /> Add Event
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Record Employment Event</DialogTitle>
                    <DialogDescription>
                      Add a promotion, transfer, increment, or confirmation milestone.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleAddHistory} className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label>Event Type</Label>
                        <Select
                          value={historyForm.eventType}
                          onChange={(e) =>
                            setHistoryForm({
                              ...historyForm,
                              eventType: e.target.value as EmploymentEventType,
                            })
                          }
                        >
                          <option value="PROMOTION">Promotion</option>
                          <option value="TRANSFER">Transfer</option>
                          <option value="INCREMENT">Increment</option>
                          <option value="PROBATION_CONFIRMED">Probation Confirmed</option>
                          <option value="ROLE_CHANGE">Role Change</option>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label>Effective Date</Label>
                        <Input
                          type="date"
                          required
                          value={historyForm.effectiveDate}
                          onChange={(e) =>
                            setHistoryForm({ ...historyForm, effectiveDate: e.target.value })
                          }
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label>From (Previous)</Label>
                        <Input
                          value={historyForm.fromValue}
                          onChange={(e) =>
                            setHistoryForm({ ...historyForm, fromValue: e.target.value })
                          }
                          placeholder="e.g. Junior Operator"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>To (New)</Label>
                        <Input
                          value={historyForm.toValue}
                          onChange={(e) =>
                            setHistoryForm({ ...historyForm, toValue: e.target.value })
                          }
                          placeholder="e.g. Line Supervisor"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label>Remarks</Label>
                      <Textarea
                        rows={2}
                        value={historyForm.remarks}
                        onChange={(e) =>
                          setHistoryForm({ ...historyForm, remarks: e.target.value })
                        }
                      />
                    </div>
                    <DialogFooter>
                      <Button type="submit" variant="accent" disabled={saving}>
                        Save Event
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
          </CardHeader>
          <CardContent>
            {employee.history.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">No history events yet.</p>
            ) : (
              <ol className="relative border-l border-slate-200 ml-2.5 space-y-4">
                {employee.history.map((ev) => (
                  <li key={ev.id} className="ml-4">
                    <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border border-white bg-amber-600" />
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{ev.eventType.replace("_", " ")}</Badge>
                      <span className="text-xs text-slate-500">
                        {formatDateIN(ev.effectiveDate)}
                      </span>
                    </div>
                    {(ev.fromValue || ev.toValue) && (
                      <p className="text-sm font-medium text-slate-800 mt-1">
                        {ev.fromValue ? `${ev.fromValue} → ` : ""}
                        {ev.toValue}
                      </p>
                    )}
                    {ev.remarks && <p className="text-xs text-slate-600 mt-0.5">{ev.remarks}</p>}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Document Preview Dialog */}
      <Dialog open={!!previewDoc} onOpenChange={(o) => !o && setPreviewDoc(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{previewDoc?.title}</DialogTitle>
          </DialogHeader>
          {previewDoc && (
            <div className="min-h-[400px] border border-slate-200 rounded-lg overflow-hidden bg-slate-50 flex items-center justify-center">
              {previewDoc.mime?.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewDoc.url}
                  alt={previewDoc.title}
                  className="max-h-[70vh] object-contain"
                />
              ) : (
                <iframe
                  src={previewDoc.url}
                  title={previewDoc.title}
                  className="w-full h-[65vh]"
                />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
