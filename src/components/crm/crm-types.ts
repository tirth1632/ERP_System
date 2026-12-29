import {
  ActivityType,
  CustomerType,
  FollowUpStatus,
  LeadStage,
  Priority,
  QuotationStatus,
  Role,
  SupplyType,
} from "@prisma/client";

export interface CrmSummaryDTO {
  totalLeads: number;
  activeLeads: number;
  wonLeads: number;
  pipelineValue: number;
  totalCustomers: number;
  dueFollowUps: number;
  overdueFollowUps: number;
  openQuotes: number;
  openQuotesValue: number;
}

export interface CrmMastersDTO {
  assignees: Array<{ id: string; name: string; role: Role }>;
  leadSources: Array<{ id: string; label: string; code: string }>;
  lostReasons: Array<{ id: string; label: string; code: string }>;
  products: Array<{ id: string; name: string; code: string }>;
  variants: Array<{
    id: string;
    sku: string;
    variantName: string;
    packSize: string;
    unit: string;
    basePrice: number;
    productId: string;
    productName: string;
    hsnCode: string;
    gstRate: number;
    displayLabel: string;
  }>;
  company: {
    companyName: string;
    tagline: string | null;
    gstin: string | null;
    phone: string | null;
    email: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string;
    state: string;
    stateCode: string;
    pincode: string | null;
    quoteDefaultTerms: string;
    whatsappTemplates: {
      leadIntro: string;
      quoteShare: string;
      tdsShare: string;
      followUp: string;
    };
  };
}

export interface LeadRowDTO {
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
  customerType: CustomerType | string;
  stage: LeadStage;
  priority: Priority | string;
  estimatedQty: string | null;
  estimatedValue: number | null;
  notes: string | null;
  isPossibleDuplicate: boolean;
  convertedCustomerId: string | null;
  convertedAt: string | null;
  createdAt: string;
  updatedAt: string;
  source: { id: string; label: string } | null;
  lostReason: { id: string; label: string } | null;
  lostReasonNote: string | null;
  assignedTo: { id: string; name: string } | null;
  products: Array<{ id: string; name: string }>;
  counts: { followUps: number; activities: number; quotations: number };
}

export interface ActivityDTO {
  id: string;
  type: ActivityType;
  subject: string;
  description: string | null;
  outcome: string | null;
  activityDate: string;
  createdBy: string;
}

export interface LeadDetailDTO extends LeadRowDTO {
  convertedCustomer: { id: string; customerCode: string; companyName: string } | null;
  stageHistory: Array<{
    id: string;
    fromStage: LeadStage | null;
    toStage: LeadStage;
    note: string | null;
    changedBy: string;
    createdAt: string;
  }>;
  activities: ActivityDTO[];
  followUps: Array<{
    id: string;
    title: string;
    notes: string | null;
    dueAt: string;
    status: FollowUpStatus;
    completedAt: string | null;
    assignedTo: { id: string; name: string };
  }>;
  quotations: Array<{
    id: string;
    quoteNumber: string;
    status: QuotationStatus;
    grandTotal: number;
    quoteDate: string;
    validUntil: string;
  }>;
}

export interface CustomerContactDTO {
  id: string;
  name: string;
  designation: string | null;
  phone: string;
  whatsappNumber: string | null;
  email: string | null;
  isPrimary: boolean;
}

export interface CustomerRowDTO {
  id: string;
  customerCode: string;
  companyName: string;
  customerType: CustomerType | string;
  gstin: string | null;
  pan: string | null;
  billingLine1: string | null;
  billingLine2: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingStateCode: string | null;
  billingPincode: string | null;
  creditLimit: number | null;
  creditDays: number | null;
  createdAt: string;
  updatedAt: string;
  assignedTo: { id: string; name: string } | null;
  contacts: CustomerContactDTO[];
  primaryContact: CustomerContactDTO | null;
  counts: { quotations: number; followUps: number; activities: number };
}

export interface CustomerDetailDTO extends CustomerRowDTO {
  activities: ActivityDTO[];
  followUps: Array<{
    id: string;
    title: string;
    notes: string | null;
    dueAt: string;
    status: FollowUpStatus;
    completedAt: string | null;
    assignedTo: { id: string; name: string };
  }>;
  quotations: Array<{
    id: string;
    quoteNumber: string;
    status: QuotationStatus;
    grandTotal: number;
    quoteDate: string;
    validUntil: string;
  }>;
}

export interface FollowUpRowDTO {
  id: string;
  title: string;
  notes: string | null;
  dueAt: string;
  status: FollowUpStatus;
  completedAt: string | null;
  lead: {
    id: string;
    leadNumber: string;
    name: string;
    company: string | null;
    phone: string;
  } | null;
  customer: {
    id: string;
    customerCode: string;
    companyName: string;
    phone: string | null;
  } | null;
  assignedTo: { id: string; name: string };
}

export interface QuotationRowDTO {
  id: string;
  quoteNumber: string;
  status: QuotationStatus;
  quoteDate: string;
  validUntil: string;
  leadId: string | null;
  customerId: string | null;
  partyName: string;
  partyGstin: string | null;
  partyState: string;
  partyStateCode: string;
  supplyType: SupplyType;
  subtotal: number;
  discountTotal: number;
  taxableAmount: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  grandTotal: number;
  assignedTo: { id: string; name: string } | null;
  itemCount: number;
}

export interface QuotationDetailDTO extends QuotationRowDTO {
  version: number;
  billingAddress: string | null;
  shippingAddress: string | null;
  roundOff: number;
  termsAndConditions: string | null;
  notes: string | null;
  lead: { id: string; leadNumber: string; name: string; phone: string } | null;
  customer: {
    id: string;
    customerCode: string;
    companyName: string;
    phone: string | null;
  } | null;
  items: Array<{
    id: string;
    productVariantId: string;
    sku: string;
    packSize: string;
    description: string;
    hsnCode: string;
    quantity: number;
    unit: string;
    rate: number;
    discountPercent: number;
    discountAmount: number;
    taxableAmount: number;
    gstRate: number;
    cgstRate: number;
    cgstAmount: number;
    sgstRate: number;
    sgstAmount: number;
    igstRate: number;
    igstAmount: number;
    lineTotal: number;
  }>;
}

export interface QuotePrefillTarget {
  leadId?: string;
  customerId?: string;
  partyName: string;
  partyGstin?: string | null;
  partyState?: string | null;
  partyStateCode?: string | null;
  billingAddress?: string | null;
}

export interface CrmPermissions {
  canWriteLeads: boolean;
  canDeleteLeads: boolean;
  canWriteCustomers: boolean;
  canDeleteCustomers: boolean;
  canWriteActivities: boolean;
  canReadQuotes: boolean;
  canWriteQuotes: boolean;
  canAssignOwner: boolean;
}
