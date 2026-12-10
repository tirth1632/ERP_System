import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, hasPermission } from "@/lib/rbac";
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  getLookupOptions,
  getOrCreateCompanyProfile,
  WhatsAppTemplates,
} from "@/modules/shared/services/settings.service";
import { SettingsClient } from "@/components/settings/settings-client";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "settings:read")) {
    redirect("/");
  }

  const [profile, lookups, users, auditLogs] = await Promise.all([
    getOrCreateCompanyProfile(),
    getLookupOptions(),
    prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: [{ role: "asc" }, { name: "asc" }],
    }),
    prisma.auditLog.findMany({
      include: {
        actor: { select: { name: true, email: true, role: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  const templates = (profile.whatsappTemplates as Partial<WhatsAppTemplates> | null) ?? {};

  return (
    <SettingsClient
      initialProfile={{
        ...profile,
        whatsappTemplates: {
          leadIntro: templates.leadIntro ?? DEFAULT_WHATSAPP_TEMPLATES.leadIntro,
          quoteShare: templates.quoteShare ?? DEFAULT_WHATSAPP_TEMPLATES.quoteShare,
          tdsShare: templates.tdsShare ?? DEFAULT_WHATSAPP_TEMPLATES.tdsShare,
          followUp: templates.followUp ?? DEFAULT_WHATSAPP_TEMPLATES.followUp,
        },
      }}
      initialLookups={lookups}
      initialUsers={users.map((u) => ({
        ...u,
        createdAt: u.createdAt.toISOString(),
      }))}
      initialAuditLogs={auditLogs.map((l) => ({
        id: l.id,
        action: l.action,
        entityType: l.entityType,
        entityId: l.entityId,
        createdAt: l.createdAt.toISOString(),
        actor: l.actor,
      }))}
      canEditSettings={hasPermission(user.role, "settings:write")}
      canManageUsers={hasPermission(user.role, "users:manage")}
    />
  );
}
