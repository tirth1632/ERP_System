"use client";

import dynamic from "next/dynamic";
import {CompanySpaces} from "./company-spaces";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Role } from "@prisma/client";
import { toast } from "sonner";
import {
  Building2,
  FileText,
  History,
  Loader2,
  MapPin,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react";
import { AttendanceSettingsPanel } from "@/components/hrm/attendance/attendance-settings-panel";
import {
  PermissionMatrixPanel,
  UsersManagementPanel,
} from "@/components/settings/users-matrix-panels";
import { INDIAN_STATES, extractStateCodeFromGstin } from "@/lib/states";
import { formatDateTimeIN } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface CompanyProfileDTO {
  id: string;
  companyName: string;
  tagline: string | null;
  gstin: string | null;
  pan: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string;
  state: string;
  stateCode: string;
  pincode: string | null;
  logoUrl: string | null;
  quotePrefix: string;
  financialYear: string;
  quoteNextSeq: number;
  quoteDefaultTerms: string | null;
  salesMaxDiscountPercent?: number;
  whatsappTemplates: {
    leadIntro: string;
    quoteShare: string;
    tdsShare: string;
    followUp: string;
  };
}

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  isActive: boolean;
  createdAt: string;
}

export interface AuditLogDTO {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: string;
  actor: { name: string; email: string; role: Role } | null;
}

const Schedules = dynamic(() => import("@/components/hrm/reports/reports-workspace-view").then(m => m.ReportsWorkspaceView));

export function SettingsClient({
  initialProfile,
  initialUsers,
  initialAuditLogs,
  canEditSettings,
  canManageUsers,
  currentUserId,
}: {
  initialProfile: CompanyProfileDTO;
  initialUsers: UserDTO[];
  initialAuditLogs: AuditLogDTO[];
  canEditSettings: boolean;
  canManageUsers: boolean;
  currentUserId: string;
}) {
  void initialUsers;
  const searchParams = useSearchParams();
  const router = useRouter();
  const [showSchedules, setShowSchedules] = useState(false);
  const [profile, setProfile] = useState<CompanyProfileDTO>(initialProfile);
  const [savedProfile,setSavedProfile]=useState(initialProfile);
  const requestedTab = searchParams.get("tab") ?? "";
  const activeTab = ["company", "quotes", "users", "permissions", "audit", "hrm-attendance"].includes(requestedTab)
    ? requestedTab : "company";
  const auditFilter = searchParams.get("filter") === "security" ? "SECURITY" : "ALL";
  const [savingCompany, setSavingCompany] = useState(false);

  function setActiveTab(tab: string, filter?: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    if (filter) url.searchParams.set("filter", filter);
    else url.searchParams.delete("filter");
    window.history.replaceState(null, "", url);
  }

  const [uploadingLogo, setUploadingLogo] = useState(false);

  async function saveCompany(e: React.FormEvent) {
    e.preventDefault();
    setSavingCompany(true);
    try {
      const res = await fetch("/api/settings/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to save company settings");
        return;
      }
      const saved = {
        ...data.profile,
        whatsappTemplates: data.profile.whatsappTemplates ?? profile.whatsappTemplates,
      };
      setProfile(saved);
      setSavedProfile(saved);
      router.refresh();
      toast.success("Settings saved successfully");
    } finally {
      setSavingCompany(false);
    }
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/settings/logo", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Logo upload failed");
        return;
      }
      setProfile((p) => ({ ...p, logoUrl: data.logoUrl }));
      setSavedProfile(p=>({...p,logoUrl:data.logoUrl}));
      router.refresh();
      toast.success("Company logo updated");
    } finally {
      setUploadingLogo(false);
    }
  }

  return (
    <div className="space-y-6" data-unsaved={JSON.stringify(profile)!==JSON.stringify(savedProfile)}>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500">
          Manage company GST details, quotation numbering, WhatsApp templates, and user roles.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="joy-settings">
          <TabsTrigger value="company" className="gap-1.5">
            <Building2 className="h-4 w-4" /> <span>Company &amp; GST<small>Logo, address and tax details</small></span>
          </TabsTrigger>
          <TabsTrigger value="quotes" className="gap-1.5">
            <FileText className="h-4 w-4" /> <span>Quotation &amp; WhatsApp<small>Numbering and message templates</small></span>
          </TabsTrigger>
          <TabsTrigger value="users" className="gap-1.5">
            <Users className="h-4 w-4" /> <span>Users &amp; Roles<small>Teams, roles and reporting lines</small></span>
          </TabsTrigger>
          <TabsTrigger value="permissions" className="gap-1.5">
            <ShieldCheck className="h-4 w-4" /> <span>Permission Matrix<small>Who can view or edit each section</small></span>
          </TabsTrigger>
          <TabsTrigger value="audit" className="gap-1.5">
            <History className="h-4 w-4" /> <span>Audit Log<small>Recent activity and changes</small></span>
          </TabsTrigger>
          <TabsTrigger value="hrm-attendance" className="gap-1.5">
            <MapPin className="h-4 w-4" /> <span>Attendance &amp; HRM Settings<small>Work hours and attendance rules</small></span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="company">
          <CompanySpaces/>
          <form data-managed-draft onSubmit={saveCompany}>
            <Card>
              <CardHeader>
                <CardTitle>Company Profile &amp; GST Registration</CardTitle>
                <CardDescription>
                  Used for quotation PDFs and automatic CGST/SGST vs IGST tax calculation.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 border-b border-slate-100 pb-4">
                  <div className="h-16 w-32 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden">
                    {profile.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={profile.logoUrl}
                        alt="Company Logo"
                        className="max-h-14 max-w-28 object-contain"
                      />
                    ) : (
                      <span className="text-xs text-slate-400">No Logo</span>
                    )}
                  </div>
                  {canEditSettings && (
                    <div className="space-y-1">
                      <Label htmlFor="logo-upload" className="cursor-pointer inline-flex">
                        <span className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                          {uploadingLogo ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="h-3.5 w-3.5" />
                          )}
                          Upload Company Logo
                        </span>
                      </Label>
                      <input
                        id="logo-upload"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={handleLogoUpload}
                      />
                      <p className="text-[11px] text-slate-400">PNG/JPG/WEBP up to 2 MB</p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Company Name</Label>
                    <Input
                      value={profile.companyName}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, companyName: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Tagline</Label>
                    <Input
                      value={profile.tagline ?? ""}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, tagline: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>GSTIN</Label>
                    <Input
                      value={profile.gstin ?? ""}
                      disabled={!canEditSettings}
                      placeholder="15-character GSTIN"
                      onChange={(e) => {
                        const gstin = e.target.value.toUpperCase();
                        const sc = extractStateCodeFromGstin(gstin);
                        const st = INDIAN_STATES.find((s) => s.code === sc);
                        setProfile({
                          ...profile,
                          gstin,
                          stateCode: st ? st.code : profile.stateCode,
                          state: st ? st.name : profile.state,
                        });
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>PAN</Label>
                    <Input
                      value={profile.pan ?? ""}
                      disabled={!canEditSettings}
                      placeholder="10-character PAN"
                      onChange={(e) =>
                        setProfile({ ...profile, pan: e.target.value.toUpperCase() })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Email</Label>
                    <Input
                      type="email"
                      value={profile.email ?? ""}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Phone</Label>
                    <Input
                      value={profile.phone ?? ""}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Website</Label>
                    <Input
                      value={profile.website ?? ""}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, website: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Registered State (GST Origin)</Label>
                    <Select
                      value={profile.stateCode}
                      disabled={!canEditSettings}
                      onChange={(e) => {
                        const found = INDIAN_STATES.find((s) => s.code === e.target.value);
                        setProfile({
                          ...profile,
                          stateCode: e.target.value,
                          state: found?.name ?? profile.state,
                        });
                      }}
                    >
                      <option value="" disabled>Select state</option>
                      {INDIAN_STATES.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.code} - {s.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <Label>Address Line 1</Label>
                    <Input
                      value={profile.addressLine1 ?? ""}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, addressLine1: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Address Line 2</Label>
                    <Input
                      value={profile.addressLine2 ?? ""}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, addressLine2: e.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>City</Label>
                      <Input
                        value={profile.city}
                        disabled={!canEditSettings}
                        onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Pincode</Label>
                      <Input
                        value={profile.pincode ?? ""}
                        disabled={!canEditSettings}
                        onChange={(e) => setProfile({ ...profile, pincode: e.target.value })}
                      />
                    </div>
                  </div>
                </div>

                {canEditSettings && (
                  <div className="flex justify-end">
                    <Button type="submit" variant="accent" disabled={savingCompany}>
                      {savingCompany && <Loader2 className="h-4 w-4 animate-spin" />}
                      Save Company &amp; GST Details
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </form>
        </TabsContent>

        <TabsContent value="quotes">
          <form data-managed-draft onSubmit={saveCompany}>
            <Card>
              <CardHeader>
                <CardTitle>Quotation Number Series &amp; WhatsApp Templates</CardTitle>
                <CardDescription>
                  Configure automatic quote numbering (e.g., {profile.quotePrefix}/
                  {profile.financialYear}/
                  {String(profile.quoteNextSeq).padStart(4, "0")}) and prefilled WhatsApp messages.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label>Quote Prefix</Label>
                    <Input
                      value={profile.quotePrefix}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, quotePrefix: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Financial Year</Label>
                    <Input
                      value={profile.financialYear}
                      disabled={!canEditSettings}
                      onChange={(e) => setProfile({ ...profile, financialYear: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Next Sequence Number</Label>
                    <Input
                      type="number"
                      min={1}
                      value={profile.quoteNextSeq}
                      disabled={!canEditSettings}
                      onChange={(e) =>
                        setProfile({ ...profile, quoteNextSeq: Number(e.target.value) || 1 })
                      }
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Default Quotation Terms &amp; Conditions</Label>
                  <Textarea
                    rows={5}
                    disabled={!canEditSettings}
                    value={profile.quoteDefaultTerms ?? ""}
                    onChange={(e) =>
                      setProfile({ ...profile, quoteDefaultTerms: e.target.value })
                    }
                  />
                </div>

                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <p className="text-sm font-semibold text-slate-900">
                    WhatsApp Message Templates
                  </p>
                  <p className="text-xs text-slate-500">
                    Supported variables: <code>{"{{name}}"}</code>,{" "}
                    <code>{"{{products}}"}</code>, <code>{"{{quoteNumber}}"}</code>,{" "}
                    <code>{"{{grandTotal}}"}</code>, <code>{"{{validUntil}}"}</code>,{" "}
                    <code>{"{{productName}}"}</code>
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>Lead Intro Template</Label>
                      <Textarea
                        rows={3}
                        disabled={!canEditSettings}
                        value={profile.whatsappTemplates.leadIntro}
                        onChange={(e) =>
                          setProfile({
                            ...profile,
                            whatsappTemplates: {
                              ...profile.whatsappTemplates,
                              leadIntro: e.target.value,
                            },
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Quotation Share Template</Label>
                      <Textarea
                        rows={3}
                        disabled={!canEditSettings}
                        value={profile.whatsappTemplates.quoteShare}
                        onChange={(e) =>
                          setProfile({
                            ...profile,
                            whatsappTemplates: {
                              ...profile.whatsappTemplates,
                              quoteShare: e.target.value,
                            },
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>TDS Share Template</Label>
                      <Textarea
                        rows={3}
                        disabled={!canEditSettings}
                        value={profile.whatsappTemplates.tdsShare}
                        onChange={(e) =>
                          setProfile({
                            ...profile,
                            whatsappTemplates: {
                              ...profile.whatsappTemplates,
                              tdsShare: e.target.value,
                            },
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Follow-up Reminder Template</Label>
                      <Textarea
                        rows={3}
                        disabled={!canEditSettings}
                        value={profile.whatsappTemplates.followUp}
                        onChange={(e) =>
                          setProfile({
                            ...profile,
                            whatsappTemplates: {
                              ...profile.whatsappTemplates,
                              followUp: e.target.value,
                            },
                          })
                        }
                      />
                    </div>
                  </div>
                </div>

                {canEditSettings && (
                  <div className="flex justify-end">
                    <Button type="submit" variant="accent" disabled={savingCompany}>
                      {savingCompany && <Loader2 className="h-4 w-4 animate-spin" />}
                      Save Quotation &amp; Templates
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </form>
        </TabsContent>

        <TabsContent value="users">
          <UsersManagementPanel
            currentUserId={currentUserId}
            canManageUsers={canManageUsers}
          />
        </TabsContent>

        <TabsContent value="permissions">
          <PermissionMatrixPanel canEdit={canEditSettings} />
        </TabsContent>

        <TabsContent value="audit">
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle>Recent Audit Trail</CardTitle>
                  <CardDescription>
                    Immutable log of role, invite, reporting-line, login, and data change events.
                  </CardDescription>
                </div>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs self-start">
                  <button
                    type="button"
                    onClick={() => setActiveTab("audit", "all")}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      auditFilter === "ALL"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600"
                    }`}
                  >
                    All Events
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("audit", "security")}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      auditFilter === "SECURITY"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600"
                    }`}
                  >
                    Security, Roles &amp; Invites
                  </button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {(() => {
                const securityEntities = new Set([
                  "User",
                  "OrgBranch",
                  "PortalRole",
                  "ModulePermission",
                  "AccessReview",
                  "Auth",
                ]);
                const filteredLogs =
                  auditFilter === "SECURITY"
                    ? initialAuditLogs.filter(
                        (l) =>
                          securityEntities.has(l.entityType) ||
                          l.action.includes("ORG_") ||
                          l.action.includes("USER_") ||
                          l.action.includes("ROLE") ||
                          l.action.includes("LOGIN") ||
                          l.action.includes("VIEW_AS") ||
                          l.action.includes("ACCESS_REVIEW")
                      )
                    : initialAuditLogs;
                return (
                  <Table className="phone-records">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Timestamp</TableHead>
                        <TableHead>Actor</TableHead>
                        <TableHead>Action</TableHead>
                        <TableHead>Entity</TableHead>
                        <TableHead>Record ID</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredLogs.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-slate-500 py-8">
                            No matching audit events recorded yet.
                          </TableCell>
                        </TableRow>
                      ) : (
                        filteredLogs.map((log) => (
                          <TableRow key={log.id}>
                            <TableCell data-label="Timestamp" className="text-xs text-slate-500 whitespace-nowrap">
                              {formatDateTimeIN(log.createdAt)}
                            </TableCell>
                            <TableCell data-label="Actor">
                              {log.actor ? (
                                <div>
                                  <p className="text-sm font-medium">{log.actor.name}</p>
                                  <p className="text-xs text-slate-400">{log.actor.email}</p>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">System / Public API</span>
                              )}
                            </TableCell>
                            <TableCell data-label="Action">
                              <Badge
                                variant={
                                  log.action === "DELETE"
                                    ? "destructive"
                                    : log.action === "CREATE"
                                    ? "success"
                                    : "info"
                                }
                              >
                                {log.action}
                              </Badge>
                            </TableCell>
                            <TableCell data-label="Entity">{log.entityType}</TableCell>
                            <TableCell data-label="Record ID" className="font-mono text-xs text-slate-500">
                              {log.entityId}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                );
              })()}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="hrm-attendance">
          <AttendanceSettingsPanel />
          <details className="mt-4 rounded-lg border p-4" onToggle={event => setShowSchedules(event.currentTarget.open)}>
            <summary className="cursor-pointer font-medium">Scheduled HR reports</summary>
            {showSchedules && <Schedules scheduleOnly initialSubtab="SCHEDULED_REPORTS" />}
          </details>
        </TabsContent>
      </Tabs>
    </div>
  );
}
