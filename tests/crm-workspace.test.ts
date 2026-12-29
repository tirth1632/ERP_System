import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getDefaultMatrixForRole } from "@/lib/rbac-matrix";
import type { SessionUser } from "@/lib/rbac";
import CrmPage from "@/app/(dashboard)/crm/page";
import { createFollowUp, createQuotation, updateCustomer } from "@/modules/crm/crm.service";
import { endOfCrmDay } from "@/modules/crm/calculations";
import { updateCustomerSchema, updateLeadSchema, updateFollowUpSchema } from "@/modules/crm/validators";

const db = vi.hoisted(() => {
  const list = () => vi.fn().mockResolvedValue([]);
  const count = vi.fn().mockResolvedValue(0);
  return {
    current: vi.fn(),
    $transaction: vi.fn(),
    customerContact: { create: vi.fn(), update: vi.fn() },
    user: { findMany: list() }, lookupOption: { findMany: list() }, productVariant: { findMany: list() },
    lead: { count, findMany: list(), findFirst: vi.fn().mockResolvedValue(null),
      aggregate: vi.fn().mockResolvedValue({ _sum: { estimatedValue: 0 } }) },
    customer: { update: vi.fn(), count, findMany: list(), findFirst: vi.fn().mockResolvedValue(null) },
    followUp: { count, findMany: list() },
    quotation: { findMany: list(), aggregate: vi.fn().mockResolvedValue({ _sum: { grandTotal: 100 }, _count: { id: 1 } }) },
  };
});
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/rbac", async original => ({
  ...await original<typeof import("@/lib/rbac")>(), getCurrentUser: db.current,
}));
vi.mock("@/modules/shared/services/settings.service", () => ({
  getOrCreateCompanyProfile: async () => ({}), DEFAULT_QUOTE_TERMS: "", DEFAULT_WHATSAPP_TEMPLATES: {},
}));
function viewer(roleCode: string) {
  const user = { id: "viewer", roleCode, matrix: getDefaultMatrixForRole(roleCode) } as SessionUser;
  db.current.mockResolvedValue(user);
  return user;
}
beforeEach(() => vi.clearAllMocks());

it.each(["ADMIN", "SALES_HEAD"])("renders all four tabs for %s", async role => {
  viewer(role);
  const markup = renderToStaticMarkup(await CrmPage());
  for (const label of ["Leads (", "Customers (", "Follow-ups (", "Quotations (", "Open Quotations"]) {
    expect(markup).toContain(label);
  }
  for (const model of [db.lead, db.customer, db.followUp, db.quotation]) {
    expect(model.findMany.mock.calls[0][0].take).toBeUndefined();
  }
});
it("limits employee records and excludes quotation data", async () => {
  viewer("EMPLOYEE");
  const markup = renderToStaticMarkup(await CrmPage());
  expect(markup).not.toMatch(/trigger-quotations|Open Quotations|GST quotations/i);
  expect(db.quotation.aggregate).not.toHaveBeenCalled();
  expect(db.quotation.findMany).not.toHaveBeenCalled();
  expect(db.followUp.findMany.mock.calls[0][0].where.assignedToId).toBe("viewer");
  for (const model of [db.lead, db.customer]) {
    const query = model.findMany.mock.calls[0][0];
    expect(query.where.OR[0]).toEqual({ assignedToId: "viewer" });
    expect(query.select._count.select.quotations.where.id.in).toEqual([]);
  }
});
it.each(["STORE_HEAD", "PRODUCTION_HEAD", "EMPLOYEE"])("blocks %s without CRM access before data loading", async role => {
  viewer(role).matrix.crm.accessLevel = "NONE";
  await expect(CrmPage()).rejects.toThrow("NEXT_REDIRECT");
  expect(db.lead.findMany).not.toHaveBeenCalled();
});
it("rejects unavailable links before writing", async () => {
  const user = viewer("EMPLOYEE");
  await expect(createFollowUp(user, { leadId: "other", title: "Test", dueAt: new Date().toISOString() }))
    .rejects.toThrow("Linked lead unavailable");
  expect(db.lead.findFirst.mock.calls[0][0].where.OR[0]).toEqual({ assignedToId: user.id });
  await expect(createQuotation(viewer("ADMIN"), { customerId: "deleted", partyName: "Test",
    partyState: "Gujarat", partyStateCode: "24", status: "DRAFT", validUntil: "2027-01-01", items: [] }))
    .rejects.toThrow("Linked customer unavailable");
  expect(db.customer.findFirst.mock.calls[0][0].where.deletedAt).toBeNull();
});
it("uses the IST midnight boundary and validates contact and date inputs", () => {
  expect(endOfCrmDay(new Date("2026-12-25T18:30:00Z")).toISOString()).toBe("2026-12-26T18:29:59.999Z");
  expect(updateLeadSchema.safeParse({ phone: "abcdefgh" }).success).toBe(false);
  expect(updateCustomerSchema.safeParse({ contactPhone: "+91 98253 00001" }).success).toBe(true);
  expect(updateFollowUpSchema.safeParse({ id: "f", dueAt: "invalid" }).success).toBe(false);
});

function setupCustomer(contacts: object[]) {
  const customer = { id: "account", contacts, createdAt: new Date(), updatedAt: new Date() };
  db.customer.findFirst.mockResolvedValueOnce(customer);
  db.customer.update.mockResolvedValue(customer);
  db.$transaction.mockImplementation(callback => callback(db));
}

it("preserves a separate WhatsApp number when editing the customer phone", async () => {
  setupCustomer([{ id: "contact", phone: "9999999999", whatsappNumber: "8888888888" }]);
  await updateCustomer(viewer("ADMIN"), "account", { contactId: "contact", contactPhone: "7777777777" });
  expect(db.customerContact.update.mock.calls[0][0].data).toMatchObject({
    phone: "7777777777", whatsappNumber: undefined,
  });
});

it("creates the first primary contact on an existing customer", async () => {
  setupCustomer([]);
  await updateCustomer(viewer("SALES_HEAD"), "account", { contactName: "Primary", contactPhone: "9999999999" });
  expect(db.customerContact.create.mock.calls[0][0].data).toMatchObject({
    customerId: "account", name: "Primary", phone: "9999999999", isPrimary: true,
  });
});

it("rejects a stale contact ID without modifying another contact", async () => {
  setupCustomer([{ id: "new" }]);
  const result = await updateCustomer(viewer("ADMIN"), "account", { contactId: "old", contactName: "Test" });
  expect(result).toHaveProperty("error");
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("rejects conflicting GSTIN and billing state", () => {
  const gstin = "24AABCS1429B1Z5";
  expect(updateCustomerSchema.safeParse({ gstin, billingStateCode: "27" }).success).toBe(false);
  expect(updateCustomerSchema.safeParse({ gstin, billingStateCode: "24" }).success).toBe(true);
});

it("keeps the sales role preview read-only while showing the quotation tab", async () => {
  viewer("SALES_HEAD").isViewAsPreview = true;
  const page = await CrmPage();
  expect(page.props.permissions.canReadQuotes).toBe(true);
  for (const [key, value] of Object.entries(page.props.permissions)) {
    if (key !== "canReadQuotes") expect(value).toBe(false);
  }
  expect(renderToStaticMarkup(page)).not.toContain("Add Lead");
});
