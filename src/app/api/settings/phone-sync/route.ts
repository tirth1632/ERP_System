import { getCurrentUser, isAdminRole } from "@/lib/rbac";
import { addresses, port, startWifi, newWifiAdminPairing } from "../../../../../mobile/wifi-sync.mjs";
import { newAdminPairing, newPairing, startInternet } from "../../../../../mobile/internet-sync.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type State = { active?: Awaited<ReturnType<typeof startWifi>>; internet?: Awaited<ReturnType<typeof startInternet>>; busy?: boolean };
const canRelay = process.env.NODE_ENV === "production" && process.env.JOYOUS_LOCAL_BUILD === "1";
const shared = globalThis as typeof globalThis & { joyousWifi?: State };
const state = shared.joyousWifi ??= {} as State;

async function allowed(request: Request) {
  const host = request.headers.get("host");
  if (!host || !["127.0.0.1:3000", "localhost:3000"].includes(host) ||
      request.headers.has("tailscale-user-login") ||
      (request.method !== "GET" && request.headers.get("origin") !== "http://" + host)) return false;
  const user = await getCurrentUser();
  return user && user.company==="main" && isAdminRole(user) && !user.mustChangePassword && !user.isViewAsPreview;
}

async function status() {
  const session = state.active;
  const link = state.internet;
  const health = link?.server.listening ? await link.check() : null;
  const internet = link?.server.listening ? {
    health,
    address: link.address, expires: link.expires, until: link.pairing.until,
    code: health !== "ready" || link.pairing.used || link.pairing.until <= Date.now() ? null : link.pairing.code,
    adminCode: health !== "ready" || link.pairing.admin.used || link.pairing.admin.until <= Date.now() ? null : link.pairing.admin.code,
    adminUntil: link.pairing.admin.until,
  } : null;
  return Response.json({ addresses: addresses(), port, canRelay, internet, active: session?.server.listening
    ? { address: session.address, code: session.code, adminUntil: session.admin.until,
        adminCode: session.admin.used || session.admin.until <= Date.now() ? null : session.admin.code } : null }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  if (!await allowed(request)) return new Response(null, { status: 403 });
  return status();
}

export async function POST(request: Request) {
  if (!await allowed(request)) return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null);
  if (state.busy) return Response.json({ error: "Sync is changing. Retry shortly." }, { status: 409 });
  state.busy = true;
  try {
    if (body?.action === "internet-stop") {
      state.internet?.stop();
      state.internet = undefined;
    } else if (canRelay && body?.action === "internet-start") {
      if (!state.internet?.server.listening) state.internet = await startInternet();
    } else if (canRelay && body?.action === "internet-retry" && state.internet?.server.listening) {
      const previous = state.internet;
      if (await previous.check(true) !== "ready") {
        const replacement = await startInternet();
        state.internet = replacement;
        previous.stop();
      }
    } else if (canRelay && body?.action === "internet-code" && state.internet?.server.listening) {
      Object.assign(state.internet.pairing, newPairing());
    } else if (canRelay && body?.action === "internet-admin-code" && state.internet?.server.listening) {
      state.internet.pairing.admin = newAdminPairing();
    } else if (body?.action === "wifi-admin-code" && state.active?.server.listening) {
      const session = state.active;
      Object.assign(session.admin, newWifiAdminPairing(session.code, session.admin.code));
    } else if (body?.action === "stop") {
      const server = state.active?.server;
      server?.close();
      server?.closeAllConnections();
      state.active = undefined;
    } else if (body?.action === "start" && addresses().some(item => item.address === body.address)) {
      if (!state.active?.server.listening) state.active = await startWifi(body.address);
    } else return Response.json({ error: "Select a current Wi-Fi address." }, { status: 400 });
    return await status();
  } catch (error) {
    if (body?.action === "internet-start" || body?.action === "internet-retry") return Response.json({ error:
      (error as NodeJS.ErrnoException).code === "ENOENT" ? "Install cloudflared in the Joyous PhoneSync folder on this PC." :
      "Could not connect to Cloudflare. Check the PC internet connection and try again." }, { status: 503 });
    const busy = (error as NodeJS.ErrnoException).code === "EADDRINUSE";
    return Response.json({ error: busy ? "The Wi-Fi port is already in use." : "Could not start Wi-Fi sync. Check the paired APK setup and Python on this PC." }, { status: 503 });
  } finally { state.busy = false; }
}
