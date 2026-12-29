import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Keep local builds separate from both development and hosted deployment output.
const root = process.cwd();
const website = join(root, "Joyus_Website", "frontend");
const portal = {
  cwd: root, output: ".joyous-build/BUILD_ID",
  inputs: ["src","public","mobile/wifi-sync.mjs","mobile/internet-sync.mjs","mobile/forward.mjs","prisma/schema.prisma","package.json","package-lock.json",
    "next.config.ts","postcss.config.mjs","tsconfig.json","tsconfig.local-build.json","node_modules/next/package.json"],
  command: ["node_modules/next/dist/bin/next","build"],
  env: { JOYOUS_LOCAL_BUILD: "1", JOYOUS_LOCAL_WEBSITE: "1" },
};
const site = {
  cwd: website, output: "dist-local/index.html",
  inputs: ["src","public","index.html","package.json","package-lock.json","vite.config.ts","postcss.config.js",
    "tailwind.config.js","node_modules/vite/package.json"],
  command: ["node_modules/vite/bin/vite.js","build","--outDir","dist-local"],
  env: { VITE_LOCAL_CATALOG: "1", VITE_API_BASE_URL: "", VITE_API_PROXY_TARGET: "http://127.0.0.1:3000" },
};
function fingerprint({cwd, inputs}) {
  const hash = createHash("sha256").update(process.version);
  function visit(file) {
    const path = join(cwd,file);
    if (!existsSync(path)) return;
    const stat = statSync(path);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(file,name));
    } else {
      hash.update(JSON.stringify([file,stat.size,stat.mtimeMs]));
    }
  }
  for (const input of [...inputs, ".env",".env.local",".env.production",".env.production.local"]) visit(input);
  return hash.digest("hex");
}
function prepare(label, target) {
  const output = join(target.cwd,target.output);
  const stamp = output + ".inputs";
  const key = fingerprint(target);
  if (existsSync(output) && existsSync(stamp) && readFileSync(stamp,"utf8") === key) {
    console.log("Reusing optimized " + label);
    return;
  }
  console.log("Preparing optimized " + label + ". This can take a few minutes after changes.");
  const child = spawnSync(process.execPath,target.command,{
    cwd:target.cwd, env:{...process.env, ...target.env}, stdio:"inherit", windowsHide:true,
  });
  if (child.status !== 0 || !existsSync(output)) throw child.error ?? new Error(label + " build failed");
  writeFileSync(stamp,key);
}

if (!process.argv.includes("--site-only")) prepare("portal",portal);
if (existsSync(join(website,site.command[0]))) prepare("website",site);
