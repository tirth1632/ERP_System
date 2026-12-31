import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { getCurrentUser } from "@/lib/rbac";
import { getOrCreateCompanyProfile } from "@/modules/shared/services/settings.service";
import {choices} from "@/lib/company-access";
import { AppShell } from "@/components/layout/app-shell";
import { PostLoginLocationTracker } from "@/components/hrm/attendance/post-login-location-tracker";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) {
    const session = await auth();
    if (session?.user?.id) {
      redirect("/api/auth/session-expired");
    }
    redirect("/login");
  }
  if (user.mustChangePassword) {
    redirect("/change-password");
  }

  let companyName = "Company";
  let logoUrl: string | null = null;
  try {
    const profile = await prisma.companyProfile.findUnique({
      where: { id: "default" }, select: { companyName: true, logoUrl: true },
    }) ?? await getOrCreateCompanyProfile();
    companyName = profile.companyName;
    logoUrl = profile.logoUrl;
  } catch {
    // Fallback if DB is not yet migrated during build/boot
  }

  const pairing = (await headers()).get("x-joyous-pair");
  return (
    <AppShell spaces={await choices(user)} user={user} companyName={companyName} logoUrl={logoUrl}
      phoneAdmin={pairing === "admin"} phoneEditor={!!pairing && user.roleCode !== "ADMIN" && !user.isViewAsPreview}>
      <PostLoginLocationTracker userId={user.id} />
      {children}
    </AppShell>
  );
}
