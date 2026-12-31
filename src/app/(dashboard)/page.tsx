import { endOfCrmDay } from "@/modules/crm/calculations";
import { stockPermissions } from "@/modules/production/permissions";
import { manufacturingSnapshot } from "@/modules/production/dashboard";
import { accountAccess } from "@/modules/account/access";
import { ledgerSummary } from "@/modules/account/ledger";
import { dashboardVersion } from "@/lib/dashboard-version";
import {
  ApprovalStatus,
  EmployeeStatus,
  ExpenseStatus,
  SalesOrderStatus,
} from "@prisma/client";
import { redirect } from "next/navigation";
import { accountSnapshot, crmCharts, hrmCharts, workforceSnapshot } from "@/lib/dashboard-charts";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, hasModuleAccess, hasPermission } from "@/lib/rbac";
import { expenseEmployeeScope } from "@/modules/hrm/services/expenses.service";
import { getHrmActor, employeeScopeWhere } from "@/modules/hrm/rbac";
import { getTodayUtcDate, getEmployeeProfile } from "@/modules/hrm/services/employee.service";
import { DashboardPayload, RoleHomeDashboard } from "@/components/dashboard/role-home-dashboard";

export const dynamic = "force-dynamic";

export default async function DashboardHomePage() {
  const user = await getCurrentUser();
  if (!user) {
    const session = await auth();
    if (session?.user?.id) redirect("/api/auth/session-expired");
    redirect("/login");
  }
  if (user.mustChangePassword) redirect("/change-password");

  const today = getTodayUtcDate();
  const now = new Date();
  const endOfToday = endOfCrmDay(now);

  const version = dashboardVersion(user).catch(() => null);
  const payload: DashboardPayload = {
    version: null,
    updatedAt: now.toISOString(),
    roleCode: user.roleCode,
    roleName: user.roleName,
    userName: user.name,
    departmentName: user.departmentName,
    empCode: user.empCode,
    employeeId: user.employeeId,
    canViewAccount: hasPermission(user, "hrm:read"),

  };

  const admin = user.roleCode === "ADMIN";
  const companyAccess = admin && hasModuleAccess(user, "hrm_admin_payroll", "VIEW")
    && user.matrix.hrm_admin_payroll.scope === "ALL";
  const auditAccess = admin && !user.isViewAsPreview && hasPermission(user, "audit:read");
  const [crm, actor, account, workforce, ledger, manufacturing] = await Promise.all([
    crmCharts(user, endOfToday),
    admin ? null : getHrmActor(),
    payload.canViewAccount && (admin ? companyAccess : (user.employeeId && hasModuleAccess(user, "hrm_self", "OWN")))
      ? accountSnapshot(admin, user.employeeId) : undefined,
    companyAccess ? workforceSnapshot(today, now) : undefined,
    accountAccess(user).view ? ledgerSummary() : undefined,
    stockPermissions(user).view ? manufacturingSnapshot(now) : undefined,
  ]);
  payload.crmTabs = crm?.tabs;
  payload.reminders = crm?.reminders;
  payload.crmStats = crm?.stats;
  payload.account = account;
  payload.ledger = ledger;
  payload.manufacturing = manufacturing;
  payload.workforce = workforce;

  if (companyAccess) {
    const [
      activeAdminCount,
      charts,
      pendingLeave,
      pendingOvertime,
      pendingRegularization,
      pendingExpense,
      recentAudit,
    ] = await Promise.all([
      auditAccess ? prisma.user.count({ where: { roleCode: "ADMIN", isActive: true } }) : undefined,
      hrmCharts({ deletedAt: null, status: { not: EmployeeStatus.EXITED } }, today, false),
      prisma.leaveRequest.count({ where: { status: ApprovalStatus.PENDING, deletedAt: null } }),
      prisma.attendanceRecord.count({
        where: { overtimeMinutes: { gt: 0 }, overtimeApproved: false, overtimeRejectedAt: null, employee: { deletedAt: null } },
      }),
      prisma.attendanceRegularization.count({ where: { status: ApprovalStatus.PENDING } }),
      prisma.expenseClaim.count({
        where: { status: { in: [ExpenseStatus.PENDING_MANAGER, ExpenseStatus.PENDING_ACCOUNTS, ExpenseStatus.PENDING_HR] } },
      }),
      auditAccess ? prisma.auditLog.findMany({
        include: { actor: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 6,
      }) : undefined,
    ]);

    payload.activeAdminCount = activeAdminCount;
    payload.hrmTabs = charts.tabs;
    payload.hrmStats = {
      ...charts.attendance,
      pendingLeave,
      pendingOvertime,
      pendingRegularization,
      pendingExpense,
    };
    payload.recentAudit = recentAudit?.map((l) => ({
      id: l.id,
      action: l.action,
      entityType: l.entityType,
      actorName: l.actor?.name ?? "System",
      createdAt: l.createdAt.toISOString(),
    }));
  } else if (user.roleCode === "SALES_HEAD" || user.roleCode === "PRODUCTION_HEAD" || user.roleCode === "STORE_HEAD") {
    if (actor && hasModuleAccess(user, "hrm_team_approvals", "OWN")) {
      const teamAccess = hasModuleAccess(user, "hrm_team_approvals", "VIEW")
        && ["ALL", "TEAM"].includes(user.matrix.hrm_team_approvals.scope);
      const scope = teamAccess
        ? employeeScopeWhere(actor)
        : { deletedAt: null, id: actor.employeeId ?? "__none__" };

      const [
        charts,
        pendingLeave,
        pendingOvertime,
        pendingRegularization,
        pendingExpense,
      ] = await Promise.all([
        hrmCharts({ ...scope, status: { not: EmployeeStatus.EXITED } }, today, false),
        prisma.leaveRequest.count({ where: { status: ApprovalStatus.PENDING, deletedAt: null, employee: scope } }),
        prisma.attendanceRecord.count({ where: { overtimeMinutes: { gt: 0 }, overtimeApproved: false, overtimeRejectedAt: null, employee: scope } }),
        prisma.attendanceRegularization.count({ where: { status: ApprovalStatus.PENDING, employee: scope } }),
        teamAccess ? prisma.expenseClaim.count({
          where: { status: ExpenseStatus.PENDING_MANAGER, employee: expenseEmployeeScope(actor), employeeId: { not: actor.employeeId ?? "__none__" } },
        }) : undefined,
      ]);

      payload.hrmTabs = charts.tabs;
      payload.hrmStats = {
        ...charts.attendance,
        pendingLeave,
        pendingOvertime,
        pendingRegularization,
        pendingExpense,
      };
    }

    if (user.roleCode !== "SALES_HEAD" && hasModuleAccess(user, "quotations_orders", "OWN")) {
      // SalesOrder has a creator but no separate production assignee.
      const orderScope = user.matrix.quotations_orders.scope === "ALL" && hasModuleAccess(user, "quotations_orders")
        ? {}
        : { createdById: user.id };
      const [confirmedCount, pendingDispatchCount, dispatchedCount, recentOrders] = await Promise.all([
        prisma.salesOrder.count({ where: { ...orderScope, status: SalesOrderStatus.CONFIRMED } }),
        prisma.salesOrder.count({ where: { ...orderScope, status: SalesOrderStatus.PENDING_DISPATCH } }),
        prisma.salesOrder.count({ where: { ...orderScope, status: SalesOrderStatus.DISPATCHED } }),
        prisma.salesOrder.findMany({
          where: { ...orderScope, status: { in: [SalesOrderStatus.CONFIRMED, SalesOrderStatus.PENDING_DISPATCH] } },
          select: { id: true, orderNumber: true, status: true, orderDate: true, customer: { select: { companyName: true } } },
          orderBy: { orderDate: "desc" },
          take: 5,
        }),
      ]);
      payload.salesOrderStats = {
        confirmedCount,
        pendingDispatchCount,
        dispatchedCount,
        recentOrders: recentOrders.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          partyName: o.customer.companyName,
          status: o.status,
          orderDate: o.orderDate.toISOString(),
        })),
      };
    }
  } else if (!admin) {
    // EMPLOYEE dashboard: strictly OWN records only
    const selfAccess = hasModuleAccess(user, "hrm_self", "OWN");
    const employeeId = selfAccess ? user.employeeId : null;
    const [empProfile, todayRec, charts] = await Promise.all([
      actor && employeeId ? getEmployeeProfile(actor, employeeId) : null,
      employeeId ? prisma.attendanceRecord.findUnique({
        where: { employeeId_date: { employeeId, date: today } },
        select: { status: true, checkInAt: true, checkOutAt: true },
      }) : null,
      employeeId ? hrmCharts({ id: employeeId, deletedAt: null }, today, true) : undefined,
    ]);
    payload.hrmTabs = charts?.tabs;
    const empData = empProfile && !empProfile.forbidden ? empProfile.employee : null;
    const canViewPay = Boolean(account);
    const totals = empData && user.employeeId
      ? await prisma.employee.findUnique({
          where: { id: user.employeeId, deletedAt: null },
          select: {
            _count: {
              select: {
                leaveRequests: { where: { deletedAt: null, status: ApprovalStatus.PENDING } },
                expenseClaims: canViewPay ? {
                  where: { status: { in: [ExpenseStatus.PENDING_MANAGER, ExpenseStatus.PENDING_ACCOUNTS, ExpenseStatus.PENDING_HR] } },
                } : false,
                payrollItems: canViewPay ? {
                  where: { payrollRun: { status: { in: ["APPROVED", "LOCKED", "PAID"] } } },
                } : false,
              },
            },
          },
        })
      : null;
    const annualLeaveAvailable = empData
      ? empData.leaveBalances
          .filter((lb) => !lb.isUnlimited && lb.leaveType !== "UNPAID")
          .reduce((s, lb) => s + Number(lb.available || 0), 0)
      : 0;

    if (selfAccess) payload.selfStats = {
      todayStatus: todayRec?.status ?? "NOT MARKED",
      checkInAt: todayRec?.checkInAt?.toISOString() ?? null,
      checkOutAt: todayRec?.checkOutAt?.toISOString() ?? null,
      annualLeaveAvailable: Math.round(annualLeaveAvailable * 100) / 100,
      pendingLeaves: totals?._count.leaveRequests ?? 0,
      payslipCount: totals?._count.payrollItems ?? 0,
      pendingExpenses: totals?._count.expenseClaims ?? 0,
      latestNetPay: account?.history[0]?.net ?? null,
      assignedLeadsCount: crm?.assignedLeadsCount ?? 0,
      dueFollowUpsCount: crm?.stats.dueFollowUpsToday ?? 0,
    };
  }

  payload.version = await version;
  return <RoleHomeDashboard data={payload} />;
}
