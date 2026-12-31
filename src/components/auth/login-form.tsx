"use client";

import { useState } from "react";
import { ThemePicker } from "@/components/layout/theme-picker";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import {
  AlertCircle,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const DUMMY_LOGINS: Array<{
  role: string;
  name: string;
  email: string;
  badgeClass: string;
  employeeApp?: boolean;
}> = [
  {
    role: "Admin",
    name: "Rajesh Patel",
    email: "admin@joyousindustries.in",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
  },
  {
    role: "Sales Head",
    name: "Neha Desai",
    email: "manager@joyousindustries.in",
    badgeClass: "bg-blue-100 text-blue-800 border-blue-200",
  },
  {
    role: "Production Head",
    name: "Mahesh Prajapati",
    email: "mahesh.p@joyousindustries.in",
    badgeClass: "bg-purple-100 text-purple-800 border-purple-200",
  },
  {
    role: "Store Head",
    name: "Chirag Modi",
    email: "chirag.m@joyousindustries.in",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  {
    role: "Employee (Sales)",
    employeeApp: true,
    name: "Karan Shah",
    email: "exec@joyousindustries.in",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  },
  {
    role: "Employee (Plant)",
    employeeApp: true,
    name: "Suresh Thakor",
    email: "suresh.t@joyousindustries.in",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  },
];

export function LoginForm({ companyName, pairing, internet, multiple }: { multiple: boolean; companyName: string; pairing?: string | null; internet?: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/";
  const employeeLogin = !!pairing || callbackUrl === "/employee";
  const demoAccounts = employeeLogin ? DUMMY_LOGINS.filter(account =>
    account.employeeApp || (account.role === "Admin" && (pairing === "admin" || !pairing))) : DUMMY_LOGINS;
  const reason = searchParams.get("reason");

  const [company,setCompany]=useState(searchParams.get("company")==="main"?"":searchParams.get("company")??"");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needs2fa, setNeeds2fa] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(
    reason === "session_expired"
      ? "Your session expired or your permissions changed. Please sign in again."
      : reason === "password_updated"
      ? null
      : null
  );
  const [infoMsg] = useState<string | null>(
    reason === "password_updated"
      ? "Password updated! Please sign in with your new password."
      : null
  );

  async function performLogin(idValue: string, pwdValue: string, totpValue: string) {
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await signIn("credentials", {
        identifier: idValue.trim(),company:company.trim(),
        password: pwdValue,
        totpCode: totpValue.trim(),
        redirect: false,
      });

      if (res?.error) {
        const code = (res as { code?: string }).code;
        if (code === "ADMIN_PAIR_REQUIRED") {
          setErrorMsg("Pair this phone with the admin code from Phone sync on your PC.");
        } else if (code === "2FA_REQUIRED") {
          setNeeds2fa(true);
          setErrorMsg("Two-factor authentication is enabled on this account. Enter your 6-digit authenticator code.");
        } else if (code === "2FA_INVALID") {
          setNeeds2fa(true);
          setErrorMsg("Invalid 6-digit authenticator code. Please try again.");
        } else if (code === "ACCOUNT_LOCKED") {
          setErrorMsg("Too many failed login attempts. Account is temporarily locked; contact an Admin or wait 15 minutes.");
        } else if (code === "ACCOUNT_INACTIVE") {
          setErrorMsg("This account has been deactivated or exited. Contact your Administrator.");
        } else {
          setErrorMsg("Invalid email / mobile number or password.");
        }
        return;
      }

      if (res?.ok) {
        if (employeeLogin) {
          location.replace("/employee");
          return;
        }
        router.push(callbackUrl.startsWith("/") ? callbackUrl : "/");
        router.refresh();
      }
    } catch {
      setErrorMsg("Unable to sign in right now. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await performLogin(identifier, password, needs2fa ? totpCode : "");
  }

  async function handleDummyLogin(email: string) {
    setNeeds2fa(false);
    setTotpCode("");
    setShowPassword(false);
    setIdentifier(email);
    setPassword("Joyous@123");
    await performLogin(email, "Joyous@123", "");
  }

  const demoPanel = process.env.NODE_ENV === "development" && <div className={employeeLogin ? "mb-5 border-b border-slate-200 pb-4" : "mt-5 border-t border-slate-200 pt-4"}>
    <div className="flex items-center justify-between mb-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {employeeLogin ? "Demo accounts · Tap to sign in" : "Quick Dummy Login (1-Click)"}
      </p>
      {!employeeLogin && <span className="text-[10px] font-mono text-slate-400">
        Pw: Joyous@123
      </span>}
    </div>
    {pairing === "employee" && (
      <details className="mb-2 rounded-xl border border-indigo-300 bg-indigo-50 p-3 text-sm text-indigo-900">
        <summary className="cursor-pointer font-semibold">
          <ShieldCheck className="mr-1 inline size-4" /> Demo admin · Enter code
        </summary>
        <form action="/pair" method="post" className="mt-3 space-y-3">
          <p>On the PC, open Phone sync → Show admin demo code. Enter that code here, then tap Demo admin.</p>
          <Input name="code" aria-label="Admin demo code" type="password" inputMode="numeric"
            pattern="[0-9]{6}" maxLength={6} autoComplete="off" required placeholder="6-digit admin code" />
          <Button className="w-full" type="submit" disabled={loading}>Verify code</Button>
        </form>
      </details>
    )}
    <div className="grid grid-cols-2 gap-2">
      {demoAccounts.map((acc) => (
        <button
          key={acc.email}
          data-demo-admin={employeeLogin && acc.role === "Admin" || undefined}
          type="button"
          disabled={loading}
          onClick={() => void handleDummyLogin(acc.email)}
          className="flex flex-col items-start rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-2 text-left transition-colors hover:border-amber-400 hover:bg-amber-50/60 disabled:opacity-50"
        >
          <span
            className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${acc.badgeClass}`}
          >
            {employeeLogin && acc.role === "Admin" ? "Demo admin" : acc.role}
          </span>
          <span className="mt-1 text-xs font-medium text-slate-800 truncate w-full">
            {acc.name}
          </span>
          {!employeeLogin && <span className="text-[10px] text-slate-500 truncate w-full">
            {acc.email}
          </span>}
        </button>
      ))}
    </div>
    {employeeLogin && <p className="mt-2 text-xs text-slate-500">Demo actions are saved to this PC’s database.</p>}
  </div>;

  return (
    <div data-phone={employeeLogin || undefined} className="joy-login min-h-screen flex items-center justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-600 text-white shadow-lg shadow-amber-600/20">
            <Building2 className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-white">
            {companyName}
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            {employeeLogin ? "Employee app" : "Internal Operations, CRM & HRM Portal"}
          </p>
        </div>

        <Card className="border-slate-800 bg-white shadow-2xl">
          <CardHeader className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-xl text-slate-900">{internet && pairing === "admin" ? "Admin sign in" : "Sign in"}</CardTitle>
              <ThemePicker label />
            </div>
            <CardDescription>
              {employeeLogin ? "Use your work email or mobile number." : "Sign in once using your work email or registered mobile number."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {internet && pairing === "employee" && (
              <details className="mb-4 rounded-xl border border-indigo-300 bg-indigo-50 p-3 text-sm text-indigo-900">
                <summary className="cursor-pointer font-semibold">Switch to admin sign-in</summary>
                <form action="/pair" method="post" className="mt-3 space-y-3">
                  <p>On your PC, open Phone sync → Mobile data → Generate admin code.</p>
                  <Input name="code" aria-label="Admin pairing code" inputMode="numeric" type="password"
                    pattern="[0-9]{12}" maxLength={12} autoComplete="off" required placeholder="12-digit admin code" />
                  <Button type="submit" className="w-full" disabled={loading}>Verify admin code</Button>
                </form>
              </details>
            )}
            {employeeLogin && demoPanel}
            {!pairing&&<a href="/statement" className="mb-3 block text-sm text-indigo-600 underline">View commission statement</a>}
            <form onSubmit={handleSubmit} className="space-y-4">
              <details open={multiple || !!company} className="text-sm"><summary className="cursor-pointer">Company code (optional)</summary><Input className="mt-2" aria-label="Company code" placeholder="Leave blank for your main login" value={company} onChange={e=>setCompany(e.target.value)}/></details>
              {infoMsg && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
                  <span>{infoMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="identifier">Work Email or Mobile Number</Label>
                <div className="relative">
                  <Smartphone className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    id="identifier"
                    type="text"
                    autoComplete="username"
                    required
                    placeholder={employeeLogin ? "Email or phone number" : "name@joyousindustries.in or 98XXXXXXXX"}
                    className="pl-9"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    placeholder="Enter your password"
                    className="pl-9 pr-10"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 p-0.5"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {needs2fa && (
                <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                  <Label htmlFor="totpCode" className="text-amber-950 flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-amber-700" />
                    Authenticator 2FA Code
                  </Label>
                  <Input
                    id="totpCode"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoFocus
                    placeholder="6-digit code"
                    className="bg-white font-mono tracking-widest"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                  />
                </div>
              )}

              <Button
                type="submit"
                disabled={loading}
                className="w-full bg-amber-600 hover:bg-amber-700 text-white"
              >
                {loading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Signing in...
                  </>
                ) : (
                  "Sign In"
                )}
              </Button>
            </form>

            {!employeeLogin && demoPanel}

            <p className="mt-4 text-center text-[11px] text-slate-500">
              Forgot password or need portal access? Contact your System Administrator.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
