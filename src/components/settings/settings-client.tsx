"use client";

import { useEffect, useState } from "react";
import { LookupCategory, Role } from "@prisma/client";
import { toast } from "sonner";
import {
  Building2,
  FileText,
  History,
  ListChecks,
  Loader2,
  MapPin,
  Plus,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react";
import { AttendanceSettingsPanel } from "@/components/hrm/attendance/attendance-settings-panel";
import { INDIAN_STATES, extractStateCodeFromGstin } from "@/lib/states";
import { ROLE_LABELS } from "@/lib/rbac";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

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
  whatsappTemplates: {
    leadIntro: string;
    quoteShare: string;
    tdsShare: string;
    followUp: string;
  };
}

export interface LookupOptionDTO {
  id: string;
  category: LookupCategory;
  label: string;
  code: string;
  sortOrder: number;
  isActive: boolean;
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

export function SettingsClient({
  initialProfile,
  initialLookups,
  initialUsers,
  initialAuditLogs,
  canEditSettings,
  canManageUsers,
}: {
  initialProfile: CompanyProfileDTO;
  initialLookups: LookupOptionDTO[];
  initialUsers: UserDTO[];
  initialAuditLogs: AuditLogDTO[];
  canEditSettings: boolean;
  canManageUsers: boolean;
}) {
  const [profile, setProfile] = useState<CompanyProfileDTO>(initialProfile);
  const [lookups, setLookups] = useState<LookupOptionDTO[]>(initialLookups);
  const [users, setUsers] = useState<UserDTO[]>(initialUsers);
  const [activeTab, setActiveTab] = useState("company");
  const [savingCompany, setSavingCompany] = useState(false);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    if (
      t &&
      ["company", "quotes", "lookups", "users", "audit", "hrm-attendance"].includes(t)
    ) {
      setActiveTab(t);
    }
  }, []);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [newSourceLabel, setNewSourceLabel] = useState("");
  const [newLostReasonLabel, setNewLostReasonLabel] = useState("");

  const [userDialogOpen, setUserDialogOpen] = useState(false);
  const [newUser, setNewUser] = useState({
    name: "",
    email: "",
    password: "",
    phone: "",
    role: "SALES_EXECUTIVE" as Role,
  });
  const [savingUser, setSavingUser] = useState(false);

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
      setProfile({
        ...data.profile,
        whatsappTemplates: data.profile.whatsappTemplates ?? profile.whatsappTemplates,
      });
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
      toast.success("Company logo updated");
    } finally {
      setUploadingLogo(false);
    }
  }

  async function addLookup(category: LookupCategory, label: string) {
    if (!label.trim()) return;
    const res = await fetch("/api/settings/lookups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, label, sortOrder: lookups.length + 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to add option");
      return;
    }
    setLookups((prev) => [...prev, data.option]);
    if (category === "LEAD_SOURCE") setNewSourceLabel("");
    else setNewLostReasonLabel("");
    toast.success("Option added");
  }

  async function toggleLookup(item: LookupOptionDTO) {
    const res = await fetch("/api/settings/lookups", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, isActive: !item.isActive }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to update option");
      return;
    }
    setLookups((prev) => prev.map((x) => (x.id === item.id ? data.option : x)));
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setSavingUser(true);
    try {
      const res = await fetch("/api/settings/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newUser),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to create user");
        return;
      }
      setUsers((prev) => [...prev, data.user]);
      setNewUser({ name: "", email: "", password: "", phone: "", role: "SALES_EXECUTIVE" });
      setUserDialogOpen(false);
      toast.success("User created");
    } finally {
      setSavingUser(false);
    }
  }

  async function updateUser(id: string, patch: { role?: Role; isActive?: boolean }) {
    const res = await fetch("/api/settings/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...patch }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to update user");
      return;
    }
    setUsers((prev) => prev.map((u) => (u.id === id ? data.user : u)));
    toast.success("User updated");
  }

  const leadSources = lookups.filter((l) => l.category === "LEAD_SOURCE");
  const lostReasons = lookups.filter((l) => l.category === "LOST_REASON");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500">
          Manage company GST details, quotation numbering, WhatsApp templates, pipeline lookups, and user roles.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="company" className="gap-1.5">
            <Building2 className="h-4 w-4" /> Company &amp; GST
          </TabsTrigger>
          <TabsTrigger value="quotes" className="gap-1.5">
            <FileText className="h-4 w-4" /> Quotation &amp; WhatsApp
          </TabsTrigger>
          <TabsTrigger value="lookups" className="gap-1.5">
            <ListChecks className="h-4 w-4" /> Sources &amp; Reasons
          </TabsTrigger>
          <TabsTrigger value="users" className="gap-1.5">
            <Users className="h-4 w-4" /> Users &amp; Roles
          </TabsTrigger>
          <TabsTrigger value="audit" className="gap-1.5">
            <History className="h-4 w-4" /> Audit Log
          </TabsTrigger>
          <TabsTrigger value="hrm-attendance" className="gap-1.5">
            <MapPin className="h-4 w-4" /> Attendance &amp; HRM Settings
          </TabsTrigger>
        </TabsList>

        <TabsContent value="company">
          <form onSubmit={saveCompany}>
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
                      placeholder="24AUKPP1387P1ZW"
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
                      placeholder="AUKPP1387P"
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
          <form onSubmit={saveCompany}>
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

        <TabsContent value="lookups">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Lead Sources</CardTitle>
                <CardDescription>
                  Options shown when creating or filtering leads.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {canEditSettings && (
                  <div className="flex gap-2">
                    <Input
                      placeholder="Add new lead source..."
                      value={newSourceLabel}
                      onChange={(e) => setNewSourceLabel(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="accent"
                      onClick={() => addLookup("LEAD_SOURCE", newSourceLabel)}
                    >
                      <Plus className="h-4 w-4" /> Add
                    </Button>
                  </div>
                )}
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {leadSources.map((src) => (
                    <div
                      key={src.id}
                      className="flex items-center justify-between px-3 py-2.5 text-sm"
                    >
                      <span className={src.isActive ? "text-slate-900" : "text-slate-400 line-through"}>
                        {src.label}
                      </span>
                      {canEditSettings && (
                        <Button
                          type="button"
                          size="sm"
                          variant={src.isActive ? "outline" : "secondary"}
                          onClick={() => toggleLookup(src)}
                        >
                          {src.isActive ? "Active" : "Disabled"}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Lost Reasons</CardTitle>
                <CardDescription>
                  Required when moving a lead to the Lost stage.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {canEditSettings && (
                  <div className="flex gap-2">
                    <Input
                      placeholder="Add new lost reason..."
                      value={newLostReasonLabel}
                      onChange={(e) => setNewLostReasonLabel(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="accent"
                      onClick={() => addLookup("LOST_REASON", newLostReasonLabel)}
                    >
                      <Plus className="h-4 w-4" /> Add
                    </Button>
                  </div>
                )}
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {lostReasons.map((reason) => (
                    <div
                      key={reason.id}
                      className="flex items-center justify-between px-3 py-2.5 text-sm"
                    >
                      <span
                        className={
                          reason.isActive ? "text-slate-900" : "text-slate-400 line-through"
                        }
                      >
                        {reason.label}
                      </span>
                      {canEditSettings && (
                        <Button
                          type="button"
                          size="sm"
                          variant={reason.isActive ? "outline" : "secondary"}
                          onClick={() => toggleLookup(reason)}
                        >
                          {reason.isActive ? "Active" : "Disabled"}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="users">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Users &amp; Role-Based Access Control</CardTitle>
                <CardDescription>
                  Sales Executives see only their assigned leads and customers.
                </CardDescription>
              </div>
              {canManageUsers && (
                <Dialog open={userDialogOpen} onOpenChange={setUserDialogOpen}>
                  <DialogTrigger asChild>
                    <Button variant="accent">
                      <Plus className="h-4 w-4" /> Add User
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Create CRM User</DialogTitle>
                      <DialogDescription>
                        Add a team member and assign their RBAC role.
                      </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={createUser} className="space-y-4">
                      <div className="space-y-1.5">
                        <Label>Full Name</Label>
                        <Input
                          required
                          value={newUser.name}
                          onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Email</Label>
                        <Input
                          type="email"
                          required
                          value={newUser.email}
                          onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Phone</Label>
                        <Input
                          value={newUser.phone}
                          onChange={(e) => setNewUser({ ...newUser, phone: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Role</Label>
                        <Select
                          value={newUser.role}
                          onChange={(e) =>
                            setNewUser({ ...newUser, role: e.target.value as Role })
                          }
                        >
                          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Temporary Password</Label>
                        <Input
                          type="password"
                          required
                          minLength={6}
                          value={newUser.password}
                          onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                        />
                      </div>
                      <DialogFooter>
                        <Button type="submit" variant="accent" disabled={savingUser}>
                          {savingUser && <Loader2 className="h-4 w-4 animate-spin" />}
                          Create User
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              )}
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell className="font-medium">{u.name}</TableCell>
                      <TableCell>{u.email}</TableCell>
                      <TableCell>{u.phone || "—"}</TableCell>
                      <TableCell>
                        {canManageUsers ? (
                          <Select
                            className="w-44"
                            value={u.role}
                            onChange={(e) =>
                              updateUser(u.id, { role: e.target.value as Role })
                            }
                          >
                            {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <Badge variant="outline">{ROLE_LABELS[u.role]}</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {canManageUsers ? (
                          <Button
                            size="sm"
                            variant={u.isActive ? "outline" : "destructive"}
                            onClick={() => updateUser(u.id, { isActive: !u.isActive })}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            {u.isActive ? "Active" : "Inactive"}
                          </Button>
                        ) : (
                          <Badge variant={u.isActive ? "success" : "destructive"}>
                            {u.isActive ? "Active" : "Inactive"}
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="audit">
          <Card>
            <CardHeader>
              <CardTitle>Recent Audit Trail</CardTitle>
              <CardDescription>
                Immutable log of create, update, delete, conversion, and login events.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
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
                  {initialAuditLogs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-slate-500 py-8">
                        No audit events recorded yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    initialAuditLogs.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="text-xs text-slate-500 whitespace-nowrap">
                          {formatDateTimeIN(log.createdAt)}
                        </TableCell>
                        <TableCell>
                          {log.actor ? (
                            <div>
                              <p className="text-sm font-medium">{log.actor.name}</p>
                              <p className="text-xs text-slate-400">{log.actor.email}</p>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">System / Public API</span>
                          )}
                        </TableCell>
                        <TableCell>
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
                        <TableCell>{log.entityType}</TableCell>
                        <TableCell className="font-mono text-xs text-slate-500">
                          {log.entityId}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="hrm-attendance">
          <AttendanceSettingsPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
