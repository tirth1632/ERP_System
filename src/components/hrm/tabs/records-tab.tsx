"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  Bell,
  Briefcase,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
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
  X,
} from "lucide-react";
import {
  DocRequestStatus,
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
  orgBranchId?: string | null;
  trackingEnabled?: boolean;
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
  documentRequests: Array<{
    id: string;
    category: DocumentCategory;
    title: string;
    note: string | null;
    dueDate: string | null;
    status: DocRequestStatus;
    reviewReason?: string | null;
    expiresOn?: string | null;
    requestedByName: string | null;
    fulfilledDocId: string | null;
    fulfilledAt: string | null;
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
    orgBranchId: employee.orgBranchId ?? "",
    trackingEnabled: !!employee.trackingEnabled,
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

  // Document upload & requests
  const [docCategory, setDocCategory] = useState<DocumentCategory>("AADHAAR");
  const [docTitle, setDocTitle] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [fulfillingRequestId, setFulfillingRequestId] = useState<string | null>(null);
  const docFileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [askDocOpen, setAskDocOpen] = useState(false);
  const [askDocSaving, setAskDocSaving] = useState(false);
  const [askDocForm, setAskDocForm] = useState({
    category: "AADHAAR" as DocumentCategory,
    title: DOC_CATEGORIES.AADHAAR,
    note: "",
    dueDate: "",
  });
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
    if (!docTitle.trim()) {
      toast.error("Please enter a document title.");
      return;
    }
    if (!docFile) {
      toast.error("Please select a file to upload (PDF, PNG, JPG, WEBP, DOC, or DOCX).");
      return;
    }
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append("category", docCategory);
      fd.append("title", docTitle.trim());
      if (fulfillingRequestId) {
        fd.append("requestId", fulfillingRequestId);
      }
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
      setFulfillingRequestId(null);
      if (docFileInputRef.current) docFileInputRef.current.value = "";
      await onReload();
    } finally {
      setUploadingDoc(false);
    }
  }

  async function handleAskDocument(e: React.FormEvent) {
    e.preventDefault();
    if (!askDocForm.title.trim()) {
      toast.error("Please enter the document title.");
      return;
    }
    setAskDocSaving(true);
    try {
      const res = await fetch(`/api/hrm/employees/${employee.id}/document-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: askDocForm.category,
          title: askDocForm.title.trim(),
          note: askDocForm.note.trim() || null,
          dueDate: askDocForm.dueDate || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not create document request");
        return;
      }
      toast.success(`Document requested from ${employee.firstName}`);
      setAskDocOpen(false);
      setAskDocForm({
        category: "AADHAAR",
        title: DOC_CATEGORIES.AADHAAR,
        note: "",
        dueDate: "",
      });
      await onReload();
    } finally {
      setAskDocSaving(false);
    }
  }

  async function handleDocRequestAction(requestId: string, action: "REMIND" | "CANCEL" | "VERIFY" | "REJECT") {
    const reason = action === "REJECT" ? window.prompt("What needs correcting?")?.trim() : undefined;
    if (action === "REJECT" && !reason) return;
    const expiry = action === "VERIFY" ? window.prompt("Expiry date (YYYY-MM-DD), or leave blank for no expiry") : undefined;
    if (expiry === null) return;
    const res = await fetch(`/api/hrm/employees/${employee.id}/document-requests`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, action, reason, expiry: expiry || undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Action failed");
      return;
    }
    toast.success(
      action === "VERIFY" ? "Verified" : action === "REJECT" ? "Returned for resubmission" : action === "CANCEL"
        ? "Document request cancelled"
        : data.notified
        ? `Reminder sent to ${employee.firstName}`
        : "Employee has no portal login yet to receive notifications"
    );
    await onReload();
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
                  <Label>Organizational branch</Label>
                  <Select value={jobForm.orgBranchId} onChange={e => setJobForm({ ...jobForm, orgBranchId: e.target.value })}>
                    <option value="">Unassigned</option>
                    {masters.branches?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </Select>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={jobForm.trackingEnabled}
                      onChange={e => setJobForm({ ...jobForm, trackingEnabled: e.target.checked })} />
                    Enable tracking during checked-in hours with consent
                  </label>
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
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-amber-600" />
                <CardTitle className="text-base">Employee Documents</CardTitle>
              </div>
              <CardDescription className="text-xs mt-1">
                Aadhaar, PAN, certificates, offer &amp; experience letters (max 5 MB).
              </CardDescription>
            </div>
            {permissions.canEdit && (
              <Dialog open={askDocOpen} onOpenChange={setAskDocOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="shrink-0">
                    <FilePlus2 className="mr-1.5 h-3.5 w-3.5 text-amber-600" />
                    Ask for Document
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Ask for Document — {employee.fullName}</DialogTitle>
                    <DialogDescription>
                      Requests a specific document from the employee and sends an in-app notification with an upload shortcut.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleAskDocument} className="space-y-3 text-xs">
                    <div className="space-y-1">
                      <Label>Document Type</Label>
                      <Select
                        value={askDocForm.category}
                        onChange={(e) => {
                          const nextCat = e.target.value as DocumentCategory;
                          const prevDefault = DOC_CATEGORIES[askDocForm.category];
                          setAskDocForm((f) => ({
                            ...f,
                            category: nextCat,
                            title: !f.title.trim() || f.title === prevDefault ? DOC_CATEGORIES[nextCat] : f.title,
                          }));
                        }}
                      >
                        {Object.entries(DOC_CATEGORIES).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Document Title *</Label>
                      <Input
                        required
                        placeholder="e.g. Aadhaar Card (Front & Back)"
                        value={askDocForm.title}
                        onChange={(e) => setAskDocForm({ ...askDocForm, title: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Note / Instructions (Optional)</Label>
                      <Textarea
                        rows={2}
                        placeholder="e.g. Please upload a clear PDF or photo scan"
                        value={askDocForm.note}
                        onChange={(e) => setAskDocForm({ ...askDocForm, note: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Due Date (Optional)</Label>
                      <Input
                        type="date"
                        value={askDocForm.dueDate}
                        onChange={(e) => setAskDocForm({ ...askDocForm, dueDate: e.target.value })}
                      />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setAskDocOpen(false)}>
                        Cancel
                      </Button>
                      <Button type="submit" variant="accent" disabled={askDocSaving}>
                        {askDocSaving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                        Send Request
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {(employee.documentRequests ?? []).length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-2">
                <p className="text-xs font-semibold text-amber-950">
                  Required documents · {employee.documentRequests.filter(r=>r.status==="VERIFIED").length}/{employee.documentRequests.length} verified
                </p>
                <div className="space-y-2">
                  {employee.documentRequests.map((req) => (
                    <div
                      key={req.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200/80 bg-white px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-900">{req.title}</span>
                          <Badge
                            variant={req.status === "VERIFIED" ? "success" : "warning"}
                            className="text-[10px]"
                          >
                            {req.status}
                          </Badge>
                          <span className="text-[11px] text-slate-500">
                            {DOC_CATEGORIES[req.category]}
                          </span>
                          {req.dueDate && (
                            <span className="text-[11px] text-slate-500">
                              &bull; Due {formatDateIN(req.dueDate)}
                            </span>
                          )}
                        </div>
                        {req.reviewReason && <p className="text-rose-700">{req.reviewReason}</p>}
                        {req.expiresOn && <p>Expires {formatDateIN(req.expiresOn)}</p>}
                        {req.fulfilledDocId && employee.documents.filter(d=>d.id===req.fulfilledDocId).map(d=>
                          <a key={d.id} href={d.fileUrl} target="_blank" rel="noreferrer" className="underline">{d.fileName}</a>)}
                        {req.note && (
                          <p className="text-[11px] text-slate-600 mt-0.5">{req.note}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {req.status === "SUBMITTED" && permissions.canEdit && <>
                          <Button size="sm" onClick={()=>handleDocRequestAction(req.id,"VERIFY")}>Verify</Button>
                          <Button size="sm" variant="outline" onClick={()=>handleDocRequestAction(req.id,"REJECT")}>Return</Button>
                        </>}
                        {["PENDING","REJECTED"].includes(req.status) && permissions.canEditPersonal && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            onClick={() => {
                              setDocCategory(req.category);
                              setDocTitle(req.title);
                              setFulfillingRequestId(req.id);
                              docFileInputRef.current?.focus();
                              docFileInputRef.current?.click();
                            }}
                          >
                            <Upload className="mr-1 h-3 w-3" />
                            Upload Now
                          </Button>
                        )}
                        {["PENDING","REJECTED"].includes(req.status) && permissions.canEdit && (
                          <>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              title="Send Reminder Notification"
                              onClick={() => void handleDocRequestAction(req.id, "REMIND")}
                            >
                              <Bell className="h-3.5 w-3.5 text-amber-700" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              title="Cancel Request"
                              onClick={() => void handleDocRequestAction(req.id, "CANCEL")}
                            >
                              <X className="h-3.5 w-3.5 text-slate-500" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {permissions.canEditPersonal && (
              <form
                onSubmit={handleDocUpload}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5"
              >
                {fulfillingRequestId && (
                  <div className="flex items-center justify-between rounded bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] text-amber-900">
                    <span>Uploading for requested document: <strong>{docTitle}</strong></span>
                    <button
                      type="button"
                      className="text-amber-700 underline ml-2"
                      onClick={() => setFulfillingRequestId(null)}
                    >
                      Clear
                    </button>
                  </div>
                )}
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
                    ref={docFileInputRef}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      setDocFile(picked);
                      if (picked && !docTitle.trim()) {
                        const base = picked.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ");
                        setDocTitle(base);
                      }
                    }}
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
                {docFile && (
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Ready to upload: {docFile.name} ({Math.max(1, Math.round(docFile.size / 1024))} KB)
                  </p>
                )}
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
                {employee.history.map((ev) => {
                  const isProfileEdit = ev.remarks?.startsWith("[Profile Edit]") ?? false;
                  const isDocumentEvent = ev.remarks?.startsWith("[Document]") ?? false;
                  const badgeLabel = isProfileEdit
                    ? "PROFILE EDIT"
                    : isDocumentEvent
                    ? "DOCUMENT"
                    : ev.eventType.replace(/_/g, " ");
                  const displayRemarks = ev.remarks
                    ? ev.remarks.replace(/^\[(Profile Edit|Document)\]\s*/, "")
                    : null;
                  return (
                    <li key={ev.id} className="ml-4">
                      <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border border-white bg-amber-600" />
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{badgeLabel}</Badge>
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
                      {displayRemarks && (
                        <p className="text-xs text-slate-600 mt-0.5">{displayRemarks}</p>
                      )}
                    </li>
                  );
                })}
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
