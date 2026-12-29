import { describe, expect, it } from "vitest";
import { getDefaultMatrixForRole } from "@/lib/rbac-matrix";
import { stockPermissions } from "@/modules/production/permissions";
import { movementSchema } from "@/modules/production/stock";
import { inquirySchema, productFamily } from "@/modules/crm/website-inquiry";

describe("Production inventory", () => {
  const rights = (role: string) => stockPermissions({ matrix:getDefaultMatrixForRole(role) });
  it("separates making goods from issuing stock and hides the ledger from assigned-only users", () => {
    expect(rights("ADMIN").kinds).toHaveLength(6);
    expect(rights("PRODUCTION_HEAD").kinds).toEqual(["PRODUCED"]);
    expect(rights("STORE_HEAD").kinds).toEqual(["OPENING","RECEIVED","DISPATCHED","DAMAGED","RECOUNT"]);
    expect(rights("SALES_HEAD")).toEqual({ view:true, kinds:[] });
    expect(rights("EMPLOYEE")).toEqual({ view:false, kinds:[] });
  });
  it("honors scopes, revocations and read-only previews", () => {
    const matrix = getDefaultMatrixForRole("ADMIN");
    expect(stockPermissions({ matrix, isViewAsPreview:true }).kinds).toEqual([]);
    expect(stockPermissions({ matrix:{ ...matrix, production:{...matrix.production,scope:"TEAM"} } }).view).toBe(false);
    expect(stockPermissions({ matrix:{ ...matrix, stock_inventory:{...matrix.stock_inventory,accessLevel:"NONE"} } }).view).toBe(false);
  });
  it("accepts zero counts but requires a balance and explanation for corrections", () => {
    const zero = { variantId:"demo", requestId:crypto.randomUUID(), quantity:"0" };
    expect(movementSchema.safeParse({ ...zero, kind:"OPENING" }).success).toBe(true);
    const correction = { ...zero, kind:"RECOUNT", expected:"5" };
    expect(movementSchema.safeParse(correction).success).toBe(false);
    expect(movementSchema.safeParse({ ...correction, note:"Physical count" }).success).toBe(true);
    expect(movementSchema.safeParse({ ...correction, note:"Physical count", expected:undefined }).success).toBe(false);
  });
  it("requires a positive decimal amount and a unique request identifier", () => {
    const entry = { variantId:"demo", kind:"DISPATCHED", requestId:crypto.randomUUID() };
    for (const quantity of ["0","-2","1.0001","1e4","NaN","100000000000"]) {
      expect(movementSchema.safeParse({ ...entry, quantity }).success).toBe(false);
    }
    expect(movementSchema.safeParse({ ...entry, quantity:"1.125" }).success).toBe(true);
    expect(movementSchema.safeParse({ ...entry, requestId:"", quantity:"1" }).success).toBe(false);
  });
});

describe("Website inquiry", () => {
  const inquiry = { fullName:"Test Buyer", companyName:"Test Co", phoneNumber:"+91 90000 00112",
    email:"BUYER@example.test", inquiryType:"Product Inquiry", message:"Please quote for 20 bags." };
  it("accepts the public form and strips caller-supplied owner and stage", () => {
    const result = inquirySchema.parse({ ...inquiry, assignedToId:"admin", stage:"WON" });
    expect(result.email).toBe("buyer@example.test");
    expect(result).not.toHaveProperty("assignedToId");
    expect(result).not.toHaveProperty("stage");
  });
  it("rejects spam, invalid contacts and incomplete messages", () => {
    for (const changes of [{ websiteHoneypot:"bot" },{ phoneNumber:"--------" },{ email:"bad" },{ message:"short" }])
      expect(inquirySchema.safeParse({ ...inquiry, ...changes }).success).toBe(false);
  });
  it("links website grades and pack names to the right families without guessing at unrelated products", () => {
    expect(productFamily("JOYO FIX Tile Adhesive (T3 6003) (JF-6003)")).toBe("JF-TA");
    expect(productFamily("JOYO SHIELD / FIX 7002")).toBe("JS-WP");
    expect(productFamily("JOYO EPOX Epoxy Tile Grout (JE-GROUT)")).toBe("JE-GROUT");
  });
});
