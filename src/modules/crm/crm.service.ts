import { endOfCrmDay } from "@/modules/crm/calculations";
import {
  ActivityType,
  FollowUpStatus,
  LeadStage,
  LookupCategory,
  Prisma,
  QuotationStatus,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import { extractStateCodeFromGstin, findStateByNameOrCode } from "@/lib/states";
import {
  hasPermission,
  canAccessAssignedRecord,
  isRecordScopedToUser,
  ownershipWhereFilter,
  SessionUser,
} from "@/lib/rbac";
import {
  DEFAULT_QUOTE_TERMS,
  DEFAULT_WHATSAPP_TEMPLATES,
  getOrCreateCompanyProfile,
  WhatsAppTemplates,
} from "@/modules/shared/services/settings.service";
import {
  calculateQuotationTotals,
  extractMaxNumericSuffix,
} from "@/modules/crm/calculations";
import {
  createActivitySchema,
  createCustomerSchema,
  createFollowUpSchema,
  createLeadSchema,
  createQuotationSchema,
  updateCustomerSchema,
  updateFollowUpSchema,
  updateLeadSchema,
} from "@/modules/crm/validators";

import { generateNextLeadNumber } from "./lead-number";
const CUSTOMER_PREFIX = "JI-CUST-";

export function resolveDbUserId(userId?: string | null): string | null {
  if (!userId || userId === "guest-admin") return null;
  return userId;
}

function quoteScopeWhere(user: SessionUser): Prisma.QuotationWhereInput {
  if (!hasPermission(user, "leads:read") || !hasPermission(user, "quotations:read")) {
    return { id: { in: [] } };
  }
  const cell = user.matrix.quotations_orders;
  if (cell.scope === "ALL" && !["ASSIGNED", "OWN"].includes(cell.accessLevel)) {
    return ownershipWhereFilter(user);
  }
  return { OR: [{ assignedToId: user.id }, { assignedToId: null, createdById: user.id }] };
}

function relatedCounts(user: SessionUser) {
  return {
    select: {
      activities: true,
      followUps: { where: followUpScopeWhere(user) },
      quotations: { where: { ...quoteScopeWhere(user), isLatestVersion: true } },
    },
  } as const;
}

async function checkLinks(user: SessionUser, input: { leadId?: string | null; customerId?: string | null }) {
  const scope = ownershipWhereFilter(user);
  if (input.leadId && !await prisma.lead.findFirst({
    where: { id: input.leadId, deletedAt: null, ...scope }, select: { id: true },
  })) throw new Error("Linked lead unavailable");
  if (input.customerId && !await prisma.customer.findFirst({
    where: { id: input.customerId, deletedAt: null, ...scope }, select: { id: true },
  })) throw new Error("Linked customer unavailable");
}

function followUpScopeWhere(user: SessionUser): Prisma.FollowUpWhereInput {
  if (!isRecordScopedToUser(user)) return {};
  return { assignedToId: user.id };
}

function resolveStateFields(stateInput?: string | null, codeInput?: string | null, gstin?: string | null) {
  const gstCode = extractStateCodeFromGstin(gstin);
  const found =
    findStateByNameOrCode(gstCode) ??
    findStateByNameOrCode(codeInput) ??
    findStateByNameOrCode(stateInput);
  return {
    state: found?.name ?? (stateInput?.trim() || null),
    stateCode: found?.code ?? (codeInput?.trim() || null),
  };
}

async function generateNextCustomerCode(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.customer.findMany({
    where: { customerCode: { startsWith: CUSTOMER_PREFIX } },
    select: { customerCode: true },
  });
  const nextSeq = extractMaxNumericSuffix(rows.map((r) => r.customerCode), CUSTOMER_PREFIX) + 1;
  return `${CUSTOMER_PREFIX}${String(nextSeq).padStart(3, "0")}`;
}

async function generateNextQuoteNumber(tx: Prisma.TransactionClient): Promise<string> {
  const profile = await tx.companyProfile.findUnique({
    where: { id: "default" },
    select: { quotePrefix: true, financialYear: true, quoteNextSeq: true },
  });
  const prefix = profile?.quotePrefix || "JI/QT";
  const fy = profile?.financialYear || "2026-27";
  let seq = profile?.quoteNextSeq ?? 1;

  while (true) {
    const candidate = `${prefix}/${fy}/${String(seq).padStart(4, "0")}`;
    const clash = await tx.quotation.findUnique({
      where: { quoteNumber: candidate },
      select: { id: true },
    });
    if (!clash) {
      if (profile) {
        await tx.companyProfile.update({
          where: { id: "default" },
          data: { quoteNextSeq: seq + 1 },
        });
      }
      return candidate;
    }
    seq += 1;
  }
}

async function resolveDefaultAssigneeId(
  preferredId: string | null | undefined,
  actorId: string
): Promise<string> {
  const candidate = resolveDbUserId(preferredId) ?? resolveDbUserId(actorId);
  if (candidate) return candidate;

  const fallback = await prisma.user.findFirst({
    where: { isActive: true },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  if (!fallback) {
    throw new Error("No active user found to assign follow-up");
  }
  return fallback.id;
}

// ==========================================
// SUMMARY & MASTERS
// ==========================================

export async function getCrmSummary(user: SessionUser) {
  const leadScope = ownershipWhereFilter(user);
  const custScope = ownershipWhereFilter(user);
  const quoteScope = quoteScopeWhere(user);
  const fuScope = followUpScopeWhere(user);

  const now = new Date();
  const endOfToday = endOfCrmDay(now);

  const [
    totalLeads,
    activeLeads,
    wonLeads,
    pipelineAgg,
    totalCustomers,
    dueFollowUps,
    overdueFollowUps,
    openQuotesAgg,
  ] = await Promise.all([
    prisma.lead.count({ where: { ...leadScope, deletedAt: null } }),
    prisma.lead.count({
      where: {
        ...leadScope,
        deletedAt: null,
        stage: { notIn: [LeadStage.WON, LeadStage.LOST] },
      },
    }),
    prisma.lead.count({
      where: { ...leadScope, deletedAt: null, stage: LeadStage.WON },
    }),
    prisma.lead.aggregate({
      where: {
        ...leadScope,
        deletedAt: null,
        stage: { notIn: [LeadStage.WON, LeadStage.LOST] },
      },
      _sum: { estimatedValue: true },
    }),
    prisma.customer.count({ where: { ...custScope, deletedAt: null } }),
    prisma.followUp.count({
      where: {
        ...fuScope,
        status: FollowUpStatus.PENDING,
        dueAt: { lte: endOfToday },
      },
    }),
    prisma.followUp.count({
      where: {
        ...fuScope,
        status: FollowUpStatus.PENDING,
        dueAt: { lt: now },
      },
    }),
    hasPermission(user, "quotations:read") ? prisma.quotation.aggregate({
      where: {
        ...quoteScope,
        isLatestVersion: true,
        status: { in: [QuotationStatus.DRAFT, QuotationStatus.SENT] },
      },
      _count: { id: true },
      _sum: { grandTotal: true },
    }) : null,
  ]);

  return {
    totalLeads,
    activeLeads,
    wonLeads,
    pipelineValue: Number(pipelineAgg._sum.estimatedValue ?? 0),
    totalCustomers,
    dueFollowUps,
    overdueFollowUps,
    openQuotes: openQuotesAgg?._count.id ?? 0,
    openQuotesValue: Number(openQuotesAgg?._sum.grandTotal ?? 0),
  };
}

export async function getCrmMasters(user: SessionUser) {
  const [assignees, lookups, products, profile] = await Promise.all([
    prisma.user.findMany({
      where: {
        isActive: true,
        roleCode: { in: ["ADMIN", "SALES_HEAD", "EMPLOYEE"] },
      },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    }),
    prisma.lookupOption.findMany({
      where: { isActive: true },
      select: { id: true, category: true, label: true, code: true },
      orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
    }),
    prisma.productVariant.findMany({
      where: { isActive: true, product: { isActive: true, category: { not: "MANUFACTURING" } } },
      select: {
        id: true,
        sku: true,
        variantName: true,
        packSize: true,
        unit: true,
        basePrice: true,
        product: {
          select: {
            id: true,
            name: true,
            code: true,
            category: true,
            hsnCode: true,
            gstRate: true,
          },
        },
      },
      orderBy: [{ product: { name: "asc" } }, { variantName: "asc" }],
    }),
    getOrCreateCompanyProfile(),
  ]);

  const rawTemplates = profile.whatsappTemplates as Partial<WhatsAppTemplates> | null;

  return {
    assignees: assignees.sort((a, b) => Number(b.id === user.id) - Number(a.id === user.id)),
    leadSources: lookups.filter((l) => l.category === LookupCategory.LEAD_SOURCE),
    lostReasons: lookups.filter((l) => l.category === LookupCategory.LOST_REASON),
    products: Array.from(
      new Map(products.map((v) => [v.product.id, { id: v.product.id, name: v.product.name, code: v.product.code }])).values()
    ),
    variants: (hasPermission(user, "quotations:read") ? products : []).map((v) => ({
      id: v.id,
      sku: v.sku,
      variantName: v.variantName,
      packSize: v.packSize,
      unit: v.unit,
      basePrice: Number(v.basePrice),
      productId: v.product.id,
      productName: v.product.name,
      hsnCode: v.product.hsnCode,
      gstRate: Number(v.product.gstRate),
      displayLabel: `${v.product.name} - ${v.variantName} (${v.packSize})`,
    })),
    company: {
      companyName: profile.companyName,
      tagline: profile.tagline,
      gstin: profile.gstin,
      phone: profile.phone,
      email: profile.email,
      addressLine1: profile.addressLine1,
      addressLine2: profile.addressLine2,
      city: profile.city,
      state: profile.state,
      stateCode: profile.stateCode,
      pincode: profile.pincode,
      quoteDefaultTerms: profile.quoteDefaultTerms || DEFAULT_QUOTE_TERMS,
      whatsappTemplates: {
        ...DEFAULT_WHATSAPP_TEMPLATES,
        ...(rawTemplates ?? {}),
      },
    },
  };
}

// ==========================================
// LEADS
// ==========================================

function mapLeadRow(l: {
  id: string;
  leadNumber: string;
  name: string;
  company: string | null;
  phone: string;
  whatsappNumber: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  customerType: string;
  stage: LeadStage;
  priority: string;
  estimatedQty: string | null;
  estimatedValue: Prisma.Decimal | null;
  notes: string | null;
  isPossibleDuplicate: boolean;
  convertedCustomerId: string | null;
  convertedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  source: { id: string; label: string } | null;
  lostReason: { id: string; label: string } | null;
  lostReasonNote: string | null;
  assignedTo: { id: string; name: string } | null;
  products: Array<{ product: { id: string; name: string } }>;
  _count?: { followUps: number; activities: number; quotations: number };
}) {
  return {
    id: l.id,
    leadNumber: l.leadNumber,
    name: l.name,
    company: l.company,
    phone: l.phone,
    whatsappNumber: l.whatsappNumber,
    email: l.email,
    city: l.city,
    state: l.state,
    stateCode: l.stateCode,
    customerType: l.customerType,
    stage: l.stage,
    priority: l.priority,
    estimatedQty: l.estimatedQty,
    estimatedValue: l.estimatedValue !== null ? Number(l.estimatedValue) : null,
    notes: l.notes,
    isPossibleDuplicate: l.isPossibleDuplicate,
    convertedCustomerId: l.convertedCustomerId,
    convertedAt: l.convertedAt ? l.convertedAt.toISOString() : null,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
    source: l.source,
    lostReason: l.lostReason,
    lostReasonNote: l.lostReasonNote,
    assignedTo: l.assignedTo,
    products: l.products.map((p) => p.product),
    counts: l._count ?? { followUps: 0, activities: 0, quotations: 0 },
  };
}

export async function listLeads(
  user: SessionUser,
  params?: {
    search?: string;
    stage?: string;
    priority?: string;
    assignedToId?: string;
    limit?: number;
  }
) {
  const where: Prisma.LeadWhereInput = {
    ...ownershipWhereFilter(user),
    deletedAt: null,
  };

  if (params?.stage && params.stage !== "ALL") {
    if (params.stage === "ACTIVE") {
      where.stage = { notIn: [LeadStage.WON, LeadStage.LOST] };
    } else if (Object.values(LeadStage).includes(params.stage as LeadStage)) {
      where.stage = params.stage as LeadStage;
    }
  }

  if (params?.priority && params.priority !== "ALL") {
    where.priority = params.priority as Prisma.EnumPriorityFilter<"Lead">;
  }

  if (params?.assignedToId && params.assignedToId !== "ALL") {
    where.assignedToId = params.assignedToId;
  }

  const q = params?.search?.trim();
  if (q) {
    where.AND = [
      {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { company: { contains: q, mode: "insensitive" } },
          { leadNumber: { contains: q, mode: "insensitive" } },
          { phone: { contains: q } },
          { city: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
        ],
      },
    ];
  }

  const rows = await prisma.lead.findMany({
    where,
    take: params?.limit,
    orderBy: [{ updatedAt: "desc" }],
    select: {
      id: true,
      leadNumber: true,
      name: true,
      company: true,
      phone: true,
      whatsappNumber: true,
      email: true,
      city: true,
      state: true,
      stateCode: true,
      customerType: true,
      stage: true,
      priority: true,
      estimatedQty: true,
      estimatedValue: true,
      notes: true,
      isPossibleDuplicate: true,
      convertedCustomerId: true,
      convertedAt: true,
      createdAt: true,
      updatedAt: true,
      source: { select: { id: true, label: true } },
      lostReason: { select: { id: true, label: true } },
      lostReasonNote: true,
      assignedTo: { select: { id: true, name: true } },
      products: { select: { product: { select: { id: true, name: true } } } },
      _count: relatedCounts(user),
    },
  });

  return rows.map(mapLeadRow);
}

export async function getLeadDetail(user: SessionUser, id: string) {
  const lead = await prisma.lead.findFirst({
    where: { id, deletedAt: null },
    include: {
      source: { select: { id: true, label: true } },
      lostReason: { select: { id: true, label: true } },
      assignedTo: { select: { id: true, name: true } },
      convertedCustomer: { select: { id: true, customerCode: true, companyName: true } },
      products: { select: { product: { select: { id: true, name: true } } } },
      stageHistory: {
        orderBy: { createdAt: "desc" },
        take: 15,
        include: { changedBy: { select: { id: true, name: true } } },
      },
      activities: {
        orderBy: { activityDate: "desc" },
        take: 25,
        include: { createdBy: { select: { id: true, name: true } } },
      },
      followUps: {
        where: followUpScopeWhere(user),
        orderBy: [{ status: "asc" }, { dueAt: "asc" }],
        take: 20,
        include: { assignedTo: { select: { id: true, name: true } } },
      },
      quotations: {
        where: { ...quoteScopeWhere(user), isLatestVersion: true },
        orderBy: { quoteDate: "desc" },
        take: 10,
        select: {
          id: true,
          quoteNumber: true,
          status: true,
          grandTotal: true,
          quoteDate: true,
          validUntil: true,
        },
      },
    },
  });

  if (!lead) return { lead: null, forbidden: false };
  if (!canAccessAssignedRecord(user, lead.assignedToId, lead.createdById)) {
    return { lead: null, forbidden: true };
  }

  return {
    forbidden: false,
    lead: {
      ...mapLeadRow(lead),
      convertedCustomer: lead.convertedCustomer,
      stageHistory: lead.stageHistory.map((h) => ({
        id: h.id,
        fromStage: h.fromStage,
        toStage: h.toStage,
        note: h.note,
        changedBy: h.changedBy?.name ?? "System",
        createdAt: h.createdAt.toISOString(),
      })),
      activities: lead.activities.map((a) => ({
        id: a.id,
        type: a.type,
        subject: a.subject,
        description: a.description,
        outcome: a.outcome,
        activityDate: a.activityDate.toISOString(),
        createdBy: a.createdBy?.name ?? "System",
      })),
      followUps: lead.followUps.map((f) => ({
        id: f.id,
        title: f.title,
        notes: f.notes,
        dueAt: f.dueAt.toISOString(),
        status: f.status,
        completedAt: f.completedAt ? f.completedAt.toISOString() : null,
        assignedTo: f.assignedTo,
      })),
      quotations: lead.quotations.map((q) => ({
        id: q.id,
        quoteNumber: q.quoteNumber,
        status: q.status,
        grandTotal: Number(q.grandTotal),
        quoteDate: q.quoteDate.toISOString(),
        validUntil: q.validUntil.toISOString(),
      })),
    },
  };
}

export async function createLead(
  user: SessionUser,
  input: z.infer<typeof createLeadSchema>,
  request?: Request
) {
  const normPhone = normalizePhone(input.phone);
  const normEmail = normalizeEmail(input.email);
  const resolvedState = resolveStateFields(input.state, input.stateCode);
  const actorId = resolveDbUserId(user.id);
  const assignedToId = isRecordScopedToUser(user)
    ? actorId
    : resolveDbUserId(input.assignedToId) ?? actorId;

  const existingDuplicate = normPhone
    ? await prisma.lead.findFirst({
        where: { normalizedPhone: normPhone, deletedAt: null },
        select: { id: true },
      })
    : null;

  const created = await prisma.$transaction(async (tx) => {
    const leadNumber = await generateNextLeadNumber(tx);
    return tx.lead.create({
      data: {
        leadNumber,
        name: input.name.trim(),
        company: input.company?.trim() || null,
        phone: input.phone.trim(),
        normalizedPhone: normPhone,
        whatsappNumber: input.whatsappNumber?.trim() || input.phone.trim(),
        email: normEmail,
        city: input.city?.trim() || null,
        state: resolvedState.state,
        stateCode: resolvedState.stateCode,
        sourceId: input.sourceId || null,
        customerType: input.customerType,
        stage: input.stage,
        priority: input.priority,
        estimatedQty: input.estimatedQty?.trim() || null,
        estimatedValue: input.estimatedValue ?? null,
        notes: input.notes?.trim() || null,
        isPossibleDuplicate: Boolean(existingDuplicate),
        duplicateOfLeadId: existingDuplicate?.id ?? null,
        assignedToId,
        createdById: actorId,
        products: input.productIds?.length
          ? { create: input.productIds.map((productId) => ({ productId })) }
          : undefined,
        stageHistory: {
          create: {
            fromStage: null,
            toStage: input.stage,
            changedById: actorId,
            note: "Lead created",
          },
        },
      },
      include: {
        source: { select: { id: true, label: true } },
        lostReason: { select: { id: true, label: true } },
        assignedTo: { select: { id: true, name: true } },
        products: { select: { product: { select: { id: true, name: true } } } },
        _count: relatedCounts(user),
      },
    });
  });

  await logAudit({
    actorId: user.id,
    action: "CREATE",
    entityType: "Lead",
    entityId: created.id,
    after: { leadNumber: created.leadNumber, name: created.name, stage: created.stage },
    request,
  });

  return mapLeadRow(created);
}

export async function updateLead(
  user: SessionUser,
  id: string,
  input: z.infer<typeof updateLeadSchema>,
  request?: Request
) {
  const existing = await prisma.lead.findFirst({
    where: { id, deletedAt: null },
  });
  if (!existing) return { lead: null, notFound: true, forbidden: false };
  if (!canAccessAssignedRecord(user, existing.assignedToId, existing.createdById)) {
    return { lead: null, notFound: false, forbidden: true };
  }

  if (input.stage === LeadStage.LOST && !input.lostReasonId && !existing.lostReasonId) {
    throw new Error("Please select a Lost Reason when marking a lead as Lost");
  }

  const actorId = resolveDbUserId(user.id);
  const stageChanged = input.stage !== undefined && input.stage !== existing.stage;
  const resolvedState =
    input.state !== undefined || input.stateCode !== undefined
      ? resolveStateFields(input.state ?? existing.state, input.stateCode ?? existing.stateCode)
      : undefined;

  const updated = await prisma.$transaction(async (tx) => {
    if (input.productIds !== undefined) {
      await tx.leadProduct.deleteMany({ where: { leadId: id } });
      if (input.productIds.length > 0) {
        await tx.leadProduct.createMany({
          data: input.productIds.map((productId) => ({ leadId: id, productId })),
        });
      }
    }

    const row = await tx.lead.update({
      where: { id },
      data: {
        name: input.name !== undefined ? input.name.trim() : undefined,
        company: input.company !== undefined ? input.company?.trim() || null : undefined,
        phone: input.phone !== undefined ? input.phone.trim() : undefined,
        normalizedPhone: input.phone !== undefined ? normalizePhone(input.phone) : undefined,
        whatsappNumber:
          input.whatsappNumber !== undefined ? input.whatsappNumber?.trim() || null : undefined,
        email: input.email !== undefined ? normalizeEmail(input.email) : undefined,
        city: input.city !== undefined ? input.city?.trim() || null : undefined,
        state: resolvedState ? resolvedState.state : undefined,
        stateCode: resolvedState ? resolvedState.stateCode : undefined,
        sourceId: input.sourceId !== undefined ? input.sourceId || null : undefined,
        customerType: input.customerType,
        stage: input.stage,
        lostReasonId:
          input.stage && input.stage !== LeadStage.LOST
            ? null
            : input.lostReasonId !== undefined
            ? input.lostReasonId || null
            : undefined,
        lostReasonNote:
          input.stage && input.stage !== LeadStage.LOST
            ? null
            : input.lostReasonNote !== undefined
            ? input.lostReasonNote?.trim() || null
            : undefined,
        priority: input.priority,
        estimatedQty:
          input.estimatedQty !== undefined ? input.estimatedQty?.trim() || null : undefined,
        estimatedValue: input.estimatedValue !== undefined ? input.estimatedValue : undefined,
        notes: input.notes !== undefined ? input.notes?.trim() || null : undefined,
        assignedToId:
          input.assignedToId !== undefined && !isRecordScopedToUser(user)
            ? resolveDbUserId(input.assignedToId)
            : undefined,
      },
      include: {
        source: { select: { id: true, label: true } },
        lostReason: { select: { id: true, label: true } },
        assignedTo: { select: { id: true, name: true } },
        products: { select: { product: { select: { id: true, name: true } } } },
        _count: relatedCounts(user),
      },
    });

    if (stageChanged && input.stage) {
      await tx.leadStageHistory.create({
        data: {
          leadId: id,
          fromStage: existing.stage,
          toStage: input.stage,
          note:
            input.stageNote?.trim() ||
            (input.stage === LeadStage.LOST ? input.lostReasonNote?.trim() || "Marked Lost" : null),
          changedById: actorId,
        },
      });
    }

    return row;
  });

  await logAudit({
    actorId: user.id,
    action: stageChanged ? "STAGE_CHANGE" : "UPDATE",
    entityType: "Lead",
    entityId: id,
    before: { stage: existing.stage, priority: existing.priority },
    after: { stage: updated.stage, priority: updated.priority },
    request,
  });

  return { lead: mapLeadRow(updated), notFound: false, forbidden: false };
}

export async function convertLeadToCustomer(
  user: SessionUser,
  leadId: string,
  request?: Request
) {
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, deletedAt: null },
  });
  if (!lead) return { error: "Lead not found", status: 404 as const };
  if (!canAccessAssignedRecord(user, lead.assignedToId, lead.createdById)) {
    return { error: "Forbidden", status: 403 as const };
  }
  if (lead.convertedCustomerId) {
    return { error: "Lead is already converted to a customer", status: 409 as const };
  }

  const actorId = resolveDbUserId(user.id);
  const resolvedState = resolveStateFields(lead.state, lead.stateCode);

  const result = await prisma.$transaction(async (tx) => {
    const customerCode = await generateNextCustomerCode(tx);
    const customer = await tx.customer.create({
      data: {
        customerCode,
        companyName: lead.company?.trim() || lead.name,
        customerType: lead.customerType,
        billingCity: lead.city,
        billingState: resolvedState.state,
        billingStateCode: resolvedState.stateCode,
        shippingSameAsBilling: true,
        assignedToId: lead.assignedToId ?? actorId,
        createdById: actorId,
        contacts: {
          create: {
            name: lead.name,
            designation: "Primary Contact",
            phone: lead.phone,
            normalizedPhone: lead.normalizedPhone,
            whatsappNumber: lead.whatsappNumber || lead.phone,
            email: lead.email,
            isPrimary: true,
          },
        },
      },
    });

    await tx.lead.update({
      where: { id: lead.id, AND: { convertedCustomerId: null, deletedAt: null } },
      data: {
        stage: LeadStage.WON,
        convertedCustomerId: customer.id,
        convertedAt: new Date(),
      },
    });

    if (lead.stage !== LeadStage.WON) {
      await tx.leadStageHistory.create({
        data: {
          leadId: lead.id,
          fromStage: lead.stage,
          toStage: LeadStage.WON,
          note: `Converted to customer ${customer.customerCode}`,
          changedById: actorId,
        },
      });
    }

    await Promise.all([
      tx.activity.updateMany({
        where: { leadId: lead.id, customerId: null },
        data: { customerId: customer.id },
      }),
      tx.followUp.updateMany({
        where: { leadId: lead.id, customerId: null },
        data: { customerId: customer.id },
      }),
      tx.quotation.updateMany({
        where: { leadId: lead.id, customerId: null },
        data: { customerId: customer.id },
      }),
    ]);

    return customer;
  });

  await logAudit({
    actorId: user.id,
    action: "CONVERT",
    entityType: "Lead",
    entityId: lead.id,
    after: { customerId: result.id, customerCode: result.customerCode },
    request,
  });

  return { customerId: result.id, customerCode: result.customerCode, status: 201 as const };
}

export async function softDeleteLead(user: SessionUser, id: string, request?: Request) {
  const existing = await prisma.lead.findFirst({ where: { id, deletedAt: null } });
  if (!existing) return { notFound: true, forbidden: false };
  if (!canAccessAssignedRecord(user, existing.assignedToId, existing.createdById)) {
    return { notFound: false, forbidden: true };
  }

  await prisma.lead.update({ where: { id }, data: { deletedAt: new Date() } });
  await logAudit({
    actorId: user.id,
    action: "DELETE",
    entityType: "Lead",
    entityId: id,
    before: { leadNumber: existing.leadNumber, name: existing.name },
    request,
  });

  return { notFound: false, forbidden: false };
}

// ==========================================
// CUSTOMERS
// ==========================================

function mapCustomerRow(c: {
  id: string;
  customerCode: string;
  companyName: string;
  customerType: string;
  gstin: string | null;
  pan: string | null;
  billingLine1: string | null;
  billingLine2: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingStateCode: string | null;
  billingPincode: string | null;
  creditLimit: Prisma.Decimal | null;
  creditDays: number | null;
  createdAt: Date;
  updatedAt: Date;
  assignedTo: { id: string; name: string } | null;
  contacts: Array<{
    id: string;
    name: string;
    designation: string | null;
    phone: string;
    whatsappNumber: string | null;
    email: string | null;
    isPrimary: boolean;
  }>;
  _count?: { quotations: number; followUps: number; activities: number };
}) {
  return {
    id: c.id,
    customerCode: c.customerCode,
    companyName: c.companyName,
    customerType: c.customerType,
    gstin: c.gstin,
    pan: c.pan,
    billingLine1: c.billingLine1,
    billingLine2: c.billingLine2,
    billingCity: c.billingCity,
    billingState: c.billingState,
    billingStateCode: c.billingStateCode,
    billingPincode: c.billingPincode,
    creditLimit: c.creditLimit !== null ? Number(c.creditLimit) : null,
    creditDays: c.creditDays,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    assignedTo: c.assignedTo,
    contacts: c.contacts,
    primaryContact: c.contacts.find((ct) => ct.isPrimary) ?? c.contacts[0] ?? null,
    counts: c._count ?? { quotations: 0, followUps: 0, activities: 0 },
  };
}

export async function listCustomers(
  user: SessionUser,
  params?: { search?: string; customerType?: string; limit?: number }
) {
  const where: Prisma.CustomerWhereInput = {
    ...ownershipWhereFilter(user),
    deletedAt: null,
  };

  if (params?.customerType && params.customerType !== "ALL") {
    where.customerType = params.customerType as Prisma.EnumCustomerTypeFilter<"Customer">;
  }

  const q = params?.search?.trim();
  if (q) {
    where.AND = [
      {
        OR: [
          { companyName: { contains: q, mode: "insensitive" } },
          { customerCode: { contains: q, mode: "insensitive" } },
          { gstin: { contains: q, mode: "insensitive" } },
          { billingCity: { contains: q, mode: "insensitive" } },
          {
            contacts: {
              some: {
                OR: [
                  { name: { contains: q, mode: "insensitive" } },
                  { phone: { contains: q } },
                ],
              },
            },
          },
        ],
      },
    ];
  }

  const rows = await prisma.customer.findMany({
    where,
    take: params?.limit,
    orderBy: [{ updatedAt: "desc" }],
    select: {
      id: true,
      customerCode: true,
      companyName: true,
      customerType: true,
      gstin: true,
      pan: true,
      billingLine1: true,
      billingLine2: true,
      billingCity: true,
      billingState: true,
      billingStateCode: true,
      billingPincode: true,
      creditLimit: true,
      creditDays: true,
      createdAt: true,
      updatedAt: true,
      assignedTo: { select: { id: true, name: true } },
      contacts: {
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          name: true,
          designation: true,
          phone: true,
          whatsappNumber: true,
          email: true,
          isPrimary: true,
        },
      },
      _count: relatedCounts(user),
    },
  });

  return rows.map(mapCustomerRow);
}

export async function getCustomerDetail(user: SessionUser, id: string) {
  const customer = await prisma.customer.findFirst({
    where: { id, deletedAt: null },
    include: {
      assignedTo: { select: { id: true, name: true } },
      contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
      activities: {
        orderBy: { activityDate: "desc" },
        take: 25,
        include: { createdBy: { select: { id: true, name: true } } },
      },
      followUps: {
        where: followUpScopeWhere(user),
        orderBy: [{ status: "asc" }, { dueAt: "asc" }],
        take: 20,
        include: { assignedTo: { select: { id: true, name: true } } },
      },
      quotations: {
        where: { ...quoteScopeWhere(user), isLatestVersion: true },
        orderBy: { quoteDate: "desc" },
        take: 15,
        select: {
          id: true,
          quoteNumber: true,
          status: true,
          grandTotal: true,
          quoteDate: true,
          validUntil: true,
        },
      },
    },
  });

  if (!customer) return { customer: null, forbidden: false };
  if (!canAccessAssignedRecord(user, customer.assignedToId, customer.createdById)) {
    return { customer: null, forbidden: true };
  }

  return {
    forbidden: false,
    customer: {
      ...mapCustomerRow(customer),
      activities: customer.activities.map((a) => ({
        id: a.id,
        type: a.type,
        subject: a.subject,
        description: a.description,
        outcome: a.outcome,
        activityDate: a.activityDate.toISOString(),
        createdBy: a.createdBy?.name ?? "System",
      })),
      followUps: customer.followUps.map((f) => ({
        id: f.id,
        title: f.title,
        notes: f.notes,
        dueAt: f.dueAt.toISOString(),
        status: f.status,
        completedAt: f.completedAt ? f.completedAt.toISOString() : null,
        assignedTo: f.assignedTo,
      })),
      quotations: customer.quotations.map((q) => ({
        id: q.id,
        quoteNumber: q.quoteNumber,
        status: q.status,
        grandTotal: Number(q.grandTotal),
        quoteDate: q.quoteDate.toISOString(),
        validUntil: q.validUntil.toISOString(),
      })),
    },
  };
}

export async function createCustomer(
  user: SessionUser,
  input: z.infer<typeof createCustomerSchema>,
  request?: Request
) {
  const actorId = resolveDbUserId(user.id);
  const assignedToId = isRecordScopedToUser(user)
    ? actorId
    : resolveDbUserId(input.assignedToId) ?? actorId;

  const gstin = input.gstin ? input.gstin.trim().toUpperCase() : null;
  const resolvedState = resolveStateFields(input.billingState, input.billingStateCode, gstin);

  const created = await prisma.$transaction(async (tx) => {
    const customerCode = await generateNextCustomerCode(tx);
    return tx.customer.create({
      data: {
        customerCode,
        companyName: input.companyName.trim(),
        customerType: input.customerType,
        gstin,
        pan: input.pan ? input.pan.trim().toUpperCase() : gstin ? gstin.slice(2, 12) : null,
        billingLine1: input.billingLine1?.trim() || null,
        billingLine2: input.billingLine2?.trim() || null,
        billingCity: input.billingCity?.trim() || null,
        billingState: resolvedState.state,
        billingStateCode: resolvedState.stateCode,
        billingPincode: input.billingPincode?.trim() || null,
        shippingSameAsBilling: true,
        creditLimit: input.creditLimit ?? null,
        creditDays: input.creditDays ?? null,
        assignedToId,
        createdById: actorId,
        contacts: {
          create: {
            name: input.contactName.trim(),
            designation: input.contactDesignation?.trim() || null,
            phone: input.contactPhone.trim(),
            normalizedPhone: normalizePhone(input.contactPhone),
            whatsappNumber: input.contactPhone.trim(),
            email: normalizeEmail(input.contactEmail),
            isPrimary: true,
          },
        },
      },
      include: {
        assignedTo: { select: { id: true, name: true } },
        contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
        _count: relatedCounts(user),
      },
    });
  });

  await logAudit({
    actorId: user.id,
    action: "CREATE",
    entityType: "Customer",
    entityId: created.id,
    after: { customerCode: created.customerCode, companyName: created.companyName },
    request,
  });

  return mapCustomerRow(created);
}

export async function updateCustomer(
  user: SessionUser,
  id: string,
  input: z.infer<typeof updateCustomerSchema>,
  request?: Request
) {
  const existing = await prisma.customer.findFirst({
    where: { id, deletedAt: null },
    include: { contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] } },
  });
  if (!existing) return { customer: null, notFound: true, forbidden: false };
  if (!canAccessAssignedRecord(user, existing.assignedToId, existing.createdById)) {
    return { customer: null, notFound: false, forbidden: true };
  }

  const gstin =
    input.gstin !== undefined ? (input.gstin ? input.gstin.trim().toUpperCase() : null) : existing.gstin;
  const resolvedState = resolveStateFields(
    input.billingState ?? existing.billingState,
    input.billingStateCode ?? existing.billingStateCode,
    gstin
  );

  const primaryContact = input.contactId
    ? existing.contacts.find(contact => contact.id === input.contactId)
    : existing.contacts[0];
  if (input.contactId && !primaryContact) {
    return { error: "Contact changed. Reload the customer and try again." } as const;
  }
  if (!primaryContact && (input.contactName || input.contactPhone || input.contactDesignation || input.contactEmail)
    && (!input.contactName || !input.contactPhone)) {
    return { error: "Provide both a name and phone number for the primary contact." } as const;
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (!primaryContact && input.contactName && input.contactPhone) {
      await tx.customerContact.create({
        data: {
          customerId: id,
          name: input.contactName,
          designation: input.contactDesignation || null,
          phone: input.contactPhone,
          normalizedPhone: normalizePhone(input.contactPhone),
          whatsappNumber: input.contactPhone,
          email: normalizeEmail(input.contactEmail),
          isPrimary: true,
        },
      });
    }
    if (
      primaryContact &&
      (input.contactName !== undefined ||
        input.contactPhone !== undefined ||
        input.contactEmail !== undefined ||
        input.contactDesignation !== undefined)
    ) {
      await tx.customerContact.update({
        where: { id: primaryContact.id },
        data: {
          name: input.contactName !== undefined ? input.contactName.trim() : undefined,
          designation:
            input.contactDesignation !== undefined
              ? input.contactDesignation?.trim() || null
              : undefined,
          phone: input.contactPhone !== undefined ? input.contactPhone.trim() : undefined,
          normalizedPhone:
            input.contactPhone !== undefined ? normalizePhone(input.contactPhone) : undefined,
          whatsappNumber: input.contactPhone && (
            !primaryContact.whatsappNumber ||
            normalizePhone(primaryContact.whatsappNumber) === normalizePhone(primaryContact.phone)
          ) ? input.contactPhone.trim() : undefined,
          email:
            input.contactEmail !== undefined ? normalizeEmail(input.contactEmail) : undefined,
        },
      });
    }

    return tx.customer.update({
      where: { id },
      data: {
        companyName: input.companyName !== undefined ? input.companyName.trim() : undefined,
        customerType: input.customerType,
        gstin: input.gstin !== undefined ? gstin : undefined,
        pan:
          input.pan !== undefined
            ? input.pan
              ? input.pan.trim().toUpperCase()
              : null
            : undefined,
        billingLine1:
          input.billingLine1 !== undefined ? input.billingLine1?.trim() || null : undefined,
        billingLine2:
          input.billingLine2 !== undefined ? input.billingLine2?.trim() || null : undefined,
        billingCity:
          input.billingCity !== undefined ? input.billingCity?.trim() || null : undefined,
        billingState: resolvedState.state,
        billingStateCode: resolvedState.stateCode,
        billingPincode:
          input.billingPincode !== undefined ? input.billingPincode?.trim() || null : undefined,
        creditLimit: input.creditLimit !== undefined ? input.creditLimit : undefined,
        creditDays: input.creditDays !== undefined ? input.creditDays : undefined,
        assignedToId:
          input.assignedToId !== undefined && !isRecordScopedToUser(user)
            ? resolveDbUserId(input.assignedToId)
            : undefined,
      },
      include: {
        assignedTo: { select: { id: true, name: true } },
        contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
        _count: relatedCounts(user),
      },
    });
  });

  await logAudit({
    actorId: user.id,
    action: "UPDATE",
    entityType: "Customer",
    entityId: id,
    after: { companyName: updated.companyName, gstin: updated.gstin },
    request,
  });

  return { customer: mapCustomerRow(updated), notFound: false, forbidden: false };
}

export async function softDeleteCustomer(user: SessionUser, id: string, request?: Request) {
  const existing = await prisma.customer.findFirst({ where: { id, deletedAt: null } });
  if (!existing) return { notFound: true, forbidden: false };
  if (!canAccessAssignedRecord(user, existing.assignedToId, existing.createdById)) {
    return { notFound: false, forbidden: true };
  }

  await prisma.customer.update({ where: { id }, data: { deletedAt: new Date() } });
  await logAudit({
    actorId: user.id,
    action: "DELETE",
    entityType: "Customer",
    entityId: id,
    before: { customerCode: existing.customerCode, companyName: existing.companyName },
    request,
  });

  return { notFound: false, forbidden: false };
}

// ==========================================
// ACTIVITIES & FOLLOW-UPS
// ==========================================

export async function createActivity(
  user: SessionUser,
  input: z.infer<typeof createActivitySchema>,
  request?: Request
) {
  if (input.leadId) {
    const lead = await prisma.lead.findFirst({
      where: { id: input.leadId, deletedAt: null },
      select: { assignedToId: true, createdById: true },
    });
    if (!lead) return { error: "Lead not found", status: 404 as const };
    if (!canAccessAssignedRecord(user, lead.assignedToId, lead.createdById)) {
      return { error: "Forbidden", status: 403 as const };
    }
  }

  if (input.customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: input.customerId, deletedAt: null },
      select: { assignedToId: true, createdById: true },
    });
    if (!customer) return { error: "Customer not found", status: 404 as const };
    if (!canAccessAssignedRecord(user, customer.assignedToId, customer.createdById)) {
      return { error: "Forbidden", status: 403 as const };
    }
  }

  const actorId = resolveDbUserId(user.id);
  if (input.quotationId && !await prisma.quotation.findFirst({
    where: { AND: [{ id: input.quotationId }, quoteScopeWhere(user)] }, select: { id: true },
  })) return { error: "Quotation unavailable", status: 404 as const };
  const created = await prisma.activity.create({
    data: {
      type: input.type,
      subject: input.subject.trim(),
      description: input.description?.trim() || null,
      outcome: input.outcome?.trim() || null,
      activityDate: input.activityDate ? new Date(input.activityDate) : new Date(),
      leadId: input.leadId || null,
      customerId: input.customerId || null,
      quotationId: input.quotationId || null,
      createdById: actorId,
    },
    include: { createdBy: { select: { id: true, name: true } } },
  });

  await logAudit({
    actorId: user.id,
    action: "CREATE",
    entityType: "Activity",
    entityId: created.id,
    after: { type: created.type, subject: created.subject },
    request,
  });

  return {
    status: 201 as const,
    activity: {
      id: created.id,
      type: created.type,
      subject: created.subject,
      description: created.description,
      outcome: created.outcome,
      activityDate: created.activityDate.toISOString(),
      createdBy: created.createdBy?.name ?? "System",
    },
  };
}

export async function listFollowUps(
  user: SessionUser,
  params?: { filter?: string; limit?: number }
) {
  const where: Prisma.FollowUpWhereInput = {
    ...followUpScopeWhere(user),
  };

  const now = new Date();
  const endOfToday = endOfCrmDay(now);

  const filter = params?.filter ?? "PENDING";
  if (filter === "DUE") {
    where.status = FollowUpStatus.PENDING;
    where.dueAt = { lte: endOfToday };
  } else if (filter === "PENDING") {
    where.status = FollowUpStatus.PENDING;
  } else if (filter === "COMPLETED") {
    where.status = FollowUpStatus.COMPLETED;
  }

  const rows = await prisma.followUp.findMany({
    where,
    take: params?.limit,
    orderBy:
      filter === "COMPLETED" ? [{ completedAt: "desc" }] : [{ status: "asc" }, { dueAt: "asc" }],
    select: {
      id: true,
      title: true,
      notes: true,
      dueAt: true,
      status: true,
      completedAt: true,
      lead: {
        select: { id: true, leadNumber: true, name: true, company: true, phone: true },
      },
      customer: {
        select: {
          id: true,
          customerCode: true,
          companyName: true,
          contacts: {
            where: { isPrimary: true },
            take: 1,
            select: { phone: true, name: true },
          },
        },
      },
      assignedTo: { select: { id: true, name: true } },
    },
  });

  return rows.map((f) => ({
    id: f.id,
    title: f.title,
    notes: f.notes,
    dueAt: f.dueAt.toISOString(),
    status: f.status,
    completedAt: f.completedAt ? f.completedAt.toISOString() : null,
    lead: f.lead,
    customer: f.customer
      ? {
          id: f.customer.id,
          customerCode: f.customer.customerCode,
          companyName: f.customer.companyName,
          phone: f.customer.contacts[0]?.phone ?? null,
        }
      : null,
    assignedTo: f.assignedTo,
  }));
}

export async function createFollowUp(
  user: SessionUser,
  input: z.infer<typeof createFollowUpSchema>,
  request?: Request
) {
  await checkLinks(user, input);
  const actorId = resolveDbUserId(user.id);
  const assignedToId = isRecordScopedToUser(user)
    ? await resolveDefaultAssigneeId(user.id, user.id)
    : await resolveDefaultAssigneeId(input.assignedToId, user.id);

  const created = await prisma.followUp.create({
    data: {
      title: input.title.trim(),
      notes: input.notes?.trim() || null,
      dueAt: new Date(input.dueAt),
      status: FollowUpStatus.PENDING,
      leadId: input.leadId || null,
      customerId: input.customerId || null,
      assignedToId,
      createdById: actorId,
    },
    select: {
      id: true,
      title: true,
      notes: true,
      dueAt: true,
      status: true,
      completedAt: true,
      lead: { select: { id: true, leadNumber: true, name: true, company: true, phone: true } },
      customer: {
        select: {
          id: true,
          customerCode: true,
          companyName: true,
          contacts: { where: { isPrimary: true }, take: 1, select: { phone: true } },
        },
      },
      assignedTo: { select: { id: true, name: true } },
    },
  });

  await logAudit({
    actorId: user.id,
    action: "CREATE",
    entityType: "FollowUp",
    entityId: created.id,
    after: { title: created.title, dueAt: created.dueAt },
    request,
  });

  return {
    id: created.id,
    title: created.title,
    notes: created.notes,
    dueAt: created.dueAt.toISOString(),
    status: created.status,
    completedAt: null,
    lead: created.lead,
    customer: created.customer
      ? {
          id: created.customer.id,
          customerCode: created.customer.customerCode,
          companyName: created.customer.companyName,
          phone: created.customer.contacts[0]?.phone ?? null,
        }
      : null,
    assignedTo: created.assignedTo,
  };
}

export async function updateFollowUp(
  user: SessionUser,
  input: z.infer<typeof updateFollowUpSchema>,
  request?: Request
) {
  const existing = await prisma.followUp.findUnique({ where: { id: input.id } });
  if (!existing) return { error: "Follow-up not found", status: 404 as const };
  if (!canAccessAssignedRecord(user, existing.assignedToId, existing.createdById)) {
    return { error: "Forbidden", status: 403 as const };
  }

  const actorId = resolveDbUserId(user.id);
  const nextStatus = input.status ?? existing.status;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.followUp.update({
      where: { id: input.id, status: existing.status },
      data: {
        status: nextStatus,
        completedAt:
          nextStatus === FollowUpStatus.COMPLETED
            ? existing.completedAt ?? new Date()
            : nextStatus === FollowUpStatus.PENDING
            ? null
            : existing.completedAt,
        title: input.title !== undefined ? input.title.trim() : undefined,
        notes: input.notes !== undefined ? input.notes?.trim() || null : undefined,
        dueAt: input.dueAt ? new Date(input.dueAt) : undefined,
      },
      select: {
        id: true,
        title: true,
        notes: true,
        dueAt: true,
        status: true,
        completedAt: true,
        lead: { select: { id: true, leadNumber: true, name: true, company: true, phone: true } },
        customer: {
          select: {
            id: true,
            customerCode: true,
            companyName: true,
            contacts: { where: { isPrimary: true }, take: 1, select: { phone: true } },
          },
        },
        assignedTo: { select: { id: true, name: true } },
      },
    });

    if (
      input.logActivity && existing.status !== FollowUpStatus.COMPLETED &&
      nextStatus === FollowUpStatus.COMPLETED &&
      (existing.leadId || existing.customerId)
    ) {
      await tx.activity.create({
        data: {
          type: ActivityType.CALL,
          subject: `Completed follow-up: ${row.title}`,
          description: row.notes,
          outcome: "Completed",
          leadId: existing.leadId,
          customerId: existing.customerId,
          createdById: actorId,
        },
      });
    }

    return row;
  });

  await logAudit({
    actorId: user.id,
    action: "UPDATE",
    entityType: "FollowUp",
    entityId: updated.id,
    before: { status: existing.status },
    after: { status: updated.status },
    request,
  });

  return {
    status: 200 as const,
    followUp: {
      id: updated.id,
      title: updated.title,
      notes: updated.notes,
      dueAt: updated.dueAt.toISOString(),
      status: updated.status,
      completedAt: updated.completedAt ? updated.completedAt.toISOString() : null,
      lead: updated.lead,
      customer: updated.customer
        ? {
            id: updated.customer.id,
            customerCode: updated.customer.customerCode,
            companyName: updated.customer.companyName,
            phone: updated.customer.contacts[0]?.phone ?? null,
          }
        : null,
      assignedTo: updated.assignedTo,
    },
  };
}

export async function deleteFollowUp(user: SessionUser, id: string, request?: Request) {
  const existing = await prisma.followUp.findUnique({ where: { id } });
  if (!existing) return { status: 404 as const, error: "Follow-up not found" };
  if (!canAccessAssignedRecord(user, existing.assignedToId, existing.createdById)) {
    return { status: 403 as const, error: "Forbidden" };
  }

  await prisma.followUp.delete({ where: { id } });
  await logAudit({
    actorId: user.id,
    action: "DELETE",
    entityType: "FollowUp",
    entityId: id,
    before: { title: existing.title },
    request,
  });

  return { status: 200 as const };
}

// ==========================================
// QUOTATIONS
// ==========================================

export async function listQuotations(
  user: SessionUser,
  params?: { search?: string; status?: string; limit?: number }
) {
  const where: Prisma.QuotationWhereInput = {
    ...quoteScopeWhere(user),
    isLatestVersion: true,
  };

  if (params?.status && params.status !== "ALL") {
    where.status = params.status as QuotationStatus;
  }

  const q = params?.search?.trim();
  if (q) {
    where.AND = [
      {
        OR: [
          { quoteNumber: { contains: q, mode: "insensitive" } },
          { partyName: { contains: q, mode: "insensitive" } },
          { partyGstin: { contains: q, mode: "insensitive" } },
          { partyState: { contains: q, mode: "insensitive" } },
        ],
      },
    ];
  }

  const rows = await prisma.quotation.findMany({
    where,
    take: params?.limit,
    orderBy: [{ quoteDate: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      quoteNumber: true,
      status: true,
      quoteDate: true,
      validUntil: true,
      leadId: true,
      customerId: true,
      partyName: true,
      partyGstin: true,
      partyState: true,
      partyStateCode: true,
      supplyType: true,
      subtotal: true,
      discountTotal: true,
      taxableAmount: true,
      cgstTotal: true,
      sgstTotal: true,
      igstTotal: true,
      grandTotal: true,
      assignedTo: { select: { id: true, name: true } },
      _count: { select: { items: true } },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    quoteNumber: row.quoteNumber,
    status: row.status,
    quoteDate: row.quoteDate.toISOString(),
    validUntil: row.validUntil.toISOString(),
    leadId: row.leadId,
    customerId: row.customerId,
    partyName: row.partyName,
    partyGstin: row.partyGstin,
    partyState: row.partyState,
    partyStateCode: row.partyStateCode,
    supplyType: row.supplyType,
    subtotal: Number(row.subtotal),
    discountTotal: Number(row.discountTotal),
    taxableAmount: Number(row.taxableAmount),
    cgstTotal: Number(row.cgstTotal),
    sgstTotal: Number(row.sgstTotal),
    igstTotal: Number(row.igstTotal),
    grandTotal: Number(row.grandTotal),
    assignedTo: row.assignedTo,
    itemCount: row._count.items,
  }));
}

export async function getQuotationDetail(user: SessionUser, id: string) {
  const quote = await prisma.quotation.findFirst({
    where: { AND: [{ id }, quoteScopeWhere(user)] },
    include: {
      assignedTo: { select: { id: true, name: true } },
      lead: { select: { id: true, leadNumber: true, name: true, phone: true } },
      customer: {
        select: {
          id: true,
          customerCode: true,
          companyName: true,
          contacts: { where: { isPrimary: true }, take: 1, select: { phone: true, name: true } },
        },
      },
      items: {
        orderBy: { sortOrder: "asc" },
        include: {
          productVariant: {
            select: {
              sku: true,
              packSize: true,
              product: { select: { name: true } },
            },
          },
        },
      },
    },
  });

  if (!quote) return { quotation: null, forbidden: false };
  if (!canAccessAssignedRecord(user, quote.assignedToId, quote.createdById)) {
    return { quotation: null, forbidden: true };
  }

  return {
    forbidden: false,
    quotation: {
      id: quote.id,
      quoteNumber: quote.quoteNumber,
      version: quote.version,
      status: quote.status,
      quoteDate: quote.quoteDate.toISOString(),
      validUntil: quote.validUntil.toISOString(),
      lead: quote.lead,
      customer: quote.customer
        ? {
            id: quote.customer.id,
            customerCode: quote.customer.customerCode,
            companyName: quote.customer.companyName,
            phone: quote.customer.contacts[0]?.phone ?? null,
          }
        : null,
      partyName: quote.partyName,
      partyGstin: quote.partyGstin,
      partyState: quote.partyState,
      partyStateCode: quote.partyStateCode,
      billingAddress: quote.billingAddress,
      shippingAddress: quote.shippingAddress,
      supplyType: quote.supplyType,
      subtotal: Number(quote.subtotal),
      discountTotal: Number(quote.discountTotal),
      taxableAmount: Number(quote.taxableAmount),
      cgstTotal: Number(quote.cgstTotal),
      sgstTotal: Number(quote.sgstTotal),
      igstTotal: Number(quote.igstTotal),
      roundOff: Number(quote.roundOff),
      grandTotal: Number(quote.grandTotal),
      termsAndConditions: quote.termsAndConditions,
      notes: quote.notes,
      assignedTo: quote.assignedTo,
      items: quote.items.map((item) => ({
        id: item.id,
        productVariantId: item.productVariantId,
        sku: item.productVariant.sku,
        packSize: item.productVariant.packSize,
        description: item.description,
        hsnCode: item.hsnCode,
        quantity: Number(item.quantity),
        unit: item.unit,
        rate: Number(item.rate),
        discountPercent: Number(item.discountPercent),
        discountAmount: Number(item.discountAmount),
        taxableAmount: Number(item.taxableAmount),
        gstRate: Number(item.gstRate),
        cgstRate: Number(item.cgstRate),
        cgstAmount: Number(item.cgstAmount),
        sgstRate: Number(item.sgstRate),
        sgstAmount: Number(item.sgstAmount),
        igstRate: Number(item.igstRate),
        igstAmount: Number(item.igstAmount),
        lineTotal: Number(item.lineTotal),
      })),
    },
  };
}

export async function createQuotation(
  user: SessionUser,
  input: z.infer<typeof createQuotationSchema>,
  request?: Request
) {
  await checkLinks(user, input);
  const variantIds = Array.from(new Set(input.items.map((i) => i.productVariantId)));
  const [variants, profile] = await Promise.all([
    prisma.productVariant.findMany({
      where: { id: { in: variantIds }, isActive: true, product: { isActive: true, category: { not: "MANUFACTURING" } } },
      include: { product: { select: { name: true, hsnCode: true, gstRate: true } } },
    }),
    getOrCreateCompanyProfile(),
  ]);

  const variantMap = new Map(variants.map((v) => [v.id, v]));
  for (const item of input.items) {
    if (!variantMap.has(item.productVariantId)) {
      throw new Error("One or more selected product variants do not exist");
    }
  }

  const gstin = input.partyGstin ? input.partyGstin.trim().toUpperCase() : null;
  const resolvedState = resolveStateFields(input.partyState, input.partyStateCode, gstin);
  const partyState = resolvedState.state || input.partyState.trim();
  const partyStateCode = resolvedState.stateCode || input.partyStateCode.trim();

  const calc = calculateQuotationTotals({
    companyStateCode: profile.stateCode || "24",
    partyStateCode,
    items: input.items.map((item) => {
      const v = variantMap.get(item.productVariantId)!;
      return {
        quantity: item.quantity,
        rate: item.rate,
        discountPercent: item.discountPercent,
        gstRate: Number(v.product.gstRate),
      };
    }),
  });

  if (user.roleCode === "SALES_HEAD") {
    const maxPct = Number((profile as { salesMaxDiscountPercent?: unknown }).salesMaxDiscountPercent ?? 15);
    const highestPct = Math.max(0, ...calc.lines.map((l) => l.discountPercent));
    if (highestPct > maxPct) {
      throw new Error(
        `DISCOUNT_LIMIT_EXCEEDED: Line discount ${highestPct}% exceeds the Sales Head limit of ${maxPct}%. Ask an Admin to issue higher discounts.`
      );
    }
  }

  const actorId = resolveDbUserId(user.id);
  const assignedToId = isRecordScopedToUser(user)
    ? actorId
    : resolveDbUserId(input.assignedToId) ?? actorId;

  const created = await prisma.$transaction(async (tx) => {
    const quoteNumber = await generateNextQuoteNumber(tx);
    const quote = await tx.quotation.create({
      data: {
        baseQuoteNumber: quoteNumber,
        quoteNumber,
        version: 1,
        isLatestVersion: true,
        status: input.status,
        validUntil: new Date(input.validUntil),
        leadId: input.leadId || null,
        customerId: input.customerId || null,
        partyName: input.partyName.trim(),
        partyGstin: gstin,
        partyState,
        partyStateCode,
        billingAddress: input.billingAddress?.trim() || null,
        shippingAddress: input.shippingAddress?.trim() || null,
        supplyType: calc.supplyType,
        subtotal: calc.subtotal,
        discountTotal: calc.discountTotal,
        taxableAmount: calc.taxableAmount,
        cgstTotal: calc.cgstTotal,
        sgstTotal: calc.sgstTotal,
        igstTotal: calc.igstTotal,
        roundOff: calc.roundOff,
        grandTotal: calc.grandTotal,
        termsAndConditions:
          input.termsAndConditions?.trim() || profile.quoteDefaultTerms || DEFAULT_QUOTE_TERMS,
        notes: input.notes?.trim() || null,
        assignedToId,
        createdById: actorId,
        items: {
          create: input.items.map((item, idx) => {
            const v = variantMap.get(item.productVariantId)!;
            const line = calc.lines[idx];
            return {
              productVariantId: v.id,
              description:
                item.description?.trim() ||
                `${v.product.name} - ${v.variantName} (${v.packSize})`,
              hsnCode: v.product.hsnCode,
              quantity: line.quantity,
              unit: v.unit,
              rate: line.rate,
              discountPercent: line.discountPercent,
              discountAmount: line.discountAmount,
              taxableAmount: line.taxableAmount,
              gstRate: line.gstRate,
              cgstRate: line.cgstRate,
              cgstAmount: line.cgstAmount,
              sgstRate: line.sgstRate,
              sgstAmount: line.sgstAmount,
              igstRate: line.igstRate,
              igstAmount: line.igstAmount,
              lineTotal: line.lineTotal,
              sortOrder: idx,
            };
          }),
        },
      },
      select: {
        id: true,
        quoteNumber: true,
        status: true,
        quoteDate: true,
        validUntil: true,
        leadId: true,
        customerId: true,
        partyName: true,
        partyGstin: true,
        partyState: true,
        partyStateCode: true,
        supplyType: true,
        subtotal: true,
        discountTotal: true,
        taxableAmount: true,
        cgstTotal: true,
        sgstTotal: true,
        igstTotal: true,
        grandTotal: true,
        assignedTo: { select: { id: true, name: true } },
        _count: { select: { items: true } },
      },
    });

    if (input.status === QuotationStatus.SENT && input.leadId) {
      const lead = await tx.lead.findFirst({
        where: { id: input.leadId, deletedAt: null, ...ownershipWhereFilter(user) },
        select: { id: true, stage: true },
      });
      if (
        lead &&
        (lead.stage === LeadStage.NEW ||
          lead.stage === LeadStage.CONTACTED ||
          lead.stage === LeadStage.SAMPLE_SITE_VISIT)
      ) {
        await tx.lead.update({
          where: { id: lead.id },
          data: { stage: LeadStage.QUOTATION_SENT },
        });
        await tx.leadStageHistory.create({
          data: {
            leadId: lead.id,
            fromStage: lead.stage,
            toStage: LeadStage.QUOTATION_SENT,
            note: `Quotation ${quoteNumber} sent`,
            changedById: actorId,
          },
        });
      }
    }

    return quote;
  });

  await logAudit({
    actorId: user.id,
    action: "CREATE",
    entityType: "Quotation",
    entityId: created.id,
    after: { quoteNumber: created.quoteNumber, grandTotal: Number(created.grandTotal) },
    request,
  });

  return {
    id: created.id,
    quoteNumber: created.quoteNumber,
    status: created.status,
    quoteDate: created.quoteDate.toISOString(),
    validUntil: created.validUntil.toISOString(),
    leadId: created.leadId,
    customerId: created.customerId,
    partyName: created.partyName,
    partyGstin: created.partyGstin,
    partyState: created.partyState,
    partyStateCode: created.partyStateCode,
    supplyType: created.supplyType,
    subtotal: Number(created.subtotal),
    discountTotal: Number(created.discountTotal),
    taxableAmount: Number(created.taxableAmount),
    cgstTotal: Number(created.cgstTotal),
    sgstTotal: Number(created.sgstTotal),
    igstTotal: Number(created.igstTotal),
    grandTotal: Number(created.grandTotal),
    assignedTo: created.assignedTo,
    itemCount: created._count.items,
  };
}

export async function updateQuotationStatus(
  user: SessionUser,
  id: string,
  status: QuotationStatus,
  request?: Request
) {
  const existing = await prisma.quotation.findFirst({ where: { AND: [{ id, isLatestVersion: true }, quoteScopeWhere(user)] } });
  if (!existing) return { error: "Quotation not found", status: 404 as const };
  if (!canAccessAssignedRecord(user, existing.assignedToId, existing.createdById)) {
    return { error: "Forbidden", status: 403 as const };
  }

  const actorId = resolveDbUserId(user.id);

  const updated = await prisma.$transaction(async (tx) => {
    const q = await tx.quotation.update({
      where: { id },
      data: { status },
      select: { id: true, quoteNumber: true, status: true, leadId: true },
    });

    if (status === QuotationStatus.SENT && existing.leadId) {
      const lead = await tx.lead.findFirst({
        where: { id: existing.leadId, deletedAt: null, ...ownershipWhereFilter(user) },
        select: { id: true, stage: true },
      });
      if (
        lead &&
        (lead.stage === LeadStage.NEW ||
          lead.stage === LeadStage.CONTACTED ||
          lead.stage === LeadStage.SAMPLE_SITE_VISIT)
      ) {
        await tx.lead.update({
          where: { id: lead.id },
          data: { stage: LeadStage.QUOTATION_SENT },
        });
        await tx.leadStageHistory.create({
          data: {
            leadId: lead.id,
            fromStage: lead.stage,
            toStage: LeadStage.QUOTATION_SENT,
            note: `Quotation ${existing.quoteNumber} marked Sent`,
            changedById: actorId,
          },
        });
      }
    }

    return q;
  });

  await logAudit({
    actorId: user.id,
    action: "UPDATE",
    entityType: "Quotation",
    entityId: id,
    before: { status: existing.status },
    after: { status: updated.status },
    request,
  });

  return { status: 200 as const, quotation: updated };
}

// ==========================================
// BOOTSTRAP FOR /crm PAGE
// ==========================================

export async function getCrmWorkspaceBootstrap(user: SessionUser) {
  const [summary, masters, leads, customers, followUps, quotations] = await Promise.all([
    getCrmSummary(user),
    getCrmMasters(user),
    listLeads(user),
    listCustomers(user),
    listFollowUps(user, { filter: "ALL" }),
    hasPermission(user, "quotations:read") ? listQuotations(user) : [],
  ]);

  return {
    summary,
    masters,
    leads,
    customers,
    followUps,
    quotations,
  };
}
