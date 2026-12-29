export default function HrmLoading() {
  return (
    <div role="status" className="space-y-5 motion-safe:animate-pulse">
      <span className="sr-only">Loading HRM</span>
      <div className="h-7 w-64 max-w-full rounded bg-slate-200" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-24 rounded-xl bg-slate-200" />
        ))}
      </div>
      <div className="h-10 rounded-lg bg-slate-200" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="h-20 rounded-xl border border-slate-200 bg-white" />
      ))}
    </div>
  );
}
