import { PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import {
  DEFAULT_ROLE_DEFINITIONS,
  getAllDefaultMatrixRows,
  mapRoleCodeToHrmRole,
  mapRoleCodeToLegacyEnum,
  normalizeLoginMobile,
  normalizeRoleCode,
} from "@/lib/rbac-matrix";

export async function ensureRbacMatrixSeeded(prisma: PrismaClient) {
  for (const r of DEFAULT_ROLE_DEFINITIONS) {
    await prisma.portalRole.upsert({
      where: { code: r.code },
      update: {
        name: r.name,
        description: r.description,
        defaultHrmRole: r.defaultHrmRole,
        defaultScope: r.defaultScope,
        isSystem: true,
        sortOrder: r.sortOrder,
      },
      create: {
        code: r.code,
        name: r.name,
        description: r.description,
        defaultHrmRole: r.defaultHrmRole,
        defaultScope: r.defaultScope,
        isSystem: true,
        isActive: true,
        sortOrder: r.sortOrder,
      },
    });
  }

  const defaultCells = getAllDefaultMatrixRows();
  for (const cell of defaultCells) {
    await prisma.modulePermission.upsert({
      where: {
        roleCode_moduleKey: {
          roleCode: cell.roleCode,
          moduleKey: cell.moduleKey,
        },
      },
      update: {
        moduleLabel: cell.moduleLabel,
        sortOrder: cell.sortOrder,
      },
      create: {
        roleCode: cell.roleCode,
        moduleKey: cell.moduleKey,
        moduleLabel: cell.moduleLabel,
        accessLevel: cell.accessLevel,
        scope: cell.scope,
        notes: cell.notes,
        constraintsJson: (cell.constraintsJson ?? undefined) as never,
        sortOrder: cell.sortOrder,
      },
    });
  }
}

export async function migrateAndSeedDemoPortalUsers(prisma: PrismaClient) {
  await ensureRbacMatrixSeeded(prisma);

  // 1. Migrate existing users cleanly without breaking linked employees
  const existingUsers = await prisma.user.findMany({
    include: {
      employee: {
        select: { id: true, empCode: true, hrmRole: true, status: true },
      },
    },
  });

  for (const u of existingUsers) {
    let nextCode = normalizeRoleCode(u.role, u.roleCode);
    // Accounts/HR existing users move to ADMIN under the 5-role mapping
    if (
      (u.role === Role.VIEWER || u.roleCode === "VIEWER") &&
      (u.employee?.hrmRole === "ACCOUNTANT" || u.employee?.hrmRole === "HR_ADMIN")
    ) {
      nextCode = "ADMIN";
    }
    const nextLegacy = mapRoleCodeToLegacyEnum(nextCode);
    const mobileNorm = u.phone ? normalizeLoginMobile(u.phone) : null;

    await prisma.user.update({
      where: { id: u.id },
      data: {
        role: nextLegacy,
        roleCode: nextCode,
        mobileNormalized: mobileNorm,
      },
    });

    if (u.employee) {
      const syncedHrm = mapRoleCodeToHrmRole(nextCode);
      if (u.employee.hrmRole !== syncedHrm) {
        await prisma.employee.update({
          where: { id: u.employee.id },
          data: { hrmRole: syncedHrm },
        });
      }
    }
  }

  // 2. Ensure demo accounts exist for all 5 roles + 8 Employees across Sales, Production & Store
  const passwordHash = await bcrypt.hash("Joyous@123", 10);

  const demoSpecs: Array<{
    email: string;
    name: string;
    phone: string;
    roleCode: "ADMIN" | "SALES_HEAD" | "PRODUCTION_HEAD" | "STORE_HEAD" | "EMPLOYEE";
    empCode?: string;
  }> = [
    // Admins (2+ recommended)
    {
      email: "admin@joyousindustries.in",
      name: "Rajesh Patel",
      phone: "+91-9727590994",
      roleCode: "ADMIN",
      empCode: "JI-EMP-001",
    },
    {
      email: "kinjal.b@joyousindustries.in",
      name: "Kinjal Bhatt",
      phone: "+91-9825410018",
      roleCode: "ADMIN",
      empCode: "JI-EMP-018",
    },
    {
      email: "viewer@joyousindustries.in",
      name: "Amit Joshi",
      phone: "+91-9824077889",
      roleCode: "ADMIN",
      empCode: "JI-EMP-005",
    },
    // Department Heads
    {
      email: "manager@joyousindustries.in",
      name: "Neha Desai",
      phone: "+91-9825011223",
      roleCode: "SALES_HEAD",
      empCode: "JI-EMP-002",
    },
    {
      email: "mahesh.p@joyousindustries.in",
      name: "Mahesh Prajapati",
      phone: "+91-9825410006",
      roleCode: "PRODUCTION_HEAD",
      empCode: "JI-EMP-006",
    },
    {
      email: "chirag.m@joyousindustries.in",
      name: "Chirag Modi",
      phone: "+91-9825410020",
      roleCode: "STORE_HEAD",
      empCode: "JI-EMP-020",
    },
    // 8 Demo Employees across Sales (4), Production (2), Store/Dispatch (2)
    {
      email: "exec@joyousindustries.in",
      name: "Karan Shah",
      phone: "+91-9898033445",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-003",
    },
    {
      email: "exec2@joyousindustries.in",
      name: "Priya Mehta",
      phone: "+91-9879055667",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-004",
    },
    {
      email: "siddharth.t@joyousindustries.in",
      name: "Siddharth Trivedi",
      phone: "+91-9825410016",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-016",
    },
    {
      email: "riddhi.p@joyousindustries.in",
      name: "Riddhi Pandya",
      phone: "+91-9825410017",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-017",
    },
    {
      email: "suresh.t@joyousindustries.in",
      name: "Suresh Thakor",
      phone: "+91-9825410007",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-007",
    },
    {
      email: "ramesh.s@joyousindustries.in",
      name: "Ramesh Solanki",
      phone: "+91-9825410008",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-008",
    },
    {
      email: "yash.k@joyousindustries.in",
      name: "Yash Kansara",
      phone: "+91-9825410021",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-021",
    },
    {
      email: "manish.d@joyousindustries.in",
      name: "Manish Dabhi",
      phone: "+91-9825410024",
      roleCode: "EMPLOYEE",
      empCode: "JI-EMP-024",
    },
  ];

  for (const spec of demoSpecs) {
    const legacyEnum = mapRoleCodeToLegacyEnum(spec.roleCode);
    const mobileNorm = normalizeLoginMobile(spec.phone);

    const user = await prisma.user.upsert({
      where: { email: spec.email },
      update: {
        role: legacyEnum,
        roleCode: spec.roleCode,
        phone: spec.phone,
        mobileNormalized: mobileNorm,
      },
      create: {
        name: spec.name,
        email: spec.email,
        passwordHash,
        phone: spec.phone,
        mobileNormalized: mobileNorm,
        role: legacyEnum,
        roleCode: spec.roleCode,
        isActive: true,
      },
    });

    if (spec.empCode) {
      const emp = await prisma.employee.findUnique({
        where: { empCode: spec.empCode },
        select: { id: true, userId: true },
      });
      if (emp) {
        await prisma.employee.update({
          where: { id: emp.id },
          data: {
            userId: emp.userId ?? user.id,
            hrmRole: mapRoleCodeToHrmRole(spec.roleCode),
          },
        });
      }
    }
  }
}
