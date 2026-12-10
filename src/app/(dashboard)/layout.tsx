import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/rbac";
import { getOrCreateCompanyProfile } from "@/modules/shared/services/settings.service";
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
    redirect("/login");
  }

  let companyName = "Joyous Industries";
  try {
    const profile = await getOrCreateCompanyProfile();
    companyName = profile.companyName;
  } catch {
    // Fallback if DB is not yet migrated during build/boot
  }

  return (
    <AppShell user={user} companyName={companyName}>
      <PostLoginLocationTracker userId={user.id} />
      {children}
    </AppShell>
  );
}
