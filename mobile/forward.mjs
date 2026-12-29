import { request } from 'node:http';

export function forward(req, res, origin, backend, reject) {
  const headers = { ...req.headers, host: new URL(origin).host,
    "x-forwarded-host": new URL(origin).host, "x-forwarded-proto": "https" };
  for (const key of Object.keys(headers)) {
    if (key.startsWith("tailscale-") || key === "connection" || key === "upgrade" || key === "forwarded")
      delete headers[key];
  }
  const upstream = request({ hostname: "127.0.0.1", port: backend, path: req.url, method: req.method, headers }, reply => {
    const out = { ...reply.headers };
    // A shared HTTPS relay must never cache an employee response.
    out["cache-control"] = "private, no-store";
    if (out.location) {
      for (const host of ["localhost", "127.0.0.1"]) {
        const local = "http://" + host + ":" + backend;
        if (out.location.startsWith(local + "/")) out.location = origin + out.location.slice(local.length);
      }
    }
    if (out["set-cookie"]) out["set-cookie"] = out["set-cookie"].map(cookie =>
      /;\s*secure(?:;|$)/i.test(cookie) ? cookie : cookie + "; Secure");
    res.writeHead(reply.statusCode || 502, out);
    reply.on("error", () => res.destroy());
    reply.pipe(res);
  });
  upstream.on("error", () => reject(502, "Start Joyous on the PC at 127.0.0.1 port 3000."));
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}
