import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import process from "node:process";

const require = createRequire(import.meta.url);
const electronBin = require("electron");
if (typeof electronBin !== "string" || electronBin.length === 0) {
  console.error("Could not resolve Electron executable path");
  process.exit(1);
}

const child = spawn(electronBin, ["."], {
  stdio: "inherit",
});

child.on("error", (error) => {
  console.error("Failed to start Electron:", error.message);
  process.exit(1);
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
