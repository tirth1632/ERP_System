import {it,expect} from "vitest";
import {requiredQty,formulaSchema,canUse} from "@/modules/production/formula";

it("scales batch ingredients exactly and rounds up once to stock precision",()=>{
  expect(requiredQty("1.2","25","10")).toBe("3.000");
  expect(requiredQty("1","1","3")).toBe("0.334");
  expect(requiredQty("0.001","0.001","100")).toBe("0.001");
  expect(requiredQty("99999999999.999","3","3")).toBe("99999999999.999");
});
it("only permits inputs from earlier manufacturing stages",()=>{
  expect(canUse("SEMI","RAW")).toBe(true);
  expect(canUse("FINISHED","SEMI")).toBe(true);
  expect(canUse("FINISHED","RAW")).toBe(true);
  expect(canUse("RAW","RAW")).toBe(false);
  expect(canUse("SEMI","FINISHED")).toBe(false);
  expect(canUse("SEMI","SEMI")).toBe(false);
});
it("requires a positive yield and unique ingredients",()=>{
  const row={id:"cement",qty:"1.25"};
  const recipe={action:"formula",variantId:"mix",previous:null,yieldQty:"4",inputs:[row]};
  expect(formulaSchema.safeParse(recipe).success).toBe(true);
  for(const change of [{inputs:[]},{yieldQty:"0"},{inputs:[row,row]},{inputs:[{...row,qty:"0"}]}])
    expect(formulaSchema.safeParse({...recipe,...change}).success).toBe(false);
});
