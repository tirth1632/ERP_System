import { redirect } from "next/navigation";

export default async function LegacyEmployeePay({ params }: { params: Promise<{ id: string }> }) {
  redirect("/hrm/employees/" + encodeURIComponent((await params).id) + "?view=payroll");
}
