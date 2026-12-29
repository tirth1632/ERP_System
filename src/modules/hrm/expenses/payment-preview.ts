// Mirror settlement order in createExpensePayoutBatch. Only previously paid
// advances are available to offset this batch. Keep arithmetic in paise.
export function previewPayments(
  claims: { id: string; employeeId: string; approvedAmount: number }[],
  advances: { employeeId: string; status: string; remainingAmount: number }[],
  selectedAdvances: { amount: number }[]
) {
  const balance = new Map<string, number>();
  for (const a of advances) {
    if (a.status !== "PAID") continue;
    balance.set(a.employeeId, (balance.get(a.employeeId) ?? 0) + Math.max(0, Math.round(a.remainingAmount * 100)));
  }
  const rows = new Map<string, { deduction: number; net: number }>();
  let gross = 0, deducted = 0;
  for (const c of [...claims].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    const amount = Math.round(c.approvedAmount * 100);
    const available = balance.get(c.employeeId) ?? 0;
    const used = Math.min(amount, available);
    balance.set(c.employeeId, available - used);
    gross += amount;
    deducted += used;
    rows.set(c.id, { deduction: used / 100, net: (amount - used) / 100 });
  }
  const added = selectedAdvances.reduce((sum,a) => sum + Math.round(a.amount * 100), 0);
  return { rows, gross: gross / 100, deducted: deducted / 100, added: added / 100, total: (gross - deducted + added) / 100 };
}
