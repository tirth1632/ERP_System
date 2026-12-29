import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const rootDir = process.cwd();
const optimized = process.env.JOYOUS_LOCAL_BUILD === "1";
const faceScript = path.join(rootDir, "face", "service.py");
const faceHost = process.env.FACE_SERVICE_HOST || "127.0.0.1";
const facePort = Number(process.env.FACE_SERVICE_PORT || "8765");

function hasFaceDependencies(pyBin) {
  try {
    const probe = spawnSync(
      pyBin,
      [
        "-c",
        "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('cv2') and importlib.util.find_spec('insightface') and importlib.util.find_spec('onnxruntime') else 1)",
      ],
      { stdio: "ignore", windowsHide: true, timeout: 5000 }
    );
    return probe.status === 0;
  } catch {
    return false;
  }
}

function resolvePythonBin() {
  if (process.env.FACE_PYTHON_BIN && fs.existsSync(process.env.FACE_PYTHON_BIN)) {
    return process.env.FACE_PYTHON_BIN;
  }
  const candidates = [
    path.join(rootDir, ".venv", "Scripts", "python.exe"),
    path.join(rootDir, "face", ".venv", "Scripts", "python.exe"),
    path.join(rootDir, ".venv", "bin", "python"),
    path.join(rootDir, "face", ".venv", "bin", "python"),
    process.platform === "win32" ? "python" : "python3",
    ...(process.platform === "win32" && process.env.LOCALAPPDATA
      ? [
          path.join(process.env.LOCALAPPDATA, "Programs", "Python", "Python310", "python.exe"),
          path.join(process.env.LOCALAPPDATA, "Programs", "Python", "Python311", "python.exe"),
        ]
      : []),
  ];
  for (const cand of candidates) {
    if ((cand === "python" || cand === "python3" || fs.existsSync(cand)) && hasFaceDependencies(cand)) {
      return cand;
    }
  }
  return process.platform === "win32" ? "python" : "python3";
}

function checkFaceHealth() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: faceHost, port: facePort, path: "/health", timeout: 1200 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

let shuttingDown = false;
let faceChild = null;
let nextChild = null;
let websiteChild = null;

function startWebsite() {
  const cwd = path.join(rootDir, "Joyus_Website", "frontend");
  const vite = path.join(cwd, "node_modules", "vite", "bin", "vite.js");
  if (!fs.existsSync(vite)) {
    console.warn("[website] Install frontend dependencies in Joyus_Website/frontend to enable the local site.");
    return;
  }
  websiteChild = spawn(process.execPath, [vite, ...(optimized ? ["preview","--outDir","dist-local"] : []), "--host", "127.0.0.1", "--port", "5173", "--strictPort"], {
    cwd, stdio: "inherit", windowsHide: true,
    env: { ...process.env, VITE_LOCAL_CATALOG: "1", VITE_API_BASE_URL: "", VITE_API_PROXY_TARGET: "http://127.0.0.1:3000" },
  });
  websiteChild.on("error", err => console.warn("[website]", err.message));
}

async function startFaceServiceSupervisor() {
  if (!fs.existsSync(faceScript)) return;
  const alreadyUp = await checkFaceHealth();
  if (alreadyUp) {
    console.log(`[face] Already running on http://${faceHost}:${facePort}`);
    return;
  }

  const pyBin = resolvePythonBin();
  const launch = () => {
    if (shuttingDown) return;
    console.log(`[face] Starting face/service.py via ${pyBin} on port ${facePort}...`);
    faceChild = spawn(pyBin, [faceScript], {
      cwd: path.dirname(faceScript),
      env: {
        ...process.env,
        FACE_SERVICE_HOST: faceHost,
        FACE_SERVICE_PORT: String(facePort),
        FACE_AUTO_RELOAD: "true",
        NO_ALBUMENTATIONS_UPDATE: "1",
        PYTHONUNBUFFERED: "1",
      },
      stdio: "inherit",
    });

    faceChild.on("exit", (code, signal) => {
      faceChild = null;
      if (shuttingDown) return;
      console.warn(
        `[face] Exited unexpectedly (code=${code}, signal=${signal}). Restarting in 2s...`
      );
      setTimeout(() => {
        if (!shuttingDown) launch();
      }, 2000);
    });
  };

  launch();
}

function startPortal() {
  const nextBin = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");
  nextChild = spawn(process.execPath, [nextBin, optimized ? "start" : "dev", ...process.argv.slice(2)], {
    cwd: rootDir,
    env: process.env,
    stdio: "inherit",
  });

  nextChild.on("exit", (code) => {
    shutdown(code ?? 0);
  });
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (websiteChild && websiteChild.exitCode === null) websiteChild.kill();
  if (faceChild) {
    try {
      faceChild.kill();
    } catch {}
  }
  if (nextChild) {
    try {
      nextChild.kill();
    } catch {}
  }
  process.exit(exitCode);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

await startFaceServiceSupervisor();
startPortal();
if (process.env.JOYOUS_LOCAL_WEBSITE === "1") startWebsite();
