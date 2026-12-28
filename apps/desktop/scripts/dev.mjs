import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

const DEV_SERVER_URL = "http://127.0.0.1:5174";
const READY_TIMEOUT_MS = 30_000;
const ELECTRON_BIN = path.resolve(
  "node_modules",
  ".bin",
  process.platform === "win32" ? "electron.cmd" : "electron",
);

const waitForServer = async (url, timeoutMs, isAborted) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isAborted()) {
      throw new Error("Renderer dev server exited before becoming ready");
    }
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch (_error) {
      // Dev server is still starting.
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
  }
  throw new Error(`Timed out waiting for renderer dev server at ${url}`);
};

const buildResult = spawnSync("bun", ["run", "build:electron"], {
  stdio: "inherit",
});
if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

let viteExited = false;
let electronProcess = null;
let shuttingDown = false;

const killTree = (child) => {
  if (!child?.pid || child.killed) {
    return;
  }
  try {
    if (process.platform !== "win32") {
      process.kill(-child.pid, "SIGTERM");
    } else {
      child.kill("SIGTERM");
    }
  } catch (_error) {
    // Child process already exited.
  }
};

const viteProcess = spawn("vp", ["dev"], {
  stdio: "inherit",
  detached: process.platform !== "win32",
});

const shutdown = (code = 0) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  killTree(electronProcess);
  killTree(viteProcess);
  process.exit(code);
};

viteProcess.on("exit", (code) => {
  viteExited = true;
  if (!shuttingDown && electronProcess) {
    shutdown(code ?? 0);
  }
});

viteProcess.on("error", (error) => {
  viteExited = true;
  console.error("Failed to start renderer dev server:", error.message);
  shutdown(1);
});

process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

try {
  await waitForServer(DEV_SERVER_URL, READY_TIMEOUT_MS, () => viteExited);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  shutdown(1);
}

electronProcess = spawn(ELECTRON_BIN, ["dist-electron/main.cjs"], {
  stdio: "inherit",
  detached: process.platform !== "win32",
  env: {
    ...process.env,
    RAZORBILL_DEV_SERVER_URL: DEV_SERVER_URL,
  },
});

electronProcess.on("error", (error) => {
  console.error("Failed to start Electron:", error.message);
  shutdown(1);
});

electronProcess.on("exit", (code) => {
  shutdown(code ?? 0);
});
