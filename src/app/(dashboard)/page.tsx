import Link from "next/link";
import { redirect } from "next/navigation";
import { Briefcase, Building2, Settings, Users } from "lucide-react";
import { getCurrentUser, hasPermission, ROLE_LABELS } from "@/lib/rbac";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

export default async function DashboardHomePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const quickLinks = [
    {
      title: "CRM",
      description: "Leads, customers, follow-ups & GST quotations for Joyous Industries",
      href: "/crm",
      icon: Briefcase,
      show: hasPermission(user.role, "leads:read"),
    },
    {
      title: "HRM",
      description: "Human Resource Management workspace for Joyous Industries",
      href: "/hrm",
      icon: Users,
      show: hasPermission(user.role, "hrm:read"),
    },
    {
      title: "Settings",
      description: "Company GSTIN, users, roles, and audit log",
      href: "/settings",
      icon: Settings,
      show: hasPermission(user.role, "settings:read"),
    },
  ].filter((q) => q.show);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Welcome, {user.name}
          </h1>
          <div className="text-sm text-slate-500 flex flex-wrap items-center gap-2 mt-1">
            <span>Joyous Industries workspace &bull; Role:</span>
            <Badge variant="warning">{ROLE_LABELS[user.role]}</Badge>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200 rounded-lg px-3 py-2">
          <Building2 className="h-4 w-4 text-amber-600" />
          <span>Ahmedabad, Gujarat (State Code: 24)</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {quickLinks.map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href}>
              <Card className="h-full transition-all hover:border-amber-400 hover:shadow-md">
                <CardHeader className="flex flex-row items-center gap-3 space-y-0">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <CardTitle className="text-base">{item.title}</CardTitle>
                    <CardDescription className="text-xs mt-1">
                      {item.description}
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="text-xs font-medium text-amber-700">
                  Open {item.title} &rarr;
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
