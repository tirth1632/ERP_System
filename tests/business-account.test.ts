import { expect, it } from "vitest";
import { accountAccess } from "@/modules/account/access";
import { getDefaultMatrixForRole } from "@/lib/rbac-matrix";
import { entrySchema, referenceKey, today } from "@/modules/account/ledger";

const sale = { id:"d8771514-6aa4-45de-aac9-0ec979ae2c8c",kind:"SALE" as const,
  party:"Example",reference:"INV-1",entryDate:today(),amount:"10.05" };

it("keeps company accounts separate from HRM and own-customer permissions",()=>{
  const user = (role:string)=>({matrix:getDefaultMatrixForRole(role),mustChangePassword:false});
  for(const role of ["EMPLOYEE","SALES_HEAD","STORE_HEAD","PRODUCTION_HEAD"]) expect(accountAccess(user(role)).view).toBe(false);
  const admin=user("ADMIN");
  expect(accountAccess(admin).voidEntry).toBe(true);
  expect(accountAccess({...admin,isViewAsPreview:true}).write).toBe(false);
  admin.matrix.accounting_billing.accessLevel="VIEW";
  expect(accountAccess(admin)).toEqual({view:true,write:false,voidEntry:false});
  admin.matrix.accounting_billing.accessLevel="EDIT";
  expect(accountAccess(admin)).toEqual({view:true,write:true,voidEntry:false});
});

it("validates transaction dates, currency precision and payment fields",()=>{
  expect(entrySchema.safeParse(sale).success).toBe(true);
  for(const change of [{amount:"0"},{amount:"-1"},{amount:"0.001"},{dueDate:"2000-01-01"},
    {entryDate:"9999-12-31"},{kind:"IN"},{invoiceId:sale.id},{kind:"OUT",bank:"  "}])
    expect(entrySchema.safeParse({...sale,...change}).success).toBe(false);
  expect(entrySchema.safeParse({...sale,kind:"IN",bank:"Current",invoiceId:sale.id}).success).toBe(true);
});

it("prevents duplicate invoice numbers and allows different suppliers to use the same bill number",()=>{
  expect(referenceKey(sale)).toBe(referenceKey({...sale,party:"Another",reference:"inv-1"}));
  const purchase={...sale,kind:"PURCHASE" as const};
  expect(referenceKey(purchase)).not.toBe(referenceKey({...purchase,party:"Another"}));
});
