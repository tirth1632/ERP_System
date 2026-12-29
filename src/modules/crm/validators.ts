import {
  ActivityType,
  CustomerType,
  FollowUpStatus,
  LeadStage,
  Priority,
  QuotationStatus,
} from "@prisma/client";
import { z } from "zod";

const phoneSchema = z.string().trim().max(25).refine(
  value => /^\+?[\d ()-]+$/.test(value) && /^\d{8,15}$/.test(value.replace(/\D/g, "")),
  "Enter a phone number with 8 to 15 digits"
);

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

export const createLeadSchema = z.object({
  name: z.string().trim().min(2, "Contact name is required").max(120),
  company: z.string().trim().max(150).optional().nullable(),
  phone: phoneSchema,
  whatsappNumber: phoneSchema.or(z.literal("")).optional().nullable(),
  email: z.string().trim().email("Invalid email").optional().or(z.literal("")).nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(100).optional().nullable(),
  stateCode: z.string().trim().max(4).optional().nullable(),
  sourceId: z.string().optional().nullable(),
  customerType: z.nativeEnum(CustomerType).default(CustomerType.DEALER),
  stage: z.nativeEnum(LeadStage).default(LeadStage.NEW),
  priority: z.nativeEnum(Priority).default(Priority.MEDIUM),
  estimatedQty: z.string().trim().max(80).optional().nullable(),
  estimatedValue: z.coerce.number().min(0).optional().nullable(),
  notes: z.string().trim().max(3600).optional().nullable(),
  assignedToId: z.string().optional().nullable(),
  productIds: z.array(z.string()).optional(),
});

export const updateLeadSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  company: z.string().trim().max(150).optional().nullable(),
  phone: phoneSchema.optional(),
  whatsappNumber: phoneSchema.or(z.literal("")).optional().nullable(),
  email: z.string().trim().email().optional().or(z.literal("")).nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(100).optional().nullable(),
  stateCode: z.string().trim().max(4).optional().nullable(),
  sourceId: z.string().optional().nullable(),
  customerType: z.nativeEnum(CustomerType).optional(),
  stage: z.nativeEnum(LeadStage).optional(),
  lostReasonId: z.string().optional().nullable(),
  lostReasonNote: z.string().trim().max(500).optional().nullable(),
  stageNote: z.string().trim().max(500).optional().nullable(),
  priority: z.nativeEnum(Priority).optional(),
  estimatedQty: z.string().trim().max(80).optional().nullable(),
  estimatedValue: z.coerce.number().min(0).optional().nullable(),
  notes: z.string().trim().max(3600).optional().nullable(),
  assignedToId: z.string().optional().nullable(),
  productIds: z.array(z.string()).optional(),
});

export const createCustomerSchema = z.object({
  companyName: z.string().trim().min(2, "Company name is required").max(160),
  customerType: z.nativeEnum(CustomerType).default(CustomerType.DEALER),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(GSTIN_REGEX, "Invalid GSTIN format")
    .optional()
    .or(z.literal(""))
    .nullable(),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PAN_REGEX, "Invalid PAN format")
    .optional()
    .or(z.literal(""))
    .nullable(),
  billingLine1: z.string().trim().max(200).optional().nullable(),
  billingLine2: z.string().trim().max(200).optional().nullable(),
  billingCity: z.string().trim().max(100).optional().nullable(),
  billingState: z.string().trim().max(100).optional().nullable(),
  billingStateCode: z.string().trim().max(4).optional().nullable(),
  billingPincode: z.string().trim().max(12).optional().nullable(),
  creditLimit: z.coerce.number().min(0).optional().nullable(),
  creditDays: z.coerce.number().int().min(0).max(365).optional().nullable(),
  assignedToId: z.string().optional().nullable(),
  contactName: z.string().trim().min(2, "Primary contact name is required").max(120),
  contactDesignation: z.string().trim().max(100).optional().nullable(),
  contactPhone: phoneSchema,
  contactEmail: z.string().trim().email().optional().or(z.literal("")).nullable(),
}).refine(data => !data.gstin || !data.billingStateCode || data.gstin.startsWith(data.billingStateCode), {
  path: ["billingStateCode"], message: "Billing state must match the GSTIN",
});

export const updateCustomerSchema = z.object({
  companyName: z.string().trim().min(2).max(160).optional(),
  customerType: z.nativeEnum(CustomerType).optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(GSTIN_REGEX, "Invalid GSTIN format")
    .optional()
    .or(z.literal(""))
    .nullable(),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PAN_REGEX, "Invalid PAN format")
    .optional()
    .or(z.literal(""))
    .nullable(),
  billingLine1: z.string().trim().max(200).optional().nullable(),
  billingLine2: z.string().trim().max(200).optional().nullable(),
  billingCity: z.string().trim().max(100).optional().nullable(),
  billingState: z.string().trim().max(100).optional().nullable(),
  billingStateCode: z.string().trim().max(4).optional().nullable(),
  billingPincode: z.string().trim().max(12).optional().nullable(),
  creditLimit: z.coerce.number().min(0).optional().nullable(),
  creditDays: z.coerce.number().int().min(0).max(365).optional().nullable(),
  assignedToId: z.string().optional().nullable(),
  contactId: z.string().optional(),
  contactName: z.string().trim().min(2).max(120).optional(),
  contactDesignation: z.string().trim().max(100).optional().nullable(),
  contactPhone: phoneSchema.optional(),
  contactEmail: z.string().trim().email().optional().or(z.literal("")).nullable(),
}).refine(data => !data.gstin || !data.billingStateCode || data.gstin.startsWith(data.billingStateCode), {
  path: ["billingStateCode"], message: "Billing state must match the GSTIN",
});

export const createActivitySchema = z
  .object({
    type: z.nativeEnum(ActivityType),
    subject: z.string().trim().min(2, "Subject is required").max(200),
    description: z.string().trim().max(3000).optional().nullable(),
    outcome: z.string().trim().max(300).optional().nullable(),
    activityDate: z.string().datetime({ offset: true }).optional(),
    leadId: z.string().optional().nullable(),
    customerId: z.string().optional().nullable(),
    quotationId: z.string().optional().nullable(),
  })
  .refine((d) => Boolean(d.leadId || d.customerId), {
    message: "Activity must be linked to a lead or customer",
  });

export const createFollowUpSchema = z.object({
  title: z.string().trim().min(2, "Follow-up title is required").max(200),
  notes: z.string().trim().max(2000).optional().nullable(),
  dueAt: z.string().datetime({ offset: true, message: "A valid due date and time is required" }),
  leadId: z.string().optional().nullable(),
  customerId: z.string().optional().nullable(),
  assignedToId: z.string().optional().nullable(),
});

export const updateFollowUpSchema = z.object({
  id: z.string().min(1),
  status: z.nativeEnum(FollowUpStatus).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  dueAt: z.string().datetime({ offset: true }).optional(),
  logActivity: z.boolean().optional(),
});

export const quotationLineItemSchema = z.object({
  productVariantId: z.string().min(1, "Product variant is required"),
  description: z.string().trim().max(250).optional(),
  quantity: z.coerce.number().positive("Quantity must be greater than 0"),
  rate: z.coerce.number().min(0, "Rate cannot be negative"),
  discountPercent: z.coerce.number().min(0).max(100).default(0),
});

export const createQuotationSchema = z.object({
  leadId: z.string().optional().nullable(),
  customerId: z.string().optional().nullable(),
  partyName: z.string().trim().min(2, "Party name is required").max(180),
  partyGstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(GSTIN_REGEX, "Invalid GSTIN format")
    .optional()
    .or(z.literal(""))
    .nullable(),
  partyState: z.string().trim().min(2, "Party state is required").max(100),
  partyStateCode: z.string().trim().min(2, "State code is required").max(4),
  billingAddress: z.string().trim().max(500).optional().nullable(),
  shippingAddress: z.string().trim().max(500).optional().nullable(),
  validUntil: z.union([z.string().date(), z.string().datetime({ offset: true })]),
  status: z.enum(["DRAFT", "SENT"]).default("DRAFT"),
  termsAndConditions: z.string().trim().max(5000).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  assignedToId: z.string().optional().nullable(),
  items: z.array(quotationLineItemSchema).min(1, "Add at least one product item"),
}).refine(data => !data.partyGstin || data.partyGstin.startsWith(data.partyStateCode), {
  path: ["partyStateCode"], message: "Party state must match the GSTIN",
});

export const updateQuotationSchema = z.object({
  status: z.nativeEnum(QuotationStatus),
});
