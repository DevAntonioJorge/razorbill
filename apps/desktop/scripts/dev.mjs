import { spawn, spawnSync } from "node:child_process";
import process from "node:process";

const DEV_SERVER_URL = "http://127.0.0.1:5174";
const READY_TIMEOUT_MS = 30_000;

const waitForServer = async (url, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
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

const viteProcess = spawn("vp", ["dev"], {
  stdio: "inherit",
  detached: process.platform !== "win32",
});

const shutdown = (code = 0) => {
  if (viteProcess.pid && !viteProcess.killed) {
    try {
      if (process.platform !== "win32") {
        process.kill(-viteProcess.pid, "SIGTERM");
      } else {
        viteProcess.kill("SIGTERM");
      }
    } catch (_error) {
      // Child process already exited.
    }
  }
  process.exit(code);
};

process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

try {
  await waitForServer(DEV_SERVER_URL, READY_TIMEOUT_MS);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  shutdown(1);
}

const electronProcess = spawn("bunx", ["electron", "dist-electron/main.cjs"], {
  stdio: "inherit",
  env: {
    ...process.env,
    RAZORBILL_DEV_SERVER_URL: DEV_SERVER_URL,
  },
});

electronProcess.on("exit", (code) => {
  shutdown(code ?? 0);
});
