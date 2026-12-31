import { Prisma } from "@prisma/client";
import { requireApiAuth } from "@/lib/rbac";
import { accountAccess } from "@/modules/account/access";
import { entrySchema, ledgerData, LedgerError, saveEntry } from "@/modules/account/ledger";

export const dynamic = "force-dynamic";
const denied = () => new Response(null, {status:403});

export async function GET() {
  const {user,error}=await requireApiAuth();
  if (error) return error;
  if (!accountAccess(user).view) return denied();
  return Response.json(await ledgerData(),{headers:{"Cache-Control":"private, no-store"}});
}

export async function POST(request:Request) {
  const {user,error}=await requireApiAuth();
  if (error) return error;
  const rights=accountAccess(user);
  if (!rights.write) return denied();
  const parsed=entrySchema.safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return Response.json({error:parsed.error.issues[0].message},{status:400});
  if ("voidReason" in parsed.data && !rights.voidEntry) return denied();
  try {
    await saveEntry(user.id,parsed.data);
    return Response.json({saved:true});
  } catch(e) {
    if(e instanceof LedgerError) return Response.json({error:e.message},{status:409});
    if(e instanceof Prisma.PrismaClientKnownRequestError && e.code==="P2002")
      return Response.json({error:"This reference is already recorded. Check the existing entry."},{status:409});
    throw e;
  }
}
