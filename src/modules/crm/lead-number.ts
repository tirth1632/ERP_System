import type { Prisma } from "@prisma/client";

export async function generateNextLeadNumber(tx: Prisma.TransactionClient): Promise<string> {
  // Share the numbering lock with public inquiries until the new lead commits.
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(8434042)`;
  const [row] = await tx.$queryRaw<{ next: string }[]>`
    SELECT (COALESCE(MAX(SUBSTRING("leadNumber" FROM 7)::numeric), 0) + 1)::text AS next
    FROM "Lead" WHERE "leadNumber" ~ '^JI-LD-[0-9]+$'
  `;
  return "JI-LD-" + row.next.padStart(4, "0");
}
