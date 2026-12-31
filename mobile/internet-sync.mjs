import { spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { phoneHandler } from "./wifi-sync.mjs";

export function newPairing() {
  return { code: String(randomInt(1000000000, 10000000000)), used: false, until: Date.now() + 600000 };
}

export function newAdminPairing() {
  return { code: String(randomInt(100000000000, 1000000000000)), used: false, until: Date.now() + 300000 };
}

// A registered tunnel can still have no public DNS record or reach a stale origin.
export async function checkInternet(address, marker, request = fetch) {
  try {
    const res = await request(address + "/api/health", {
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(7000),
    });
    if (res.status !== 200 || res.headers.get("x-joyous-instance") !== marker) {
      await res.body?.cancel();
      return "unavailable";
    }
    const data = await res.json();
    return data.status === "ok" && data.db === "connected" ? "ready" : "unavailable";
  } catch (error) {
    return ["ENOTFOUND","EAI_AGAIN"].includes(error?.cause?.code) ? "dns" : "unavailable";
  }
}

export async function startInternet(backend = 3000) {
  // Only the gated employee proxy listens here. Never tunnel the portal directly.
  const server = createServer((req, res) => res.writeHead(503).end());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const binary = process.platform === "win32"
    ? join(process.env.LOCALAPPDATA, "Joyous", "PhoneSync", "cloudflared.exe")
    : "cloudflared";
  const child = spawn(binary, ["tunnel", "--no-autoupdate", "--protocol", "http2",
    "--url", "http://127.0.0.1:" + server.address().port], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP,
      USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA },
  });
  let timeout;
  function stop() {
    clearTimeout(timeout);
    if (server.listening) server.close();
    server.closeAllConnections();
    if (!child.killed && child.exitCode === null) child.kill();
    process.off("exit", stop);
  }
  process.once("exit", stop);
  child.once("exit", stop);
  try {
    const address = await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("Tunnel timeout")), 45000);
      child.once("error", reject);
      child.once("exit", () => reject(new Error("Tunnel stopped")));
      let log = "";
      function inspect(chunk) {
        log = (log + chunk).slice(-8192);
        const link = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=\s)/i);
        if (link && log.includes("Registered tunnel connection")) resolve(link[0]);
      }
      child.stdout.on("data", inspect);
      child.stderr.on("data", inspect);
    });
    clearTimeout(timeout);
    if (!server.listening) throw new Error("Tunnel stopped");
    const pairing = { ...newPairing(), marker: randomBytes(16).toString("hex"), admin: { code: "", used: true, until: 0 } };
    server.removeAllListeners("request");
    server.on("request", phoneHandler(address, null, backend, undefined, pairing));
    const expires = Date.now() + 8 * 3600000;
    timeout = setTimeout(stop, expires - Date.now());
    let checked = 0, pending, activated = false;
    async function check(force = false) {
      if (!pending || (checked && (force || Date.now() - checked > 9000))) {
        checked = 0;
        pending = checkInternet(address, pairing.marker).then(result => {
          if (result === "ready" && !activated) {
            // DNS propagation must not consume the first pairing window.
            Object.assign(pairing, newPairing());
            activated = true;
          }
          checked = Date.now();
          return result;
        });
      }
      return pending;
    }
    return { server, address, pairing, expires, stop, check };
  } catch (error) {
    stop();
    throw error;
  }
}
