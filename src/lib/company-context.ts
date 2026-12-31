import {headers} from "next/headers";
import path from "node:path";

export function companyKey(){
  if(process.env.VITEST)return "main";
  // Next 15 exposes the request headers synchronously for Prisma's lazy delegates.
  const key=(headers() as unknown as Headers).get("x-joyous-company");
  if(!key || !/^[a-z][a-z0-9_]{1,29}$/.test(key)) throw new Error("Missing company context");
  return key;
}
export function uploadsRoot(){
  const root=path.resolve(process.env.UPLOAD_DIR||"./uploads");
  const key=companyKey();
  return key==="main"?root:path.join(path.dirname(root),path.basename(root)+"-companies",key);
}
