export default function EmployeeProfileLoading() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-4 w-48 rounded bg-slate-200" />
      <div className="h-40 w-full rounded-xl bg-slate-200" />
      <div className="h-10 w-full rounded-lg bg-slate-200" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="h-64 rounded-xl bg-slate-200" />
        <div className="h-64 rounded-xl bg-slate-200" />
      </div>
    </div>
  );
}
