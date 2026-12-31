"use client";

import { useCallback, useEffect, useState } from "react";
import { Smartphone, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Sync = {
  canRelay: boolean;
  internet: { health: "ready" | "dns" | "unavailable"; address: string; code: string | null; until: number; expires: number;
    adminCode: string | null; adminUntil: number } | null;
  addresses: { name: string; address: string }[];
  active: { address: string; code: string; adminCode: string | null; adminUntil: number } | null;
};

export function PhoneSync() {
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState(false);
  const [status, setStatus] = useState<Sync>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState(false);
  const [error, setError] = useState("");

  const sync = useCallback(async (action?: "start" | "stop" | "wifi-admin-code" | "internet-start" | "internet-retry" | "internet-stop" | "internet-code" | "internet-admin-code", address?: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/settings/phone-sync", action ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, address }),
      } : { cache: "no-store" });
      if (res.status === 403) { setLocal(false); return; }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sync unavailable");
      setStatus(data);
      setSelected(current => data.active?.address ??
        (data.addresses.some((a: { address: string }) => a.address === current) ? current : data.addresses[0]?.address ?? ""));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach this PC.");
    } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    if (!["localhost:3000", "127.0.0.1:3000"].includes(location.host)) return;
    setLocal(true);
    void sync();
    const refresh = () => { if (!document.hidden) void sync(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [sync]);

  useEffect(() => {
    if (!open || busy || !(remote ? status?.internet : status?.active?.adminCode)) return;
    const timer = setTimeout(() => void sync(), 10000);
    return () => clearTimeout(timer);
  }, [open, remote, busy, status, sync]);

  if (!local) return null;
  const session = status?.active;
  const link = status?.internet;
  const ready = link?.health === "ready";
  return <Dialog open={open} onOpenChange={setOpen}>
    <Button variant="outline" size="sm" aria-label="Phone sync" onClick={() => { setOpen(true); void sync(); }}>
      <Smartphone className="size-4" />
      <span className="hidden sm:inline">Phone sync</span>
      {(session || ready) && <span className="size-2 rounded-full bg-emerald-500" />}
    </Button>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Phone sync</DialogTitle>
        <DialogDescription>Choose how your phone connects to this PC.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-2">
        <Button aria-pressed={!remote} variant={remote ? "outline" : "accent"} onClick={() => setRemote(false)}>Same Wi-Fi</Button>
        <Button aria-pressed={remote} variant={remote ? "accent" : "outline"} onClick={() => setRemote(true)}>Mobile data {ready && "· On"}</Button>
      </div>
      {remote ? <>
        {!status ? <p>Checking connection…</p> : !status.canRelay ?
          <p className="text-sm">To use mobile data, stop the demo server and start <b>run.bat</b> on this PC. Sign in with your regular credentials.</p>
        : link && !ready ? <>
          <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" role="status">
            <strong>Mobile data link not ready</strong>
            <p>{link.health === "dns" ? "The public address is not available in DNS yet." : "The internet link could not reach this PC."} Checking again automatically.</p>
            <p>New links can take several minutes to become available. Keep this panel open. Retry only if the problem persists. Replacing the link disconnects phones using the previous one.</p>
          </div>
          <Button disabled={busy} onClick={() => sync("internet-retry")}>{busy ? "Checking…" : "Retry mobile data link"}</Button>
          <Button variant="outline" disabled={busy} onClick={() => sync("internet-stop")}>Stop mobile data sync</Button>
        </> : link ? <>
          <div className="space-y-3 rounded-xl bg-slate-900 p-4 text-sm text-white">
            <p className="text-emerald-300">Connection verified · Link expires at {new Date(link.expires).toLocaleTimeString()}</p>
            <p className="select-all break-all font-medium">{link.address}</p>
            <Button variant="outline" onClick={() => navigator.clipboard.writeText(link.address).catch(() => setError("Select the link above to copy it."))}>Copy link</Button>
          </div>
          <p className="text-sm">Tap <b>Change PC</b> on your phone, paste the link and enter the code for your role. Then sign in with your own credentials.</p>
          <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <strong>Admin phone</strong>
            <p>Keep this code private. Pairing a new admin phone disconnects the previous admin phone.</p>
            {link.adminCode && <div>One use until {new Date(link.adminUntil).toLocaleTimeString()}
              <strong className="block select-all text-xl tracking-widest">{link.adminCode}</strong></div>}
            <Button disabled={busy} onClick={() => sync("internet-admin-code")}>Generate admin code</Button>
          </div>
          <div className="space-y-2 rounded-xl border p-4 text-sm">
            <strong>Employee phone</strong>
            {link.code ? <div>One use until {new Date(link.until).toLocaleTimeString()}
              <strong className="block select-all text-xl tracking-widest">{link.code}</strong></div> : <p>Employee code used or expired.</p>}
            <Button variant="outline" disabled={busy} onClick={() => sync("internet-code")}>Generate employee code</Button>
          </div>
          <Button variant="destructive" disabled={busy} onClick={() => sync("internet-stop")}>Stop mobile data sync</Button>
        </> : <>
          <p className="text-sm">For testing over mobile data or another Wi-Fi network. Start a public HTTPS link for up to 8 hours. Cloudflare handles the traffic, including sign-in and HR data. Use test accounts only.</p>
          <p className="text-sm">Keep this PC awake and online. Share the link and one-time code privately. Restarting changes the link.</p>
          <Button disabled={busy} onClick={() => sync("internet-start")}>{busy ? "Connecting…" : "Start mobile data sync"}</Button>
        </>}
      </> : <>
      {process.env.NODE_ENV === "development" ? (
        <p className="text-sm text-slate-600">Demo mode is on. The employee code shows two demo employees. Use the separate admin demo code to also show Demo admin.</p>
      ) : (
        <p className="text-sm text-slate-600">Pair your phone with the code for your role, then sign in with your work email and password.</p>
      )}
      {session ? <>
        <div className="rounded-xl bg-slate-900 p-5 text-white">
          <p className="flex items-center gap-2 text-sm text-emerald-300"><Wifi className="size-4"/> Wi-Fi sync is on</p>
          <div className="mt-4 flex flex-wrap justify-between gap-4">
            <div><p className="text-xs text-slate-300">PC address</p><strong className="text-xl tabular-nums">{session.address}</strong></div>
            <div><p className="text-xs text-slate-300">Employee code</p><strong className="text-xl tracking-widest">{session.code}</strong></div>
          </div>
        </div>
        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>{process.env.NODE_ENV === "development" ? "Admin demo code" : "Admin code"}</strong>
          {session.adminCode && <div>One use until {new Date(session.adminUntil).toLocaleTimeString()}
            <strong className="block select-all text-xl tracking-widest">{session.adminCode}</strong>
          </div>}
          <p>Keep this code private. Pairing a new admin phone disconnects the previous Wi-Fi admin phone.</p>
          <Button disabled={busy} onClick={() => sync("wifi-admin-code")}>
            {session.adminCode ? "Replace admin code" : "Generate admin code"}
          </Button>
        </div>
        <p className="text-sm text-slate-600">In Joyous Employee, tap <b>Change PC</b>, enter the PC address and tap <b>Connect</b>. Enter the pairing code, then sign in. If already paired as an employee, stop and restart Wi-Fi sync before pairing as admin. This disconnects all Wi-Fi phones.</p>
        <Button variant="outline" disabled={busy} onClick={() => sync("stop")}>Stop sync</Button>
      </> : <>
        <label className="space-y-2 text-sm font-medium">PC address
          <select className="mt-2 w-full rounded-lg border bg-white p-3" value={selected} onChange={e => setSelected(e.target.value)} disabled={busy}>
            {status?.addresses.map(a => <option key={a.address} value={a.address}>{a.name} · {a.address}</option>)}
          </select>
        </label>
        {status && !status.addresses.length && <p className="text-sm">Connect this PC to a private Wi-Fi or Ethernet network, then reopen this panel.</p>}
        <p className="text-sm text-slate-600">Start sync to generate a pairing code. Only share the code with employees you want to connect. Stopping sync disconnects Wi-Fi clients.</p>
        <Button disabled={busy || !selected} onClick={() => sync("start", selected)}>Start sync</Button>
      </>}
      </>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </DialogContent>
  </Dialog>;
}
