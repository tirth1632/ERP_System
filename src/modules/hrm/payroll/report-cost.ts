/** Current payroll stores gross plus employer charges. Older summary-only
 * months can contain just the charges, with no payroll items. */
export function payrollCost(gross: number, recordedCost: number) {
  const total = recordedCost >= gross ? recordedCost : gross + recordedCost;
  return Math.round(total * 100) / 100;
}
