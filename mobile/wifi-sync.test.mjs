import { test } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { addresses, phoneHandler, newWifiAdminPairing } from "./wifi-sync.mjs";
import { checkInternet, newAdminPairing, newPairing } from "./internet-sync.mjs";

test("internet pairing expires, is single-use and never permits the Wi-Fi admin code", async t => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.onTestFinished(() => { server.close(); server.closeAllConnections(); });
  const host = "127.0.0.1:" + server.address().port;
  const origin = "https://" + host;
  const pairing = newPairing();
  assert.match(pairing.code, /^\d{10}$/);
  server.on("request", phoneHandler(origin, null, 3000, { code:"733154", used:false, until:Date.now()+60000 }, pairing));
  const pair = code => fetch("http://" + host + "/pair", { method: "POST",
    headers: { origin }, body: new URLSearchParams({ code }), redirect: "manual" });
  assert.equal((await pair("733154")).headers.has("set-cookie"), false);
  pairing.until = Date.now() - 1;
  assert.equal((await pair(pairing.code)).headers.has("set-cookie"), false);
  Object.assign(pairing, newPairing());
  const attempts = await Promise.all([pair(pairing.code), pair(pairing.code)]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 303]);
  assert.equal(pairing.used, true);
});

test("internet admin requires an independent PC-issued code and replaces the previous admin phone", async t => {
  const backend = createServer((req, res) => res.end(req.headers["x-joyous-pair"]));
  const server = createServer();
  for (const listener of [backend, server]) {
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    t.onTestFinished(() => { listener.close(); listener.closeAllConnections(); });
  }
  const host = "127.0.0.1:" + server.address().port;
  const origin = "https://" + host;
  const pairing = { ...newPairing(), admin: newAdminPairing() };
  server.on("request", phoneHandler(origin, null, backend.address().port, undefined, pairing));
  const get = (path, options) => fetch("http://" + host + path, options);
  const pair = async code => (await get("/pair", { method: "POST", headers: { origin },
    body: new URLSearchParams({ code }), redirect: "manual" })).headers.get("set-cookie")?.split(";")[0];
  const role = cookie => get("/login", { headers: { cookie, "x-joyous-pair": "admin" } });
  assert.match(pairing.admin.code, /^\d{12}$/);
  pairing.admin.until = Date.now() - 1;
  assert.equal(await pair(pairing.admin.code), undefined);
  pairing.admin = newAdminPairing();
  const employee = await pair(pairing.code);
  const admin = await pair(pairing.admin.code);
  assert.equal(await pair(pairing.admin.code), undefined);
  assert.equal(await (await role(employee)).text(), "employee");
  assert.equal(await (await role(admin)).text(), "admin");
  for (const path of ["/dashboard", "/crm?tab=leads", "/production", "/hrm", "/account", "/settings",
      "/api/companies", "/api/commissions", "/statement", "/api/statement", "/api/dashboard/version", "/api/crm/leads", "/api/settings/users", "/api/production", "/api/audit-logs"]) {
    assert.equal((await get(path, { headers: { cookie: employee, "x-joyous-pair": "admin" } })).status, 403);
    assert.equal(await (await get(path, { headers: { cookie: admin } })).text(), "admin");
  }
  assert.equal(await (await get("/api/hrm/my-pay", {headers:{cookie:employee}})).text(), "employee");
  const editor = { cookie: employee + "; __Secure-authjs.session-token=fixture" };
  for (const path of ["/crm?tab=customers", "/api/crm/leads"]) {
    assert.equal(await (await get(path, { headers: editor })).text(), "employee");
  }
  assert.equal(await (await get("/api/companies", { method: "POST", headers: editor })).text(), "employee");
  for (const path of ["/dashboard", "/api/companies", "/api/settings/users", "/account", "/hrm", "/production"]) {
    assert.equal((await get(path, { headers: editor })).status, 403);
  }
  const home = await get("/", { headers: { cookie: admin }, redirect: "manual" });
  assert.equal(home.headers.get("location"), "/dashboard");
  assert.equal((await get("/api/settings/phone-sync", { headers: { cookie: admin } })).status, 403);
  pairing.admin = newAdminPairing();
  const replacement = await pair(pairing.admin.code);
  assert.equal((await role(admin)).status, 403);
  assert.equal(await (await role(replacement)).text(), "admin");
  assert.equal(await (await role(employee)).text(), "employee");
});

test("only private network addresses are offered, with Wi-Fi first", () => {
  const entry = address => [{ family: "IPv4", address }];
  const list = addresses({
    Ethernet: entry("172.31.2.3"), "Wi-Fi": entry("192.168.1.8"),
    Tailscale: entry("10.0.0.2"), "vEthernet (WSL)": entry("172.16.0.1"),
    Public: entry("172.32.0.1"), Loopback: entry("127.0.0.1"),
  });
  assert.deepEqual(list.map(a => a.name), ["Wi-Fi", "Ethernet"]);
});

test("pairing gates employee endpoints and never forwards the pairing cookie", async t => {
  async function listen(server) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.onTestFinished(() => { server.close(); server.closeAllConnections(); });
    return server.address().port;
  }
  let forwarded = 0;
  const backend = await listen(createServer((req, res) => {
    forwarded++;
    res.setHeader("X-Test-Pair", req.headers["x-joyous-pair"]);
    res.setHeader("X-Test-Workspace", req.headers["x-joyous-workspace"]);
    if (req.url === "/employee") {
      res.writeHead(302, { location: "http://localhost:" + backend + "/login?callbackUrl=/employee",
        "set-cookie": "demo=test; HttpOnly" }).end();
      return;
    }
    res.end(req.headers.cookie);
  }));
  const proxy = createServer();
  const port = await listen(proxy);
  const origin = "https://127.0.0.1:" + port;
  const get = (path, options) => fetch("http://127.0.0.1:" + port + path, options);
  const pair = code => get("/pair", { method: "POST", headers: { origin },
    redirect: "manual", body: new URLSearchParams({ code }) });
  const ticket = newWifiAdminPairing("123456");
  assert.match(ticket.code, /^\d{6}$/);
  assert.notEqual(ticket.code, "123456");
  assert.ok(ticket.until > Date.now() && ticket.until <= Date.now()+300000);
  proxy.on("request", phoneHandler(origin, "123456", backend, ticket));
  assert.match(await (await get("/employee")).text(), /Pairing code/);
  assert.equal((await get("/api/notifications")).status, 403);
  assert.match(await (await pair("000000")).text(), /Incorrect/);
  const result = await pair("123456");
  assert.equal(result.status, 303);
  const cookie = result.headers.get("set-cookie").split(";")[0] + "; session=demo";
  const options = { headers: { cookie, "x-joyous-pair": "admin" } };
  for (const path of ["/api/settings/phone-sync", "/employees", "/api/notifications-admin"])
    assert.equal((await get(path, options)).status, 403);
  assert.equal(forwarded, 0);
  const headers = { cookie: cookie + "; authjs.session-token.0=fixture", "x-joyous-workspace": "0" };
  for (const [path,method] of [["/crm","GET"],["/api/crm/leads","GET"],["/api/companies","POST"]]) {
    const response = await get(path, {method, headers});
    assert.equal(response.headers.get("x-test-pair"), "employee");
    assert.equal(response.headers.get("x-test-workspace"), "crm");
    assert.doesNotMatch(await response.text(), /joyous-pair/);
  }
  assert.equal((await get("/api/companies", { headers })).status, 403);
  assert.equal((await get("/api/companies", { method:"POST", ...options })).status, 403);
  assert.equal(await (await get("/api/notifications", options)).text(), "session=demo");
  const reply = await get("/employee", { ...options, redirect: "manual" });
  assert.equal(reply.headers.get("x-test-pair"), "employee");
  ticket.until = Date.now()-1;
  const expiredCode = ticket.code;
  assert.equal((await pair(expiredCode)).headers.has("set-cookie"), false);
  Object.assign(ticket, newWifiAdminPairing("123456", expiredCode));
  assert.notEqual(ticket.code, expiredCode);
  const admin = await pair(ticket.code);
  assert.equal((await pair(ticket.code)).headers.has("set-cookie"), false);
  const adminHeaders = { cookie: admin.headers.get("set-cookie").split(";")[0] };
  const freshPair = await get("/pair", { method: "POST", redirect: "manual",
    headers: { origin, cookie: "__Secure-authjs.session-token.0=old" },
    body: new URLSearchParams({ code: "123456" }) });
  assert.match(freshPair.headers.get("set-cookie"), /__Secure-authjs\.session-token\.0=;[^,]*Max-Age=0/);
  assert.equal((await get("/login", { headers: adminHeaders })).headers.get("x-test-pair"), "admin");
  assert.equal((await get("/api/settings/phone-sync", { headers: adminHeaders })).status, 403);
  assert.equal(reply.headers.get("location"), origin + "/login?callbackUrl=/employee");
  assert.match(reply.headers.get("set-cookie"), /; Secure/);
  Object.assign(ticket, newWifiAdminPairing("123456", ticket.code));
  assert.equal((await pair(ticket.code)).status,303);
  assert.equal((await get("/login", {headers:adminHeaders})).status,403);
  assert.equal((await get("/login", options)).headers.get("x-test-pair"),"employee");
  proxy.removeAllListeners("request");
  proxy.on("request", phoneHandler(origin, "654321", backend));
  assert.equal((await get("/login", { headers: adminHeaders })).status, 403);
  assert.equal((await get("/api/notifications", options)).status, 403);
  for (let i = 0; i < 10; i++) await (await pair("000000")).text();
  assert.match(await (await pair("654321")).text(), /Too many attempts/);
});

test("a registered link needs public DNS and a healthy response from this exact PC", async () => {
  const url = "https://sync.example";
  const unavailable = async () => { throw new Error("request failed", { cause: { code: "ENOTFOUND" } }); };
  assert.equal(await checkInternet(url, "pc", unavailable), "dns");
  const response = (marker, db = "connected") => async (path, options) => {
    assert.equal(path, url + "/api/health");
    assert.equal(options.redirect, "manual");
    return Response.json({status:"ok",db}, {headers: {"x-joyous-instance":marker}});
  };
  assert.equal(await checkInternet(url, "pc", response("other")), "unavailable");
  assert.equal(await checkInternet(url, "pc", response("pc","offline")), "unavailable");
  assert.equal(await checkInternet(url, "pc", response("pc")), "ready");
  assert.equal(await checkInternet(url, "pc", async () => new Response("Offline", {status:503})), "unavailable");
});

test("public health probe confirms the pairing proxy without exposing pairing codes", async t => {
  const backend = createServer((req,res) => res.end(JSON.stringify({db:"connected"})));
  const server = createServer();
  for (const listener of [backend,server]) {
    listener.listen(0,"127.0.0.1");
    await once(listener,"listening");
    t.onTestFinished(()=>{listener.close();listener.closeAllConnections()});
  }
  const host = "127.0.0.1:" + server.address().port;
  const pairing = {...newPairing(), marker:"session-test"};
  server.on("request",phoneHandler("https://" + host,null,backend.address().port,undefined,pairing));
  const result = await checkInternet("http://" + host, pairing.marker);
  assert.equal(result,"ready");
  assert.equal(pairing.used,false);
  const res = await fetch("http://" + host + "/api/health");
  assert.deepEqual(await res.json(),{status:"ok",db:"connected"});
});
