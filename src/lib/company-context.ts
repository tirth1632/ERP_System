import {headers} from "next/headers";
import path from "node:path";

// Next memoizes headers() per request. Resolve it before accessing lazy Prisma delegates.
const requestKeys = new WeakMap<ReturnType<typeof headers>, string>();

function readCompany(h: Pick<Headers, "get">) {
  const key=h.get("x-joyous-company");
  if(!key || !/^[a-z][a-z0-9_]{1,29}$/.test(key)) throw new Error("Missing company context");
  return key;
}
export async function requestCompanyKey() {
  if (process.env.VITEST) return "main";
  const request = headers();
  const key = readCompany(await request);
  requestKeys.set(request, key);
  return key;
}

export function companyKey() {
  if (process.env.VITEST) return "main";
  const request = headers();
  // Public routes without a session still use Next 15's synchronous header access.
  return requestKeys.get(request) ?? readCompany(request as unknown as Headers);
}

export function uploadsRoot(){
  const root=path.resolve(process.env.UPLOAD_DIR||"./uploads");
  const key=companyKey();
  return key==="main"?root:path.join(path.dirname(root),path.basename(root)+"-companies",key);
}
