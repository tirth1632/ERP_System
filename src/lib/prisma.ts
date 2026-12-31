import {companyKey} from "./company-context";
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

export const primary = hasLatestModels
  ? cached!
  : createFreshPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = primary;
}

const clients = new Map<string,PrismaClient>();
export function companyDb(code:string){
  if(code==="main")return primary;
  if(!/^[a-z][a-z0-9_]{1,29}$/.test(code)) throw new Error("Invalid company code");
  let client=clients.get(code);
  if(!client){
    const url=new URL(process.env.DATABASE_URL!);
    url.searchParams.set("schema","company_"+code);
    url.searchParams.set("connection_limit","4");
    client=new PrismaClient({datasourceUrl:url.toString()});
    clients.set(code,client);
  }
  return client;
}

// Resolve the client per request. Never change a shared client's schema.
export const prisma=new Proxy(primary,{
  get(_target,key){
    const db=companyDb(companyKey());
    const value=Reflect.get(db,key);
    return typeof value==="function"?value.bind(db):value;
  }
});
