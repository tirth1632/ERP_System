import path from "path";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createFreshPrismaClient(): PrismaClient {
  if (process.env.NODE_ENV !== "production" && typeof process !== "undefined") {
    try {
      const getBuiltinModule = (
        process as unknown as {
          getBuiltinModule?: (id: string) => {
            createRequire?: (filename: string) => NodeRequire;
          };
        }
      ).getBuiltinModule;
      const nodeModule = getBuiltinModule?.("module");
      const req = nodeModule?.createRequire?.(path.join(process.cwd(), "package.json"));
      if (req?.cache) {
        for (const key of Object.keys(req.cache)) {
          if (
            (key.includes(".prisma") ||
              key.includes("@prisma\\client") ||
              key.includes("@prisma/client")) &&
            !key.endsWith(".node")
          ) {
            delete req.cache[key];
          }
        }
        const freshModule = req("@prisma/client") as { PrismaClient: typeof PrismaClient };
        return new freshModule.PrismaClient({
          log: ["error", "warn"],
        });
      }
    } catch (err) {
      console.warn("Failed to hot-reload PrismaClient from node cache:", err);
    }
  }

  return new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

const cached = globalForPrisma.prisma;
const hasLatestModels = Boolean(
  cached &&
    "orgBranch" in cached &&
    "accessReview" in cached && "overtimePlan" in cached && "stockMovement" in cached
);

if (cached && !hasLatestModels) {
  void cached.$disconnect().catch(() => {});
}

export const prisma = hasLatestModels
  ? cached!
  : createFreshPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
