import { createServer } from "node:https";
import { randomBytes, randomInt } from "node:crypto";
import { execFile } from "node:child_process";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { forward } from "./forward.mjs";

export const port = 8768;

export function addresses(interfaces = networkInterfaces()) {
  const choices = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (/^(vEthernet|VirtualBox|VMware|Tailscale|Loopback)/i.test(name)) continue;
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address))
        choices.push({ name, address: entry.address });
    }
  }
  return choices.sort((a,b) => Number(/wi-?fi/i.test(b.name)) - Number(/wi-?fi/i.test(a.name)));
}

function pairingPage(res, message, digits = 6) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
  res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Connect to Joyous</title><style>
    body{margin:0;background:#f1f5f9;color:#14213b;font:16px/1.5 system-ui}
    form{margin:12vh auto;padding:24px;max-width:360px;background:white;border-radius:18px}
    input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;border:1px solid #cbd5e1;border-radius:10px;margin:8px 0}
    button{background:#14213b;color:white;font-weight:600}input{letter-spacing:5px;font-size:22px}strong{color:#b91c1c}
    </style><form method="post" action="/pair"><h2>Connect to Joyous</h2>
    <p>Open Phone sync on the PC. ${digits === 6 ? "Enter the 6-digit employee or admin code from Same Wi-Fi." : "Under Mobile data, enter the 10-digit employee code or generate a 12-digit admin code."}</p>
    <strong>${message}</strong><label>Pairing code<input name="code" inputmode="numeric" pattern="${digits === 6 ? "[0-9]{6}" : "[0-9]{10}|[0-9]{12}"}" maxlength="${digits === 6 ? 6 : 12}" required autocomplete="off"></label>
    <button>Connect</button></form></html>`);
}

export function newWifiAdminPairing(employeeCode, previousCode) {
  let code;
  do { code = String(randomInt(100000, 1000000)); } while (code === employeeCode || code === previousCode);
  return { code, used: false, until: Date.now() + 300000 };
}

export function phoneHandler(origin, code, backend = 3000, wifiAdmin, remote = null) {
  const token = randomBytes(32).toString("hex");
  const cookie = "__Host-joyous-pair=" + token;
  const issueAdminCookie = () => "__Host-joyous-pair=" + randomBytes(32).toString("hex");
  let adminCookie = issueAdminCookie();
  let attempts = 0, reset = 0;
  return async (req, res) => {
    const reject = (status, text) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "text/plain" }).end(text);
    };
    if ("https://" + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin))
      return reject(403, "Invalid PC address");
    if (req.url === "/api/health" && req.method === "GET") {
      try {
        const health = await fetch("http://127.0.0.1:" + backend + "/api/health", { signal: AbortSignal.timeout(5000) });
        if (!health.ok || (await health.json()).db !== "connected") throw new Error();
        if (remote?.marker) res.setHeader("X-Joyous-Instance", remote.marker);
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify({ status: "ok", db: "connected" }));
      } catch { return reject(503, "PC unavailable"); }
    }
    if (req.url === "/pair" && req.method === "POST") {
      if (req.headers.origin !== origin) return reject(403, "Invalid origin");
      const retry = message => pairingPage(res, message, remote ? 10 : 6);
      if (Date.now() >= reset) { reset = Date.now() + 60000; attempts = 0; }
      if (++attempts > 10) return retry("Too many attempts. Wait a minute and retry.");
      let body = "";
      try {
        for await (const data of req) {
          body += data;
          if (body.length > 80) return reject(400, "Invalid code");
        }
      } catch { return res.destroy(); }
      const entered = new URLSearchParams(body).get("code");
      const adminTicket = remote ? remote.admin : wifiAdmin;
      const admin = !!adminTicket?.code && entered === adminTicket.code;
      const ticket = admin ? adminTicket : remote;
      if (ticket && (ticket.used || Date.now() >= ticket.until))
        return retry("Code expired or used. Generate a new code in Phone sync.");
      if (!admin && entered !== (ticket ? ticket.code : code)) return retry("Incorrect pairing code.");
      if (ticket) ticket.used = true;
      // Only the most recently paired admin phone retains admin access.
      if (admin) adminCookie = issueAdminCookie();
      attempts = 0;
      // A new pairing must not inherit the previous phone user's portal session.
      const expire = (req.headers.cookie || "").split(/;\s*/).map(c => c.split("=")[0])
        .filter(name => /^(?:(?:__Secure-)?authjs\.session-token(?:\.\d+)?|joyus_view_as)$/.test(name))
        .map(name => name + "=; Secure; HttpOnly; Path=/; Max-Age=0");
      return res.writeHead(303, { Location: "/employee", "Cache-Control": "no-store",
        "Set-Cookie": [(admin ? adminCookie : cookie) + "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000", ...expire] }).end();
    }
    const cookies = (req.headers.cookie || "").split(/;\s*/);
    const admin = cookies.includes(adminCookie);
    if (!admin && !cookies.includes(cookie)) {
      if (req.url === "/employee" && req.method === "GET") return pairingPage(res, "", remote ? 10 : 6);
      return reject(403, "Pair this phone with Joyous first.");
    }
    const path = req.url.split("?")[0];
    if (/\.\.|%2e|%2f|%5c|\\/i.test(path)) return reject(403, "Invalid path");
    // Older Android builds redirect "/" back to /employee. Keep the dashboard on a stable URL.
    if (admin && path === "/" && req.method === "GET")
      return res.writeHead(307, { Location: "/dashboard" + req.url.slice(1), "Cache-Control": "no-store" }).end();
    const shared = /^\/(employee|login|change-password|_next\/static|_next\/image|favicon\.ico|manifest\.webmanifest|api\/(auth|hrm|notifications|files))(\/|$)/.test(path);
    const workspace = /^\/(dashboard|crm|hrm|production|account|settings|forbidden|statement|api\/(dashboard|statement|crm|production|account|companies|commissions|audit-logs|settings\/(access-reviews|company|logo|lookups|org-chart|permissions|users|view-as)))(\/|$)/.test(path);
    // Forward only CRM and the switch POST. The portal verifies the signed session,
    // live CRM permission and company grants. Pairing alone never grants CRM access.
    const crm = path === "/crm" || path.startsWith("/api/crm/") ||
      (path === "/api/companies" && req.method === "POST");
    const session = cookies.some(c => /^(?:__Secure-)?authjs\.session-token(?:\.0)?=.+/.test(c));
    if (!shared && !(admin && workspace) && !(crm && session)) return reject(403, "Employee access only");
    req.headers["x-joyous-workspace"] = shared ? "0" : crm ? "crm" : "1";
    req.headers.cookie = cookies.filter(value => !value.startsWith("__Host-joyous-pair=")).join("; ");
    req.headers["x-joyous-pair"] = admin ? "admin" : "employee";
    req.headers["x-joyous-connection"] = remote ? "internet" : "wifi";
    forward(req, res, origin, backend, reject);
  };
}

export async function startWifi(address) {
  if (!addresses().some(choice => choice.address === address)) throw new Error("Select a current LAN address.");
  const { stdout } = await promisify(execFile)("python",
    [join(process.cwd(), "mobile", "wifi-cert.py"), "issue", address], { windowsHide: true, timeout: 10000 });
  const code = String(randomInt(100000, 1000000));
  const admin = { code: "", used: true, until: 0 };
  const server = createServer(JSON.parse(stdout), phoneHandler("https://" + address + ":" + port, code, 3000, admin));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, address, () => resolve());
  });
  return { server, address, code, admin };
}
