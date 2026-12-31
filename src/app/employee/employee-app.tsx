"use client";

import { useWorkspaceGuard } from "@/components/settings/company-spaces";
import "./phone.css";
import { ThemePicker } from "@/components/layout/theme-picker";
import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import type { FaceEnrollmentStatus } from "@prisma/client";
import { Bell, CalendarDays, Clock3, LogOut, MapPin, ScanFace, Wallet } from "lucide-react";
import { signOut } from "next-auth/react";
import { toast } from "sonner";
import { MyAttendanceView } from "@/components/hrm/attendance/my-attendance-view";
import type { HrmMastersData } from "@/components/hrm/add-employee-wizard";
import { useHrmPolling } from "@/lib/hrm-live-sync";

const Attendance = dynamic(() => import("@/components/hrm/attendance/company-attendance-view").then(m => m.CompanyAttendanceView), {
  ssr: false,
  loading: () => <p role="status">Loading attendance...</p>,
});
const MyPay = dynamic(() => import("./my-pay").then(m => m.MyPay));
const Tracking = dynamic(() => import("@/components/hrm/attendance/employee-tracking-view").then(m => m.EmployeeTrackingView));

const Leave = dynamic(() => import("@/components/hrm/leave/leave-management-view").then(m => m.LeaveManagementView));
const Overtime = dynamic(() => import("@/components/hrm/attendance/overtime-requests-view").then(m => m.OvertimeRequestsView));
const tabs = [["Attendance", ScanFace], ["Leave", CalendarDays], ["Overtime", Clock3], ["Alerts", Bell]] as const;
type Notice = { id: string; title: string; message: string; isRead: boolean; createdAt: string };
type Device = { tracking: boolean; alerts: boolean; status: string };
type Employee = { id: string; fullName: string; faceStatus: FaceEnrollmentStatus };

export function EmployeeApp({ workspace, employee, company, logo, admin, showCrm, showDashboard }: {
  workspace: string;
  showDashboard?: boolean;
  showCrm?: boolean;
  admin: { name: string; masters: HrmMastersData } | null;
  employee: Employee | null; company: string; logo: string | null;
}) {
  useWorkspaceGuard(workspace);
  const [tab, setTab] = useState(0);
  const navigation = [...tabs, admin ? ["Tracking", MapPin] as const : ["Pay", Wallet] as const];
  useHrmPolling(!!admin || !!employee);
  const [device, setDevice] = useState<Device | null>(null);
  const [active, setActive] = useState<boolean | null>(null);
  const [inbox, setInbox] = useState<{ notifications: Notice[]; unreadCount: number }>();
  const [error, setError] = useState(false);
  const refresh = useCallback(async () => {
    if ((!employee && !admin) || document.hidden) return;
    try {
      const [shift, notices] = await Promise.all([
        employee ? fetch("/api/hrm/attendance/tracking?session=1", { cache: "no-store" }) : null,
        fetch("/api/notifications", { cache: "no-store" }),
      ]);
      if ([401,403,409].includes(shift?.status ?? 0) || [401,409].includes(notices.status)) return location.reload();
      if ((shift && !shift.ok) || !notices.ok) throw new Error();
      if (shift) setActive((await shift.json()).active);
      setInbox(await notices.json());
      setError(false);
    } catch { setError(true); }
  }, [employee, admin]);

  useEffect(() => {
    const update = (event: Event) => setDevice((event as CustomEvent<Device>).detail);
    const openAlerts = () => setTab(3);
    window.addEventListener("joyous-device", update);
    if (employee || admin) document.body.dataset.employeeReady = "true";
    window.addEventListener("joyous-alerts", openAlerts);
    window.addEventListener("attendance-session", refresh);
    document.addEventListener("visibilitychange", refresh);
    void refresh();
    const timer = setInterval(refresh, 15000);
    return () => {
      clearInterval(timer);
      delete document.body.dataset.employeeReady;
      window.removeEventListener("joyous-device", update);
      window.removeEventListener("joyous-alerts", openAlerts);
      window.removeEventListener("attendance-session", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [employee, admin, refresh]);

  async function read(id?: string) {
    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id ? { id } : { markAll: true }),
      });
      if (!response.ok) throw new Error();
      await refresh();
    } catch { toast.error("Could not mark alerts as read"); }
  }

  return <div className="joy-phone mx-auto min-h-dvh max-w-2xl bg-slate-50 pb-24">
    <header className="flex items-center gap-3 bg-slate-900 px-4 py-4 text-white">
      {logo && <Image src={logo} width={40} height={40} unoptimized alt="" className="size-10 rounded-lg bg-white object-contain" />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-slate-300">{company}</p>
        <h1 className="truncate font-semibold">{admin ? admin.name + " · Admin" : employee?.fullName ?? "Employee access"}</h1>
      </div>
      <ThemePicker />
      <button aria-label="Sign out" className="p-3" onClick={async () => {
        await signOut({ redirect: false });
        location.replace("/login?callbackUrl=/employee");
      }}><LogOut size={19}/></button>
    </header>
    {!employee && !admin ? <p className="p-6">Sign in with an active employee account with HRM access. For other roles, use the web portal.</p> :
      <main className="space-y-4 p-3 [overflow-wrap:anywhere] [&_input]:max-w-full [&_select]:max-w-full [&_section]:min-w-0 [&_table]:[overflow-wrap:normal] [&_td]:min-w-24 [&_td]:break-normal [&_th]:whitespace-nowrap">
        <div className="phone-heading"><h2>{navigation[tab][0]}</h2>{showCrm
          ? <a href="/crm" className="rounded-xl bg-indigo-100 px-3 py-3 text-xs font-semibold text-indigo-800">Open CRM</a>
          : showDashboard
          ? <a href="/dashboard" className="rounded-xl bg-indigo-100 px-3 py-3 text-xs font-semibold text-indigo-800">Dashboard</a>
          : <time>{new Date().toLocaleDateString("en-IN", { day:"numeric", month:"short", weekday:"short", timeZone:"Asia/Kolkata" })}</time>}</div>
        {error && <button className="text-sm text-red-700" onClick={refresh}>Status unavailable · Tap to retry</button>}
        {tab === 0 && admin && <Attendance actorEmployeeId={null} actorEmployeeName={admin.name}
          actorFaceStatus="NOT_ENROLLED" isHrAdmin canApprove isSuperAdmin masters={admin.masters}/>}
        {tab === 4 && admin && <Tracking/>}
        {tab === 4 && employee && <MyPay/>}
        {tab === 0 && employee && <>
          {device && <section className="rounded-2xl border border-slate-200 bg-white p-4 text-sm">
            <h2 className="flex items-center gap-2 font-semibold"><MapPin size={17}/>Shift location</h2>
            <p role="status" className="my-2 text-slate-600">{device.tracking ? device.status :
              active ? "Sharing is off. Share GPS, battery and serving cell with your admin during this shift, including in the background." :
              active === false ? "Off · Requires check-in during working hours, tracking permission and consent." : "Checking shift…"}</p>
            {(active || device.tracking) && <a href={device.tracking ? "joyous://stop" : "joyous://share"}
              className="inline-block rounded-lg bg-slate-900 px-4 py-3 font-medium text-white">{device.tracking ? "Stop sharing" : "Share for this shift"}</a>}
          </section>}
          <MyAttendanceView employeeId={employee.id} employeeName={employee.fullName} faceStatus={employee.faceStatus} isHrAdmin={false}/>
        </>}
        {tab === 1 && <Leave actorEmployeeId={employee?.id ?? null} actorHrmRole={admin ? "HR_ADMIN" : "EMPLOYEE"} isSuperAdmin={!!admin}/>}
        {tab === 2 && <Overtime canApprove={!!admin}/>}
        {tab === 3 && <>
          <div className="flex items-center justify-between"><strong>{inbox?.unreadCount ?? 0} unread</strong>
            <button className="p-2 text-sm text-blue-700" onClick={() => read()} disabled={!inbox?.unreadCount}>Mark all read</button></div>
          {device && <a className="block rounded-xl bg-slate-900 p-3 text-center text-sm text-white" href="joyous://alerts">
            {device.alerts ? "Turn off phone alerts" : "Enable phone alerts"}</a>}
          {inbox?.notifications.length === 0 && <p>No notifications yet.</p>}
          {inbox?.notifications.map(n => <button key={n.id} disabled={n.isRead} onClick={() => read(n.id)}
            className="phone-notice block w-full rounded-xl border border-amber-300 bg-white p-4 text-left text-sm disabled:border-slate-200 disabled:text-slate-500">
            <strong>{n.title}</strong><p className="my-1">{n.message}</p>
            <span className="text-xs">{new Date(n.createdAt).toLocaleString("en-IN")}{!n.isRead && " · Tap to mark read"}</span>
          </button>)}
        </>}
        <nav className={`fixed inset-x-0 bottom-0 z-30 mx-auto grid max-w-2xl border-t bg-white py-2 shadow-lg grid-cols-5`}>
          {navigation.map(([name, Icon], index) => <button key={name} aria-current={tab === index ? "page" : undefined}
            className="relative flex flex-col items-center gap-1 py-2 text-xs font-medium text-slate-500 aria-current:text-amber-700"
            onClick={() => { setTab(index); window.scrollTo(0, 0); void refresh(); }}>
            <Icon size={21}/>{name}
            {index === 3 && !!inbox?.unreadCount && <span className="absolute top-0 ml-8 rounded-full bg-red-600 px-1.5 text-white">{inbox.unreadCount}</span>}
          </button>)}
        </nav>
      </main>}
  </div>;
}
