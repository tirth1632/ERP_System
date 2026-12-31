import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/rbac";
import { getOrCreateCompanyProfile } from "@/modules/shared/services/settings.service";
import { primary } from "@/lib/prisma";
import { LoginForm } from "@/components/auth/login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const requestHeaders = await headers();
  const pairing = requestHeaders.get("x-joyous-pair") ??
    (requestHeaders.get("host")?.endsWith(":8768") ? "employee" : null);
  const user = await getCurrentUser();
  if (user) {
    redirect(user.mustChangePassword ? "/change-password" : pairing ? "/employee" : "/");
  }

  let companyName = "Joyous";
  let multiple = false;
  try {
    multiple = !!await primary.companySpace.findFirst({ where: { ready: true }, select: { code: true } });
    if (!multiple) companyName = (await getOrCreateCompanyProfile()).companyName;
  } catch {
    // fallback name
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-950" />}>
      <LoginForm multiple={multiple} companyName={companyName} pairing={pairing}
        internet={requestHeaders.get("x-joyous-connection") === "internet"} />
    </Suspense>
  );
}
