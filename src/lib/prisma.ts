import {companyKey} from "./company-context";
import path from "path";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  companyClients?: Map<string, PrismaClient>;
};

function createFreshPrismaClient(): PrismaClient {
  // The CRM dashboard fans out into many parallel queries. Leave connections
  // for linked companies on small servers, respecting explicit deployment limits.
  const options: { datasourceUrl?: string } = {};
  const connection = process.env.DATABASE_URL;
  if (connection && /^postgres(ql)?:\/\//.test(connection)) {
    const url = new URL(connection);
    if (!url.searchParams.has("connection_limit")) {
      url.searchParams.set("connection_limit", "8");
      options.datasourceUrl = url.toString();
    }
  }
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
          ...options,
          log: ["error", "warn"],
        });
      }
    } catch (err) {
      console.warn("Failed to hot-reload PrismaClient from node cache:", err);
    }
  }

  return new PrismaClient({
    ...options,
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

globalForPrisma.prisma = primary;

// Next can evaluate this module independently for pages, API routes and hot reloads.
// Share each schema's connection pool, never the selected company or user.
const clients = globalForPrisma.companyClients ??= new Map<string, PrismaClient>();
export function companyDb(code:string){
  if(code==="main")return primary;
  if(!/^[a-z][a-z0-9_]{1,29}$/.test(code)) throw new Error("Invalid company code");
  let client=clients.get(code);
  if(!client){
    const url=new URL(process.env.DATABASE_URL!);
    url.searchParams.set("schema","company_"+code);
    const limit = Number(url.searchParams.get("connection_limit"));
    url.searchParams.set("connection_limit", String(limit > 0 ? Math.min(limit, 4) : 4));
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
