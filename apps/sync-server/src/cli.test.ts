import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli } from "./cli.ts";
import type { DeviceRecord } from "./db.ts";

const isDeviceRecord = (value: unknown): value is DeviceRecord => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "id" in value &&
    typeof value.id === "string" &&
    "label" in value &&
    typeof value.label === "string" &&
    "tokenPrefix" in value &&
    typeof value.tokenPrefix === "string" &&
    "lastCursor" in value &&
    typeof value.lastCursor === "number" &&
    "createdAt" in value &&
    typeof value.createdAt === "number" &&
    "lastSeenAt" in value &&
    (value.lastSeenAt === null || typeof value.lastSeenAt === "number") &&
    "revokedAt" in value &&
    (value.revokedAt === null || typeof value.revokedAt === "number")
  );
};

const parseDeviceList = (raw: string): DeviceRecord[] => {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every(isDeviceRecord)) {
    throw new Error(`Expected DeviceRecord[], received: ${raw}`);
  }
  return parsed;
};

const tempDirs: string[] = [];

const makeTempDbPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "razorbill-cli-test-"));
  tempDirs.push(dir);
  return join(dir, "sync.sqlite");
};

const runCaptured = async (
  args: readonly string[],
  env: Record<string, string | undefined>,
): Promise<{ code: number; stdout: string[]; stderr: string[] }> => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(args, {
    env,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
  return { code, stdout, stderr };
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("sync-server CLI subcommands", () => {
  it("supports token:create, token:list, and token:revoke without leaking raw tokens", async () => {
    const dbPath = makeTempDbPath();
    const env = { RAZORBILL_DB: dbPath };

    const missingLabel = await runCaptured(["token:create"], env);
    expect(missingLabel.code).toBe(1);

    const created = await runCaptured(["token:create", "My", "Laptop"], env);
    expect(created.code).toBe(0);
    const idLine = created.stdout.find((line) => line.startsWith("id: "));
    const tokenLine = created.stdout.find((line) => line.startsWith("token: "));
    expect(idLine).toBeDefined();
    expect(tokenLine).toBeDefined();

    const deviceId = idLine?.slice("id: ".length) ?? "";
    const rawToken = tokenLine?.slice("token: ".length) ?? "";
    expect(rawToken).toMatch(/^rzb_[A-Za-z0-9_-]{32}$/);

    const listed = await runCaptured(["token:list"], env);
    expect(listed.code).toBe(0);
    const listOutput = listed.stdout.join("\n");
    expect(listOutput).not.toContain(rawToken);
    const devices = parseDeviceList(listOutput);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.id).toBe(deviceId);
    expect(devices[0]?.label).toBe("My Laptop");
    expect(devices[0]?.tokenPrefix).toBe(rawToken.slice(0, 12));
    expect(devices[0]?.revokedAt).toBeNull();

    const revokeMissing = await runCaptured(["token:revoke", "does-not-exist"], env);
    expect(revokeMissing.code).toBe(1);

    const revokeBadArgs = await runCaptured(["token:revoke"], env);
    expect(revokeBadArgs.code).toBe(1);

    const revoked = await runCaptured(["token:revoke", deviceId], env);
    expect(revoked.code).toBe(0);

    const listedAfterRevoke = await runCaptured(["token:list"], env);
    const devicesAfter = parseDeviceList(listedAfterRevoke.stdout.join("\n"));
    expect(devicesAfter[0]?.revokedAt).not.toBeNull();
  });

  it("rejects unknown subcommands and invalid RAZORBILL_PORT", async () => {
    const dbPath = makeTempDbPath();

    const unknown = await runCaptured(["nope"], { RAZORBILL_DB: dbPath });
    expect(unknown.code).toBe(1);
    expect(unknown.stderr.join("\n")).toContain("Unknown command: nope");

    const badPort = await runCaptured(["serve"], {
      RAZORBILL_DB: dbPath,
      RAZORBILL_PORT: "99999",
    });
    expect(badPort.code).toBe(1);
    expect(badPort.stderr.join("\n")).toContain("Invalid RAZORBILL_PORT");
  });
});
