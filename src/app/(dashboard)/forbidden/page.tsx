import Link from "next/link";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { getCurrentUser } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function ForbiddenPage() {
  const user = await getCurrentUser();

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4">
      <Card className="w-full max-w-md border-rose-200 shadow-sm">
        <CardHeader className="text-center pb-3">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <CardTitle className="mt-3 text-xl text-slate-900">
            You do not have access
          </CardTitle>
          <CardDescription>
            This page or record is outside your current role&apos;s permissions or data scope.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          {user && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
              Signed in as <strong className="text-slate-900">{user.name}</strong> &bull;{" "}
              <span className="font-semibold text-amber-700">{user.roleName}</span>
              {user.departmentName ? ` (${user.departmentName})` : ""}
            </div>
          )}
          <p className="text-xs text-slate-500">
            If you believe you need access to this module, please contact your System Administrator.
          </p>
          <Link href="/" className="inline-block w-full">
            <Button className="w-full bg-slate-900 hover:bg-slate-800 text-white">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Go to My Dashboard
            </Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
