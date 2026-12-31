import { EmployeeProfile } from "@/components/hrm/employee-profile";

export const dynamic = "force-dynamic";

export default async function EmployeeProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }> }) {
  const { id } = await params;
  return <EmployeeProfile id={id} account={(await searchParams).view === "payroll"} />;
}

