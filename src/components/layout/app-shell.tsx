"use client";

import { useState } from "react";
import { CompanyPicker, useWorkspaceGuard } from "@/components/settings/company-spaces";
import { ThemePicker } from "./theme-picker";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  Briefcase,
  Factory,
  Landmark,
  Building2,
  ChevronDown,
  Eye,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorOff,
  Settings,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { SessionUser } from "@/lib/rbac";
import { accountAccess } from "@/modules/account/access";
import { stockPermissions } from "@/modules/production/permissions";
import { evaluateLegacyPermission, LegacyPermission, mapRoleCodeToHrmRole, ModuleKey, satisfiesAccessLevel } from "@/lib/rbac-matrix";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NotificationBell } from "@/components/layout/notification-bell";
import { PhoneSync } from "@/components/layout/phone-sync";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  moduleKey?: ModuleKey;
  legacyPermission?: LegacyPermission;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard },
  { label: "CRM", href: "/crm", icon: Briefcase, moduleKey: "crm", legacyPermission: "leads:read" },
  { label: "Manufacturing", href: "/production", icon: Factory, moduleKey: "production" },
  { label: "HRM", href: "/hrm", icon: Users, moduleKey: "hrm_self", legacyPermission: "hrm:read" },
  { label: "Account", href: "/account", icon: Landmark, moduleKey: "accounting_billing" },
  { label: "Settings", href: "/settings", icon: Settings, moduleKey: "settings_admin", legacyPermission: "settings:read" },
];

export function AppShell({
  user,
  companyName,
  logoUrl,
  spaces,
  phoneAdmin = false,
  phoneEditor = false,
  children,
}: {
  user: SessionUser;
  companyName: string;
  logoUrl: string | null;
  spaces:{code:string;name:string}[];
  phoneAdmin?: boolean;
  phoneEditor?: boolean;
  children: React.ReactNode;
}) {
  useWorkspaceGuard(user.company??"main");
  const currentPath = usePathname();
  const pathname = currentPath === "/dashboard" ? "/" : currentPath;
  const destination = (href: string) => phoneAdmin && href === "/" ? "/dashboard" : href;
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // Admin optional 2FA modal state
  const [twoFaOpen, setTwoFaOpen] = useState(false);
  const [twoFaEnabled, setTwoFaEnabled] = useState(user.twoFactorEnabled);
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [setupUri, setSetupUri] = useState<string | null>(null);
  const [totpInput, setTotpInput] = useState("");
  const [disablePw, setDisablePw] = useState("");
  const [twoFaBusy, setTwoFaBusy] = useState(false);
  const [exitingPreview, setExitingPreview] = useState(false);

  async function handleExitPreview() {
    setExitingPreview(true);
    try {
      const res = await fetch("/api/settings/view-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "EXIT" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || "Could not exit preview mode");
        return;
      }
      toast.success("Exited read-only preview mode.");
      router.push("/settings?tab=users");
      router.refresh();
    } finally {
      setExitingPreview(false);
    }
  }

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (phoneEditor) return item.href === "/crm";
    if (item.moduleKey === "accounting_billing") return accountAccess(user).view;
    if (item.moduleKey === "production") return stockPermissions(user).view;
    if (item.moduleKey === "settings_admin") {
      return user.roleCode === "ADMIN" && !user.isViewAsPreview &&
        evaluateLegacyPermission(user.matrix, "settings:read");
    }
    if (!item.moduleKey) return true;
    const cell = user.matrix[item.moduleKey];
    if (cell && satisfiesAccessLevel(cell.accessLevel, "OWN")) return true;
    if (item.legacyPermission) {
      return evaluateLegacyPermission(user.matrix, item.legacyPermission);
    }
    return false;
  });

  async function handleLogout() {
    await signOut({ redirect: false });
    router.push("/login");
    router.refresh();
  }

  async function handleLogoutAll() {
    setMenuOpen(false);
    const res = await fetch("/api/auth/logout-all", { method: "POST" });
    if (res.ok) {
      toast.success("Logged out from all active sessions.");
      await signOut({ redirect: false });
      router.push("/login");
      router.refresh();
    } else {
      toast.error("Failed to log out from all devices.");
    }
  }

  async function startTwoFaSetup() {
    setTwoFaBusy(true);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SETUP" }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not initialize 2FA");
        return;
      }
      setSetupSecret(data.secret);
      setSetupUri(data.otpauthUri);
    } finally {
      setTwoFaBusy(false);
    }
  }

  async function enableTwoFa() {
    setTwoFaBusy(true);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ENABLE", code: totpInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Verification failed");
        return;
      }
      setTwoFaEnabled(true);
      setSetupSecret(null);
      setSetupUri(null);
      setTotpInput("");
      toast.success("Two-factor authentication enabled.");
    } finally {
      setTwoFaBusy(false);
    }
  }

  async function disableTwoFa() {
    setTwoFaBusy(true);
    try {
      const res = await fetch("/api/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "DISABLE", password: disablePw }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not disable 2FA");
        return;
      }
      setTwoFaEnabled(false);
      setDisablePw("");
      toast.success("Two-factor authentication disabled.");
    } finally {
      setTwoFaBusy(false);
    }
  }

  const sidebarContent = (
    <div className="joy-rail flex h-full flex-col">
      <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-5">
        {logoUrl && logoUrl !== failedLogo ? (
          <Image
            src={logoUrl}
            alt=""
            width={40}
            height={40}
            unoptimized
            className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain p-0.5"
            onError={() => setFailedLogo(logoUrl)}
          />
        ) : (
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-600 text-white">
            <Building2 className="h-5 w-5" />
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{companyName}</p>
          <p className="text-[11px] text-slate-400">Business workspace</p>
        </div>
      </div>

      <CompanyPicker editor={user.roleCode !== "ADMIN"} spaces={spaces} current={user.company??"main"}/>
      <nav className="flex-1 space-y-2 overflow-y-auto px-4 py-6" aria-label="Workspace">
        {visibleItems.map((item) => {
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(item.href + "/");
          const Icon = item.icon;
          return (
            <Link
              prefetch={false}
              key={item.href}
              href={destination(item.href)}
              onClick={() => setMobileOpen(false)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "joy-selected"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
        {phoneEditor && user.company === user.home && user.employeeId && mapRoleCodeToHrmRole(user.roleCode) === "EMPLOYEE" && evaluateLegacyPermission(user.matrix,"hrm:read") &&
          <a href="/employee" className="flex items-center gap-3 text-sm"><Users className="size-4" />Employee app</a>}
      </nav>

      <div className="border-t border-slate-800 p-4">
        <div className="space-y-1">
          <p className="truncate text-sm font-medium text-white">{user.name}</p>
          <p className="truncate text-xs text-slate-400">
            {user.departmentName ?? "Corporate"}
          </p>
          <Badge variant="warning" className="mt-1">
            {user.roleName}
          </Badge>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative flex w-64 max-w-xs flex-1 flex-col">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-md p-1 text-slate-300 hover:text-white"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="flex flex-1 flex-col lg:pl-64 min-w-0">
        {user.isViewAsPreview && (
          <div className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-100 px-4 py-2 text-xs text-amber-950 shadow-xs sm:px-6">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 shrink-0 text-amber-800" />
              <span>
                <strong>Read-Only Preview Mode:</strong> Viewing portal as{" "}
                <strong>{user.roleName}</strong> ({user.name}). Changes, saves, and approvals are disabled on the server.
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={exitingPreview}
              onClick={handleExitPreview}
              className="h-7 border-amber-400 bg-white text-xs font-semibold text-amber-950 hover:bg-amber-50"
            >
              {exitingPreview ? "Exiting..." : "Exit Preview"}
            </Button>
          </div>
        )}
        <header className="joy-header sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 sm:px-6 backdrop-blur-xs">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <ThemePicker />
            {(spaces.length>1 || user.company!=="main") && <span className="max-w-[24vw] truncate text-xs font-semibold sm:hidden" title={companyName}>{companyName}</span>}
            <div className="hidden sm:block">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                {companyName} / {visibleItems.find(i => i.href === pathname)?.label ?? "Workspace"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {user.roleCode === "ADMIN" && !user.isViewAsPreview && (phoneAdmin
              ? <a href="/employee?quick=1" className="rounded-xl bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800">Quick HRM</a>
              : user.company==="main"?<PhoneSync />:null)}
            <NotificationBell />

            <div className="relative border-l border-slate-200 pl-3">
              <button
                type="button"
                aria-label={`Account menu for ${user.name}`}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-100 transition-colors"
              >
                <div className="hidden sm:block text-right">
                  <p className="text-xs font-semibold text-slate-900">{user.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {user.roleName} &bull; {user.departmentName ?? "Corporate"}
                  </p>
                </div>
                <div className="sm:hidden text-xs font-semibold text-slate-900">
                  {user.name.split(" ")[0]}
                </div>
                <span className="hidden max-[359px]:block text-xs font-semibold">{user.name.slice(0,1)}</span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>

              {menuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg z-50">
                    <div className="border-b border-slate-100 px-3.5 py-2">
                      <p className="text-xs font-semibold text-slate-900 truncate">{user.name}</p>
                      <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <Badge variant="warning" className="text-[10px]">
                          {user.roleName}
                        </Badge>
                        {user.departmentName && (
                          <span className="text-[10px] text-slate-500">
                            {user.departmentName}
                          </span>
                        )}
                      </div>
                    </div>

                    {user.company===user.home?<><Link
                      href="/change-password"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2 px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                      Change Password
                    </Link>

                    {user.roleCode === "ADMIN" && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setTwoFaOpen(true);
                        }}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2">
                          <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                          Admin 2FA
                        </span>
                        <span
                          className={`text-[10px] font-semibold ${
                            twoFaEnabled ? "text-emerald-600" : "text-slate-400"
                          }`}
                        >
                          {twoFaEnabled ? "ON" : "OFF"}
                        </span>
                      </button>
                    )}

                    </>:<p className="p-3 text-xs">Switch to your main company to manage login security.</p>}
                    <button
                      type="button"
                      onClick={handleLogoutAll}
                      className="flex w-full items-center gap-2 px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <MonitorOff className="h-3.5 w-3.5 text-slate-400" />
                      Logout From All Devices
                    </button>

                    <div className="my-1 border-t border-slate-100" />

                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign Out
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <nav className="joy-dock lg:hidden" aria-label="Quick navigation">
          {visibleItems.map(({href, label, icon: Icon}) => (
            <Link key={href} prefetch={false} href={destination(href)} aria-current={(href === "/" ? pathname === href : pathname.startsWith(href)) ? "page" : undefined}>
              <Icon className="size-5"/>{label === "Dashboard" ? "Home" : label === "Manufacturing" ? "Stock" : label}
            </Link>
          ))}
        </nav>
        <main className="joy-main flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Optional Admin 2FA Dialog */}
      <Dialog open={twoFaOpen} onOpenChange={setTwoFaOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Admin Two-Factor Authentication (Optional)</DialogTitle>
            <DialogDescription>
              Protect Admin accounts with a 6-digit TOTP authenticator app code.
            </DialogDescription>
          </DialogHeader>
          {twoFaEnabled ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                2FA is currently <strong>enabled</strong> on your Admin account.
              </div>
              <div className="space-y-1.5">
                <Label>Confirm Password to Disable 2FA</Label>
                <Input
                  type="password"
                  value={disablePw}
                  onChange={(e) => setDisablePw(e.target.value)}
                  placeholder="Enter your password"
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setTwoFaOpen(false)}>
                  Close
                </Button>
                <Button variant="destructive" disabled={twoFaBusy || !disablePw} onClick={disableTwoFa}>
                  Disable 2FA
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-3">
              {!setupSecret ? (
                <>
                  <p className="text-xs text-slate-600">
                    2FA is optional and currently <strong>OFF</strong>. Click below to generate an authenticator setup key for Google Authenticator, Microsoft Authenticator, or Authy.
                  </p>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setTwoFaOpen(false)}>
                      Close
                    </Button>
                    <Button disabled={twoFaBusy} onClick={startTwoFaSetup}>
                      Generate Authenticator Key
                    </Button>
                  </DialogFooter>
                </>
              ) : (
                <>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <p className="text-xs font-medium text-slate-700">
                      Add this Secret Key in your Authenticator App:
                    </p>
                    <p className="font-mono text-sm font-bold text-slate-900 select-all break-all">
                      {setupSecret}
                    </p>
                    {setupUri && (
                      <p className="text-[10px] text-slate-500 break-all">URI: {setupUri}</p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label>Enter 6-digit Verification Code</Label>
                    <Input
                      value={totpInput}
                      onChange={(e) => setTotpInput(e.target.value)}
                      placeholder="123456"
                      maxLength={6}
                    />
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setSetupSecret(null)}>
                      Cancel
                    </Button>
                    <Button disabled={twoFaBusy || totpInput.length < 6} onClick={enableTwoFa}>
                      Verify &amp; Enable 2FA
                    </Button>
                  </DialogFooter>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
