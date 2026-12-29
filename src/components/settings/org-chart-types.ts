export interface OrgBranchDTO {
  id: string;
  code: string;
  name: string;
  colorHex: string;
  headRoleCode: string;
  departmentId: string | null;
  department?: { id: string; name: string; code: string } | null;
  headEmployeeId: string | null;
  headEmployee?: { id: string; fullName: string; empCode: string } | null;
  deputyEmployeeId: string | null;
  deputyEmployee?: { id: string; fullName: string; empCode: string } | null;
  actingHeadEmployeeId: string | null;
  actingHeadEmployee?: { id: string; fullName: string; empCode: string } | null;
  actingFrom: string | null;
  actingTo: string | null;
  maxTeamSizeWarning: number;
  sortOrder: number;
  isActive: boolean;
  isHidden: boolean;
}

export interface OrgPersonDTO {
  nodeKey: string;
  userId: string | null;
  employeeId: string | null;
  empCode: string | null;
  name: string;
  email: string;
  phone: string | null;
  designation: string;
  roleCode: string | null;
  roleName: string;
  hrmRole: string;
  departmentId: string | null;
  departmentName: string | null;
  orgBranchId: string | null;
  reportingManagerId: string | null;
  reportingManagerName: string | null;
  isDeputyHead: boolean;
  isActiveUser: boolean;
  employeeStatus: string | null;
  portalStatus: "ACTIVE" | "INVITED" | "DEACTIVATED" | "NO_LOGIN";
  lastLoginAt: string | null;
  userCreatedAt: string | null;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  inviteExpiresAt: string | null;
  lastAccessReviewedAt: string | null;
  isAdminRoot: boolean;
  allocationBucket:
    | "ADMIN_ROOT"
    | "BRANCH_HEAD"
    | "BRANCH_TEAM"
    | "BRANCH_UNALLOCATED"
    | "GLOBAL_UNALLOCATED";
}

export interface OrgWorkspaceDTO {
  branches: OrgBranchDTO[];
  people: OrgPersonDTO[];
  departments: Array<{ id: string; name: string; code: string }>;
  roles?: Array<{ code: string; name: string }>;
  summary: {
    totalUsers: number;
    active: number;
    invited: number;
    unallocated: number;
    vacantHeads: number;
    inactive30Days: number;
    noLoginEmployees: number;
  };
  alerts: {
    vacantBranches: Array<{ id: string; name: string }>;
    oversizedTeams: Array<{ branchId: string; branchName: string; teamCount: number; limit: number }>;
    adminCount: number;
    onlyOneAdmin: boolean;
    tooManyAdmins: boolean;
    staleInvites7d: Array<{ id: string; name: string; email: string }>;
    exitedActiveLogins: Array<{
      userId: string;
      employeeId: string | null;
      name: string;
      email: string;
    }>;
  };
  actingSuggestions: Array<{
    branchId: string;
    branchName: string;
    headEmployeeId: string;
    fromDate: string;
    toDate: string;
    status: string;
    policyName: string;
  }>;
  accessReviewStatus: {
    lastReviewedAt: string | null;
    lastReviewedBy: string | null;
    nextDueAt: string | null;
    isDue: boolean;
  };
  matrixByRole: Record<
    string,
    Array<{
      moduleKey: string;
      moduleLabel: string;
      accessLevel: string;
      scope: string;
      notes: string | null;
      constraintsJson?: Record<string, unknown> | null;
    }>
  >;
  auditByEntity: Record<
    string,
    Array<{
      id: string;
      action: string;
      entityType: string;
      before: unknown;
      after: unknown;
      actorName: string;
      createdAt: string;
    }>
  >;
}

export interface DraftMoveChange {
  nodeKey: string;
  personName: string;
  userId: string | null;
  employeeId: string | null;
  fromLabel: string;
  toLabel: string;
  branchId: string | null;
  reportingManagerId: string | null;
  roleCode?: string;
}
