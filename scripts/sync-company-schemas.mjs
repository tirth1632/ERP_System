import { PrismaClient } from "@prisma/client";
import {execFileSync} from "node:child_process";
import path from "node:path";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());
const main=new PrismaClient();
try{
  const companies=await main.companySpace.findMany({where:{ready:true},select:{code:true}});
  for(const {code} of companies){
    if(!/^[a-z][a-z0-9_]{1,29}$/.test(code)||code==="main")throw Error("Invalid company schema");
    const url=new URL(process.env.DATABASE_URL);
    url.searchParams.set("schema","company_"+code);
    // Same non-destructive schema sync as the main company. Refuse data loss.
    execFileSync(process.execPath,[path.resolve("node_modules/prisma/build/index.js"),"db","push","--skip-generate"],
      {env:{...process.env,DATABASE_URL:url.toString()},stdio:"inherit",windowsHide:true});
  }
}finally{
  await main.$disconnect();
}
