import { inquirySchema, recordInquiry } from "@/modules/crm/website-inquiry";

const allowed = new Set([
  "https://joyousindustries.in", "https://www.joyousindustries.in",
  ...(process.env.WEBSITE_ORIGINS ?? "").split(",").map(s => s.trim()).filter(Boolean),
  ...(process.env.NODE_ENV === "development" || process.env.JOYOUS_LOCAL_WEBSITE === "1" ? ["http://localhost:5173", "http://127.0.0.1:5173",
    "http://localhost:4173", "http://127.0.0.1:4173"] : []),
]);
const requests = new Map<string, { count: number; ends: number }>();

function headersFor(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowed.has(origin) && origin !== new URL(request.url).origin) return null;
  const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

export function OPTIONS(request: Request) {
  const headers = headersFor(request);
  return headers ? new Response(null, { status: 204, headers }) : new Response(null, { status: 403 });
}

export async function POST(request: Request) {
  const headers = headersFor(request);
  if (!headers) return new Response(null, { status: 403 });
  const fail = (status: number, message: string) => Response.json({ success: false, message }, { status, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return fail(415, "JSON required.");
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
  const now = Date.now();
  if (requests.size >= 5000) for (const [key, bucket] of requests) if (bucket.ends <= now) requests.delete(key);
  let bucket = requests.get(ip);
  if (!bucket || bucket.ends <= now) {
    if (requests.size >= 5000) return fail(429, "Please retry in one minute.");
    bucket = { count: 0, ends: now + 60000 };
    requests.set(ip, bucket);
  }
  if (++bucket.count > 10) return fail(429, "Too many inquiries. Please retry in one minute.");
  const reader = request.body?.getReader();
  if (!reader) return fail(400, "Inquiry required.");
  const bytes = new Uint8Array(24576);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        return fail(413, "Inquiry too large.");
      }
      bytes.set(value, size);
      size += value.length;
    }
  } catch { return fail(400, "Unable to read inquiry."); }
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder().decode(bytes.subarray(0, size))); }
  catch { return fail(400, "Invalid JSON."); }
  const result = inquirySchema.safeParse(raw);
  if (!result.success) {
    const errors = Object.fromEntries(result.error.issues.map(issue => [issue.path[0], issue.message]));
    return Response.json({ success:false, message:"Please check the inquiry fields.", errors }, { status:400, headers });
  }
  try {
    const { referenceNumber, created } = await recordInquiry(result.data);
    return Response.json({ success: true, inquiryId: referenceNumber, referenceNumber,
      message: "Thank you. Our team has received your inquiry." }, { status: created ? 201 : 200, headers });
  } catch (err) {
    console.error("Website inquiry could not be saved", err instanceof Error ? err.name : "Database error");
    return fail(503, "Unable to save your inquiry. Please retry shortly.");
  }
}
