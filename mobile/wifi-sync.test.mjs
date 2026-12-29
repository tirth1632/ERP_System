import { test } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { addresses, phoneHandler } from "./wifi-sync.mjs";
import { newAdminPairing, newPairing } from "./internet-sync.mjs";

test("internet pairing expires, is single-use and never permits the Wi-Fi admin code", async t => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.onTestFinished(() => { server.close(); server.closeAllConnections(); });
  const host = "127.0.0.1:" + server.address().port;
  const origin = "https://" + host;
  const pairing = newPairing();
  assert.match(pairing.code, /^\d{10}$/);
  server.on("request", phoneHandler(origin, null, 3000, "733154", pairing));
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
      "/api/dashboard/version", "/api/crm/leads", "/api/settings/users", "/api/production", "/api/audit-logs"]) {
    assert.equal((await get(path, { headers: { cookie: employee, "x-joyous-pair": "admin" } })).status, 403);
    assert.equal(await (await get(path, { headers: { cookie: admin } })).text(), "admin");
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
  proxy.on("request", phoneHandler(origin, "123456", backend, "731684"));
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
  assert.equal(await (await get("/api/notifications", options)).text(), "session=demo");
  const reply = await get("/employee", { ...options, redirect: "manual" });
  assert.equal(reply.headers.get("x-test-pair"), "employee");
  const admin = await pair("731684");
  const adminHeaders = { cookie: admin.headers.get("set-cookie").split(";")[0] };
  const freshPair = await get("/pair", { method: "POST", redirect: "manual",
    headers: { origin, cookie: "__Secure-authjs.session-token.0=old" },
    body: new URLSearchParams({ code: "123456" }) });
  assert.match(freshPair.headers.get("set-cookie"), /__Secure-authjs\.session-token\.0=;[^,]*Max-Age=0/);
  assert.equal((await get("/login", { headers: adminHeaders })).headers.get("x-test-pair"), "admin");
  assert.equal((await get("/api/settings/phone-sync", { headers: adminHeaders })).status, 403);
  assert.equal(reply.headers.get("location"), origin + "/login?callbackUrl=/employee");
  assert.match(reply.headers.get("set-cookie"), /; Secure/);
  proxy.removeAllListeners("request");
  proxy.on("request", phoneHandler(origin, "654321", backend));
  assert.equal((await get("/login", { headers: adminHeaders })).status, 403);
  assert.equal((await get("/api/notifications", options)).status, 403);
  for (let i = 0; i < 10; i++) await (await pair("000000")).text();
  assert.match(await (await pair("654321")).text(), /Too many attempts/);
});
