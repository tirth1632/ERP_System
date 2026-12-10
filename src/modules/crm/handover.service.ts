import { QuotationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

/**
 * Clean CRM service interface consumed by HRM Exit Management for portfolio inspection and handover.
 */
export async function getCrmPortfolioForUser(userId: string | null) {
  if (!userId) {
    return {
      leadsCount: 0,
      customersCount: 0,
      openFollowupsCount: 0,
      openQuotesCount: 0,
      totalOpenItems: 0,
      sampleLeads: [],
      sampleCustomers: [],
    };
  }

  const [leads, customers, quotes] = await Promise.all([
    prisma.lead.findMany({
      where: { assignedToId: userId, deletedAt: null, stage: { notIn: ["WON", "LOST"] } },
      select: { id: true, leadNumber: true, name: true, company: true, stage: true },
      take: 25,
    }),
    prisma.customer.findMany({
      where: { assignedToId: userId, deletedAt: null },
      select: { id: true, customerCode: true, companyName: true },
      take: 25,
    }),
    prisma.quotation.count({
      where: {
        assignedToId: userId,
        status: { in: [QuotationStatus.DRAFT, QuotationStatus.SENT] },
        isLatestVersion: true,
      },
    }),
  ]);

  return {
    leadsCount: leads.length,
    customersCount: customers.length,
    openFollowupsCount: 0,
    openQuotesCount: quotes,
    totalOpenItems: leads.length + customers.length + quotes,
    sampleLeads: leads.slice(0, 5),
    sampleCustomers: customers.slice(0, 5),
  };
}

export async function reassignCrmPortfolioForExit(params: {
  fromUserId: string;
  toUserId: string;
  actorId: string;
  request?: Request;
}) {
  const [leadRes, custRes, quoteRes] = await prisma.$transaction([
    prisma.lead.updateMany({
      where: { assignedToId: params.fromUserId, deletedAt: null, stage: { notIn: ["WON", "LOST"] } },
      data: { assignedToId: params.toUserId },
    }),
    prisma.customer.updateMany({
      where: { assignedToId: params.fromUserId, deletedAt: null },
      data: { assignedToId: params.toUserId },
    }),
    prisma.quotation.updateMany({
      where: {
        assignedToId: params.fromUserId,
        status: { in: [QuotationStatus.DRAFT, QuotationStatus.SENT] },
      },
      data: { assignedToId: params.toUserId },
    }),
  ]);

  await logAudit({
    actorId: params.actorId,
    action: "UPDATE",
    entityType: "CrmPortfolioHandover",
    entityId: params.fromUserId,
    after: {
      toUserId: params.toUserId,
      leadsMoved: leadRes.count,
      customersMoved: custRes.count,
      quotationsMoved: quoteRes.count,
    },
    request: params.request,
  });

  return {
    leadsMoved: leadRes.count,
    customersMoved: custRes.count,
    quotationsMoved: quoteRes.count,
  };
}
