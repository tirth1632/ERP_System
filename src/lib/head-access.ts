import type { Prisma } from "@prisma/client";
import { sectionHead, sections, type AccessRow } from "./portal-access";

// A new section inherits only rules the existing heads already share.
// Keep the employee defaults for areas that still need an admin decision.
export function agreedAccess(roles: { permissions: AccessRow[] }[]) {
  const shared = new Map<string,AccessRow>();
  if (!roles.length) return shared;
  for (const {keys} of sections) {
    const rows = roles[0].permissions.filter(p=>keys.includes(p.moduleKey as typeof keys[number]));
    if (rows.length === keys.length && roles.every(r=>rows.every(p=>r.permissions.some(q=>
      p.moduleKey === q.moduleKey && p.scope === q.scope && p.accessLevel === q.accessLevel
    )))) {
      for(const row of rows) shared.set(row.moduleKey,row);
    }
  }
  return shared;
}

export async function sharedHeadAccess(db: Prisma.TransactionClient) {
  const branches = await db.orgBranch.findMany({ where: { isActive:true }, select:{headRoleCode:true} });
  const codes = new Set(branches.map(b=>b.headRoleCode));
  const roles = await db.portalRole.findMany({
    where: {isActive:true},
    select: {code:true,defaultHrmRole:true,permissions:{select:{moduleKey:true,scope:true,accessLevel:true}}},
  });
  return agreedAccess(roles.filter(role=>sectionHead(role,codes)));
}
