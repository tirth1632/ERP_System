import { Prisma } from "@prisma/client";
import { configure } from "@/modules/production/manufacturing";
import { itemSchema,formulaSchema } from "@/modules/production/formula";
import { requireApiAuth } from "@/lib/rbac";
import { stockPermissions } from "@/modules/production/permissions";
import { movementSchema, postMovement, StockConflict, stockSnapshot } from "@/modules/production/stock";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, error } = await requireApiAuth();
  if (error) return error;
  const rights = stockPermissions(user);
  if (!rights.view || user.mustChangePassword) return new Response(null, { status:403 });
  const variant = new URL(request.url).searchParams.get("variant") || undefined;
  return Response.json({ ...await stockSnapshot(!!rights.kinds.length, variant, rights.kinds.includes("PRODUCED")), kinds: rights.kinds });
}

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth();
  if (error) return error;
  const rights = stockPermissions(user);
  if (!rights.kinds.length || user.mustChangePassword) return new Response(null, { status:403 });
  const body=await request.json().catch(()=>null);
  if(body?.action==="item" || body?.action==="formula"){
    if(!rights.kinds.includes(body.action==="item"?"OPENING":"PRODUCED")) return new Response(null,{status:403});
    const parsed=(body.action==="item"?itemSchema:formulaSchema).safeParse(body);
    if(!parsed.success) return Response.json({error:parsed.error.issues[0].message},{status:400});
    try{
      await configure(user.id,parsed.data);
      return Response.json({saved:true});
    }catch(err){
      if(err instanceof StockConflict) return Response.json({error:err.message},{status:409});
      if(err instanceof Prisma.PrismaClientKnownRequestError && err.code==="P2002")
        return Response.json({error:"SKU already in use."},{status:409});
      throw err;
    }
  }
  const parsed = movementSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error:parsed.error.issues[0].message }, { status:400 });
  if (!rights.kinds.includes(parsed.data.kind)) return new Response(null, { status:403 });
  try {
    const created = await postMovement(user.id, parsed.data);
    return Response.json({ saved:true }, { status:created ? 201 : 200 });
  } catch (err) {
    if (err instanceof StockConflict) return Response.json({ error:err.message }, { status:409 });
    throw err;
  }
}
