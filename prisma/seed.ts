import {
  ActivityType,
  CustomerType,
  FollowUpStatus,
  LeadStage,
  LookupCategory,
  PrismaClient,
  Priority,
  ProductCategory,
  QuotationStatus,
  Role,
  SupplyType,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { normalizeEmail, normalizePhone } from "../src/lib/phone";
import {
  DEFAULT_QUOTE_TERMS,
  DEFAULT_WHATSAPP_TEMPLATES,
} from "../src/modules/shared/services/settings.service";
import { seedHrm } from "./seed-hrm";
import { migrateAndSeedDemoPortalUsers } from "../src/lib/rbac-seed";
import { ensureDefaultOrgBranchesAndDemoSetup } from "../src/modules/settings/org-chart.service";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding Joyous Industries CRM...");

  // 1. Company Profile
  await prisma.companyProfile.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      companyName: "Joyous Industries",
      tagline: "Construction Chemicals & Building Material Solutions",
      gstin: "24AUKPP1387P1ZW",
      pan: "AUKPP1387P",
      email: "contact@joyousindustries.in",
      phone: "+91-9727590994",
      website: "https://joyousindustries.in",
      addressLine1: "216/2/2, C/O. Lalit Tiles Factory, Near Shree Ram Park",
      addressLine2: "Thakkarbapanagar",
      city: "Ahmedabad",
      state: "Gujarat",
      stateCode: "24",
      pincode: "382350",
      quotePrefix: "JI/QT",
      financialYear: "2026-27",
      quoteNextSeq: 6,
      quoteDefaultTerms: DEFAULT_QUOTE_TERMS,
      whatsappTemplates: DEFAULT_WHATSAPP_TEMPLATES as unknown as object,
    },
  });

  // 2. Demo Users (One per role + an extra Sales Executive for scoping demos)
  const passwordHash = await bcrypt.hash("Joyous@123", 10);

  const superAdmin = await prisma.user.upsert({
    where: { email: "admin@joyousindustries.in" },
    update: { role: Role.ADMIN, roleCode: "ADMIN" },
    create: {
      name: "Rajesh Patel",
      email: "admin@joyousindustries.in",
      passwordHash,
      phone: "+91-9727590994",
      mobileNormalized: "9727590994",
      role: Role.ADMIN,
      roleCode: "ADMIN",
    },
  });

  const salesManager = await prisma.user.upsert({
    where: { email: "manager@joyousindustries.in" },
    update: { role: Role.SALES_HEAD, roleCode: "SALES_HEAD" },
    create: {
      name: "Neha Desai",
      email: "manager@joyousindustries.in",
      passwordHash,
      phone: "+91-9825011223",
      mobileNormalized: "9825011223",
      role: Role.SALES_HEAD,
      roleCode: "SALES_HEAD",
    },
  });

  const salesExec1 = await prisma.user.upsert({
    where: { email: "exec@joyousindustries.in" },
    update: { role: Role.EMPLOYEE, roleCode: "EMPLOYEE" },
    create: {
      name: "Karan Shah",
      email: "exec@joyousindustries.in",
      passwordHash,
      phone: "+91-9898033445",
      mobileNormalized: "9898033445",
      role: Role.EMPLOYEE,
      roleCode: "EMPLOYEE",
    },
  });

  const salesExec2 = await prisma.user.upsert({
    where: { email: "exec2@joyousindustries.in" },
    update: { role: Role.EMPLOYEE, roleCode: "EMPLOYEE" },
    create: {
      name: "Priya Mehta",
      email: "exec2@joyousindustries.in",
      passwordHash,
      phone: "+91-9879055667",
      mobileNormalized: "9879055667",
      role: Role.EMPLOYEE,
      roleCode: "EMPLOYEE",
    },
  });

  await prisma.user.upsert({
    where: { email: "viewer@joyousindustries.in" },
    update: { role: Role.ADMIN, roleCode: "ADMIN" },
    create: {
      name: "Amit Joshi",
      email: "viewer@joyousindustries.in",
      passwordHash,
      phone: "+91-9824077889",
      mobileNormalized: "9824077889",
      role: Role.ADMIN,
      roleCode: "ADMIN",
    },
  });

  // 3. Lookup Options (Lead Sources & Lost Reasons)
  const leadSourcesData = [
    "Website",
    "WhatsApp",
    "Dealer Referral",
    "IndiaMART",
    "Exhibition",
    "Walk-in",
    "Cold Call",
  ];
  const sourceMap = new Map<string, string>();
  for (let i = 0; i < leadSourcesData.length; i++) {
    const label = leadSourcesData[i];
    const code = label.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
    const opt = await prisma.lookupOption.upsert({
      where: { category_code: { category: LookupCategory.LEAD_SOURCE, code } },
      update: {},
      create: {
        category: LookupCategory.LEAD_SOURCE,
        label,
        code,
        sortOrder: i + 1,
        isSystem: true,
      },
    });
    sourceMap.set(label, opt.id);
  }

  const lostReasonsData = [
    "Price Too High",
    "Bought Competitor Brand",
    "Project Delayed / Cancelled",
    "Credit Terms Mismatch",
    "Unresponsive After Follow-up",
    "Delivery Timeline Issue",
  ];
  const lostReasonMap = new Map<string, string>();
  for (let i = 0; i < lostReasonsData.length; i++) {
    const label = lostReasonsData[i];
    const code = label.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const opt = await prisma.lookupOption.upsert({
      where: { category_code: { category: LookupCategory.LOST_REASON, code } },
      update: {},
      create: {
        category: LookupCategory.LOST_REASON,
        label,
        code,
        sortOrder: i + 1,
        isSystem: true,
      },
    });
    lostReasonMap.set(label, opt.id);
  }

  // 4. Product Catalogue & Variants
  const catalogSeed = [
    {
      code: "JF-TA",
      name: "Joyo Fix Tile Adhesive",
      category: ProductCategory.TILE_ADHESIVE,
      description: "High-polymer modified cementitious tile & stone adhesive",
      hsnCode: "38245090",
      gstRate: 18,
      variants: [
        { sku: "JF-6003-20G", variantName: "T3 6003 Grey", packSize: "20 kg", unit: "BAG", basePrice: 460, mrp: 560 },
        { sku: "JF-6004-20W", variantName: "T4 6004 White", packSize: "20 kg", unit: "BAG", basePrice: 680, mrp: 820 },
      ],
    },
    {
      code: "JF-PG",
      name: "Joyo Fix Polymer Grout",
      category: ProductCategory.GROUT,
      description: "Polymer-modified water-resistant tile joint grout",
      hsnCode: "32149090",
      gstRate: 18,
      variants: [
        { sku: "JF-PG-1KG", variantName: "Standard Polymer Grout", packSize: "1 kg", unit: "PACK", basePrice: 145, mrp: 185 },
        { sku: "JF-PG-10KG", variantName: "Standard Polymer Grout", packSize: "10 kg", unit: "BAG", basePrice: 1250, mrp: 1550 },
      ],
    },
    {
      code: "JE-EA",
      name: "Joyo Epox Epoxy Adhesive",
      category: ProductCategory.EPOXY,
      description: "Heavy-duty two-component epoxy adhesive & stain-free grout",
      hsnCode: "35069999",
      gstRate: 18,
      variants: [
        { sku: "JE-EA-1KG", variantName: "2K Epoxy Kit", packSize: "1 kg", unit: "KIT", basePrice: 540, mrp: 680 },
        { sku: "JE-EA-5KG", variantName: "2K Epoxy Kit", packSize: "5 kg", unit: "KIT", basePrice: 2450, mrp: 2990 },
      ],
    },
    {
      code: "JB-BA",
      name: "Joyo Block Adhesive",
      category: ProductCategory.BLOCK_ADHESIVE,
      description: "Thin-bed AAC block & fly-ash brick joining mortar (6009)",
      hsnCode: "38245090",
      gstRate: 18,
      variants: [
        { sku: "JB-6009-40", variantName: "JoyoFix 6009 Block Mortar", packSize: "40 kg", unit: "BAG", basePrice: 390, mrp: 480 },
      ],
    },
    {
      code: "JS-WP",
      name: "Joyo Shield Waterproofing",
      category: ProductCategory.WATERPROOFING,
      description: "Elastomeric waterproofing membranes, SBR latex & damp guard",
      hsnCode: "32141000",
      gstRate: 18,
      variants: [
        { sku: "JS-7000-20L", variantName: "7000 Damp Proof", packSize: "20 L", unit: "BUCKET", basePrice: 4100, mrp: 4950 },
        { sku: "JS-7002-5L", variantName: "7002 SBR LTX", packSize: "5 L", unit: "CAN", basePrice: 1180, mrp: 1450 },
        { sku: "JS-7003-20L", variantName: "7003 Damp Guard", packSize: "20 L", unit: "BUCKET", basePrice: 3650, mrp: 4400 },
      ],
    },
  ];

  const productIds: string[] = [];
  const variantList: { id: string; sku: string; variantName: string; packSize: string; unit: string; basePrice: number; hsnCode: string; gstRate: number }[] = [];

  for (const prod of catalogSeed) {
    const p = await prisma.product.upsert({
      where: { code: prod.code },
      update: {},
      create: {
        code: prod.code,
        name: prod.name,
        category: prod.category,
        description: prod.description,
        hsnCode: prod.hsnCode,
        gstRate: prod.gstRate,
      },
    });
    productIds.push(p.id);

    for (const v of prod.variants) {
      const pv = await prisma.productVariant.upsert({
        where: { sku: v.sku },
        update: {},
        create: {
          productId: p.id,
          sku: v.sku,
          variantName: v.variantName,
          packSize: v.packSize,
          unit: v.unit,
          basePrice: v.basePrice,
          mrp: v.mrp,
        },
      });
      variantList.push({
        id: pv.id,
        sku: pv.sku,
        variantName: `${p.name} - ${pv.variantName} (${pv.packSize})`,
        packSize: pv.packSize,
        unit: pv.unit,
        basePrice: Number(pv.basePrice),
        hsnCode: p.hsnCode,
        gstRate: Number(p.gstRate),
      });
    }
  }

  // 5. Seed 10 Customers (skip if already seeded)
  const existingCustomers = await prisma.customer.count();
  const seededCustomers: { id: string; companyName: string; billingState: string; billingStateCode: string; gstin: string | null; assignedToId: string }[] = [];

  if (existingCustomers === 0) {
    const customersSeed = [
      { code: "JI-CUST-001", name: "Shreeji Ceramica & Hardware", type: CustomerType.DEALER, gstin: "24AABCS1429B1ZS", pan: "AABCS1429B", city: "Ahmedabad", state: "Gujarat", codeSt: "24", pin: "380015", exec: salesExec1.id, contact: "Harshadbhai Patel", phone: "9825012345", email: "harshad@shreejiceramica.in", creditLimit: 500000, creditDays: 30 },
      { code: "JI-CUST-002", name: "Patel Buildcon Pvt Ltd", type: CustomerType.BUILDER, gstin: "24AAECP4512D1Z9", pan: "AAECP4512D", city: "Surat", state: "Gujarat", codeSt: "24", pin: "395007", exec: salesExec1.id, contact: "Nilesh Patel", phone: "9825198765", email: "procurement@patelbuildcon.com", creditLimit: 1200000, creditDays: 45 },
      { code: "JI-CUST-003", name: "Mahalaxmi Tile World", type: CustomerType.DISTRIBUTOR, gstin: "27AADCM7821K1Z2", pan: "AADCM7821K", city: "Pune", state: "Maharashtra", codeSt: "27", pin: "411001", exec: salesExec2.id, contact: "Suresh Kulkarni", phone: "9822034567", email: "suresh@mahalaxmitiles.in", creditLimit: 800000, creditDays: 30 },
      { code: "JI-CUST-004", name: "Apex Infra & Contractors", type: CustomerType.CONTRACTOR, gstin: "24AABCA9102R1Z4", pan: "AABCA9102R", city: "Vadodara", state: "Gujarat", codeSt: "24", pin: "390001", exec: salesExec1.id, contact: "Vikram Gohil", phone: "9898122334", email: "vikram@apexinfra.co.in", creditLimit: 350000, creditDays: 15 },
      { code: "JI-CUST-005", name: "Rajputana Marble & Stones", type: CustomerType.DEALER, gstin: "08AABCR5543H1Z1", pan: "AABCR5543H", city: "Jaipur", state: "Rajasthan", codeSt: "08", pin: "302001", exec: salesExec2.id, contact: "Mahendra Singh", phone: "9829044556", email: "mahendra@rajputanamarble.in", creditLimit: 600000, creditDays: 30 },
      { code: "JI-CUST-006", name: "Studio ArchDesign Associates", type: CustomerType.ARCHITECT, gstin: null, pan: "AGZPK2211M", city: "Ahmedabad", state: "Gujarat", codeSt: "24", pin: "380054", exec: salesExec1.id, contact: "Ar. Meera Kapadia", phone: "9879511223", email: "meera@studioarchdesign.in", creditLimit: 100000, creditDays: 15 },
      { code: "JI-CUST-007", name: "Navkar Sanitary & Adhesives", type: CustomerType.DISTRIBUTOR, gstin: "24AAACN3344L1Z8", pan: "AAACN3344L", city: "Rajkot", state: "Gujarat", codeSt: "24", pin: "360001", exec: salesExec1.id, contact: "Dhaval Jain", phone: "9824233445", email: "dhaval@navkarsanitary.com", creditLimit: 750000, creditDays: 30 },
      { code: "JI-CUST-008", name: "Deccan Waterproofing Co.", type: CustomerType.CONTRACTOR, gstin: "36AABCD8877Q1Z5", pan: "AABCD8877Q", city: "Hyderabad", state: "Telangana", codeSt: "36", pin: "500081", exec: salesExec2.id, contact: "Ramesh Reddy", phone: "9849066778", email: "ramesh@deccanwaterproof.in", creditLimit: 400000, creditDays: 21 },
      { code: "JI-CUST-009", name: "Narmada Developers", type: CustomerType.BUILDER, gstin: "23AABCN6612P1Z3", pan: "AABCN6612P", city: "Indore", state: "Madhya Pradesh", codeSt: "23", pin: "452001", exec: salesExec2.id, contact: "Sanjay Tiwari", phone: "9826077889", email: "sanjay@narmadadev.in", creditLimit: 900000, creditDays: 45 },
      { code: "JI-CUST-010", name: "Vastu Home Solutions", type: CustomerType.RETAIL, gstin: null, pan: "BHKPM1122C", city: "Gandhinagar", state: "Gujarat", codeSt: "24", pin: "382010", exec: salesExec1.id, contact: "Ketan Modh", phone: "9909988776", email: "ketan.modh@gmail.com", creditLimit: 50000, creditDays: 7 },
    ];

    for (const c of customersSeed) {
      const created = await prisma.customer.create({
        data: {
          customerCode: c.code,
          companyName: c.name,
          customerType: c.type,
          gstin: c.gstin,
          pan: c.pan,
          billingLine1: `Plot 12, Industrial Estate, ${c.city}`,
          billingCity: c.city,
          billingState: c.state,
          billingStateCode: c.codeSt,
          billingPincode: c.pin,
          shippingSameAsBilling: true,
          creditLimit: c.creditLimit,
          creditDays: c.creditDays,
          assignedToId: c.exec,
          createdById: superAdmin.id,
          contacts: {
            create: {
              name: c.contact,
              designation: "Proprietor / Purchase Head",
              phone: c.phone,
              normalizedPhone: normalizePhone(c.phone),
              whatsappNumber: c.phone,
              email: c.email,
              isPrimary: true,
            },
          },
        },
      });
      seededCustomers.push({
        id: created.id,
        companyName: created.companyName,
        billingState: created.billingState ?? "Gujarat",
        billingStateCode: created.billingStateCode ?? "24",
        gstin: created.gstin,
        assignedToId: c.exec,
      });
    }
  }

  // 6. Seed 20 Leads across all 7 stages
  const existingLeads = await prisma.lead.count();
  const seededLeadIds: string[] = [];

  if (existingLeads === 0) {
    const leadsSeed = [
      { name: "Bhavesh Trivedi", company: "Trivedi Tiles & Bath", phone: "9825300001", email: "bhavesh@triveditiles.in", city: "Ahmedabad", state: "Gujarat", code: "24", src: "IndiaMART", type: CustomerType.DEALER, stage: LeadStage.NEW, priority: Priority.HIGH, qty: "300 bags", val: 145000, exec: salesExec1.id, prodIdx: [0, 1] },
      { name: "Rohan Deshmukh", company: "Deshmukh Infra", phone: "9823000002", email: "rohan@deshmukhinfra.com", city: "Nashik", state: "Maharashtra", code: "27", src: "Website", type: CustomerType.CONTRACTOR, stage: LeadStage.NEW, priority: Priority.MEDIUM, qty: "150 buckets", val: 580000, exec: salesExec2.id, prodIdx: [4] },
      { name: "Farhan Shaikh", company: "Al-Noor Ceramic Hub", phone: "9825300003", email: "farhan@alnoorceramic.in", city: "Surat", state: "Gujarat", code: "24", src: "WhatsApp", type: CustomerType.DEALER, stage: LeadStage.CONTACTED, priority: Priority.HIGH, qty: "500 bags", val: 240000, exec: salesExec1.id, prodIdx: [0, 2] },
      { name: "Ankit Agrawal", company: "Agrawal BuildMart", phone: "9826000004", email: "ankit@agrawalbuildmart.in", city: "Bhopal", state: "Madhya Pradesh", code: "23", src: "Exhibition", type: CustomerType.DISTRIBUTOR, stage: LeadStage.CONTACTED, priority: Priority.URGENT, qty: "1200 bags", val: 540000, exec: salesExec2.id, prodIdx: [0, 3, 4] },
      { name: "Jignesh Parmar", company: "Skyline Realty", phone: "9825300005", email: "jignesh@skylinerealty.in", city: "Vadodara", state: "Gujarat", code: "24", src: "Dealer Referral", type: CustomerType.BUILDER, stage: LeadStage.SAMPLE_SITE_VISIT, priority: Priority.HIGH, qty: "800 bags", val: 380000, exec: salesExec1.id, prodIdx: [3, 4] },
      { name: "Sandeep Rathore", company: "Mewar Stone Craft", phone: "9829000006", email: "sandeep@mewarstone.in", city: "Udaipur", state: "Rajasthan", code: "08", src: "IndiaMART", type: CustomerType.CONTRACTOR, stage: LeadStage.SAMPLE_SITE_VISIT, priority: Priority.MEDIUM, qty: "200 kits", val: 160000, exec: salesExec2.id, prodIdx: [0, 2] },
      { name: "Kavita Nair", company: "Nair Design Studio", phone: "9845000007", email: "kavita@nairdesign.in", city: "Bengaluru", state: "Karnataka", code: "29", src: "Website", type: CustomerType.ARCHITECT, stage: LeadStage.QUOTATION_SENT, priority: Priority.HIGH, qty: "400 bags", val: 272000, exec: salesExec2.id, prodIdx: [0, 1] },
      { name: "Manish Vyas", company: "Vyas Constructions", phone: "9825300008", email: "manish@vyasconstructions.in", city: "Rajkot", state: "Gujarat", code: "24", src: "Cold Call", type: CustomerType.BUILDER, stage: LeadStage.QUOTATION_SENT, priority: Priority.HIGH, qty: "1000 bags", val: 420000, exec: salesExec1.id, prodIdx: [3, 4] },
      { name: "Deepak Chawla", company: "Chawla Sanitary House", phone: "9811000009", email: "deepak@chawlasanitary.in", city: "Delhi", state: "Delhi", code: "07", src: "Exhibition", type: CustomerType.DISTRIBUTOR, stage: LeadStage.NEGOTIATION, priority: Priority.URGENT, qty: "2000 bags", val: 920000, exec: salesExec2.id, prodIdx: [0, 1, 2, 4] },
      { name: "Paresh Kansara", company: "Kansara Hardware", phone: "9825300010", email: "paresh@kansarahardware.in", city: "Bhavnagar", state: "Gujarat", code: "24", src: "Walk-in", type: CustomerType.DEALER, stage: LeadStage.NEGOTIATION, priority: Priority.MEDIUM, qty: "350 bags", val: 175000, exec: salesExec1.id, prodIdx: [0, 4] },
      { name: "Prakash Bansal", company: "Bansal Projects", phone: "9825300011", email: "prakash@bansalprojects.in", city: "Ahmedabad", state: "Gujarat", code: "24", src: "Website", type: CustomerType.BUILDER, stage: LeadStage.WON, priority: Priority.HIGH, qty: "600 bags", val: 295000, exec: salesExec1.id, prodIdx: [0, 3] },
      { name: "Nitin Kulkarni", company: "Sahyadri Waterproofing", phone: "9822000012", email: "nitin@sahyadriwp.in", city: "Pune", state: "Maharashtra", code: "27", src: "IndiaMART", type: CustomerType.CONTRACTOR, stage: LeadStage.WON, priority: Priority.HIGH, qty: "80 buckets", val: 310000, exec: salesExec2.id, prodIdx: [4] },
      { name: "Tarun Bhatia", company: "Bhatia Traders", phone: "9810000013", email: "tarun@bhatiatraders.in", city: "Gurugram", state: "Haryana", code: "06", src: "Cold Call", type: CustomerType.DEALER, stage: LeadStage.LOST, priority: Priority.LOW, qty: "250 bags", val: 115000, exec: salesExec2.id, prodIdx: [0], lost: "Price Too High" },
      { name: "Yogesh Solanki", company: "Solanki Civil Works", phone: "9825300014", email: "yogesh@solankicivil.in", city: "Jamnagar", state: "Gujarat", code: "24", src: "WhatsApp", type: CustomerType.CONTRACTOR, stage: LeadStage.LOST, priority: Priority.MEDIUM, qty: "300 bags", val: 120000, exec: salesExec1.id, prodIdx: [3], lost: "Bought Competitor Brand" },
      { name: "Hitesh Gajjar", company: "Gajjar Tile Studio", phone: "9825300015", email: "hitesh@gajjartiles.in", city: "Anand", state: "Gujarat", code: "24", src: "Dealer Referral", type: CustomerType.DEALER, stage: LeadStage.NEW, priority: Priority.MEDIUM, qty: "250 bags", val: 130000, exec: salesExec1.id, prodIdx: [0, 1] },
      { name: "Sameer Kulkarni", company: "Konkan Builders", phone: "9820000016", email: "sameer@konkanbuilders.in", city: "Mumbai", state: "Maharashtra", code: "27", src: "Website", type: CustomerType.BUILDER, stage: LeadStage.CONTACTED, priority: Priority.HIGH, qty: "1500 bags", val: 650000, exec: salesExec2.id, prodIdx: [0, 3, 4] },
      { name: "Gaurav Sharma", company: "Sharma Home Decor", phone: "9829000017", email: "gaurav@sharmadecor.in", city: "Kota", state: "Rajasthan", code: "08", src: "IndiaMART", type: CustomerType.RETAIL, stage: LeadStage.SAMPLE_SITE_VISIT, priority: Priority.LOW, qty: "40 kits", val: 48000, exec: salesExec2.id, prodIdx: [1, 2] },
      { name: "Chetan Prajapati", company: "Prajapati AAC Blocks", phone: "9825300018", email: "chetan@prajapatiblocks.in", city: "Mehsana", state: "Gujarat", code: "24", src: "Walk-in", type: CustomerType.DISTRIBUTOR, stage: LeadStage.QUOTATION_SENT, priority: Priority.HIGH, qty: "1000 bags", val: 390000, exec: salesExec1.id, prodIdx: [3] },
      { name: "Vivek Malhotra", company: "Malhotra Interiors", phone: "9811000019", email: "vivek@malhotrainteriors.in", city: "Noida", state: "Uttar Pradesh", code: "09", src: "Website", type: CustomerType.ARCHITECT, stage: LeadStage.NEGOTIATION, priority: Priority.MEDIUM, qty: "120 kits", val: 210000, exec: salesExec2.id, prodIdx: [2, 4] },
      { name: "Rakesh Modi", company: "Modi Hardware & Paints", phone: "9825300020", email: "rakesh@modipaints.in", city: "Ahmedabad", state: "Gujarat", code: "24", src: "WhatsApp", type: CustomerType.DEALER, stage: LeadStage.WON, priority: Priority.HIGH, qty: "450 bags", val: 225000, exec: salesExec1.id, prodIdx: [0, 4] },
    ];

    for (let i = 0; i < leadsSeed.length; i++) {
      const l = leadsSeed[i];
      const lead = await prisma.lead.create({
        data: {
          leadNumber: `JI-LD-${String(i + 1).padStart(4, "0")}`,
          name: l.name,
          company: l.company,
          phone: `+91-${l.phone}`,
          normalizedPhone: normalizePhone(l.phone),
          whatsappNumber: `+91-${l.phone}`,
          email: normalizeEmail(l.email),
          city: l.city,
          state: l.state,
          stateCode: l.code,
          sourceId: sourceMap.get(l.src),
          customerType: l.type,
          stage: l.stage,
          priority: l.priority,
          estimatedQty: l.qty,
          estimatedValue: l.val,
          lostReasonId: l.lost ? lostReasonMap.get(l.lost) : null,
          lostReasonNote: l.lost ? `${l.lost} during final commercial discussion` : null,
          assignedToId: l.exec,
          createdById: salesManager.id,
          notes: `Requirement for ${l.company} in ${l.city}, ${l.state}.`,
          products: {
            create: l.prodIdx.map((idx) => ({ productId: productIds[idx] })),
          },
          stageHistory: {
            create: {
              fromStage: null,
              toStage: l.stage,
              changedById: salesManager.id,
              note: "Initial seeded stage",
            },
          },
        },
      });
      seededLeadIds.push(lead.id);
    }
  }

  // 7. Seed 5 Quotations (mix of Intra-State Gujarat CGST+SGST & Inter-State IGST)
  const existingQuotes = await prisma.quotation.count();
  if (existingQuotes === 0 && seededCustomers.length >= 5 && variantList.length >= 4) {
    const quoteSeeds = [
      { num: "JI/QT/2026-27/0001", cust: seededCustomers[0], status: QuotationStatus.ACCEPTED, varIdx: [0, 2], qtys: [100, 30] },
      { num: "JI/QT/2026-27/0002", cust: seededCustomers[1], status: QuotationStatus.SENT, varIdx: [6, 7], qtys: [250, 20] },
      { num: "JI/QT/2026-27/0003", cust: seededCustomers[2], status: QuotationStatus.SENT, varIdx: [1, 4], qtys: [80, 25] },
      { num: "JI/QT/2026-27/0004", cust: seededCustomers[4], status: QuotationStatus.DRAFT, varIdx: [0, 8], qtys: [120, 15] },
      { num: "JI/QT/2026-27/0005", cust: seededCustomers[6], status: QuotationStatus.REJECTED, varIdx: [3, 9], qtys: [40, 10] },
    ];

    for (const q of quoteSeeds) {
      const isIntra = q.cust.billingStateCode === "24";
      const supplyType = isIntra ? SupplyType.INTRA_STATE : SupplyType.INTER_STATE;
      let subtotal = 0;
      let cgstTotal = 0;
      let sgstTotal = 0;
      let igstTotal = 0;

      const items = q.varIdx.map((vIdx, idx) => {
        const v = variantList[vIdx];
        const qty = q.qtys[idx];
        const taxable = +(qty * v.basePrice).toFixed(2);
        const gstAmt = +((taxable * v.gstRate) / 100).toFixed(2);
        const cgst = isIntra ? +(gstAmt / 2).toFixed(2) : 0;
        const sgst = isIntra ? +(gstAmt / 2).toFixed(2) : 0;
        const igst = isIntra ? 0 : gstAmt;
        const lineTotal = +(taxable + cgst + sgst + igst).toFixed(2);
        subtotal += taxable;
        cgstTotal += cgst;
        sgstTotal += sgst;
        igstTotal += igst;
        return {
          productVariantId: v.id,
          description: v.variantName,
          hsnCode: v.hsnCode,
          quantity: qty,
          unit: v.unit,
          rate: v.basePrice,
          discountPercent: 0,
          discountAmount: 0,
          taxableAmount: taxable,
          gstRate: v.gstRate,
          cgstRate: isIntra ? v.gstRate / 2 : 0,
          cgstAmount: cgst,
          sgstRate: isIntra ? v.gstRate / 2 : 0,
          sgstAmount: sgst,
          igstRate: isIntra ? 0 : v.gstRate,
          igstAmount: igst,
          lineTotal,
          sortOrder: idx,
        };
      });

      const grandTotal = +(subtotal + cgstTotal + sgstTotal + igstTotal).toFixed(2);
      const validUntil = new Date();
      validUntil.setDate(validUntil.getDate() + 15);

      await prisma.quotation.create({
        data: {
          baseQuoteNumber: q.num,
          quoteNumber: q.num,
          version: 1,
          isLatestVersion: true,
          status: q.status,
          validUntil,
          customerId: q.cust.id,
          partyName: q.cust.companyName,
          partyGstin: q.cust.gstin,
          partyState: q.cust.billingState,
          partyStateCode: q.cust.billingStateCode,
          supplyType,
          subtotal,
          discountTotal: 0,
          taxableAmount: subtotal,
          cgstTotal,
          sgstTotal,
          igstTotal,
          roundOff: 0,
          grandTotal,
          termsAndConditions: DEFAULT_QUOTE_TERMS,
          assignedToId: q.cust.assignedToId,
          createdById: salesManager.id,
          items: { create: items },
        },
      });
    }
  }

  // 8. Seed sample Activities & Follow-ups if none exist
  const existingFollowUps = await prisma.followUp.count();
  if (existingFollowUps === 0 && seededLeadIds.length > 0 && seededCustomers.length > 0) {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    await prisma.followUp.createMany({
      data: [
        {
          title: "Call Bhavesh regarding T3 6003 Grey bulk pricing",
          dueAt: yesterday,
          status: FollowUpStatus.PENDING,
          leadId: seededLeadIds[0],
          assignedToId: salesExec1.id,
          createdById: salesExec1.id,
        },
        {
          title: "Site visit for Joyo Shield 7000 Damp Proof application",
          dueAt: now,
          status: FollowUpStatus.PENDING,
          leadId: seededLeadIds[4],
          assignedToId: salesExec1.id,
          createdById: salesExec1.id,
        },
        {
          title: "Confirm dispatch schedule with Shreeji Ceramica",
          dueAt: tomorrow,
          status: FollowUpStatus.PENDING,
          customerId: seededCustomers[0].id,
          assignedToId: salesExec1.id,
          createdById: salesExec1.id,
        },
      ],
    });

    await prisma.activity.createMany({
      data: [
        {
          type: ActivityType.CALL,
          subject: "Initial requirement discussion",
          description: "Discussed 20 kg T3 6003 Grey tile adhesive rate and delivery to Ahmedabad site.",
          outcome: "Requested formal quotation",
          leadId: seededLeadIds[0],
          createdById: salesExec1.id,
        },
        {
          type: ActivityType.SAMPLE_DISPATCH,
          subject: "Dispatched 5 kg Joyo Shield 7000 sample",
          description: "Sent waterproofing sample via courier for terrace trial.",
          outcome: "Delivered",
          leadId: seededLeadIds[4],
          createdById: salesExec1.id,
        },
        {
          type: ActivityType.SITE_VISIT,
          subject: "Dealer showroom visit",
          description: "Reviewed display stand and quarterly volume target.",
          outcome: "Positive",
          customerId: seededCustomers[0].id,
          createdById: salesExec1.id,
        },
      ],
    });
  }

  await seedHrm(prisma);
  await migrateAndSeedDemoPortalUsers(prisma);
  await ensureDefaultOrgBranchesAndDemoSetup(prisma, { forceResetDemoLayout: false });

  console.log("Seed completed successfully!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
