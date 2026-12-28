import { createSyncDatabase } from "./db.ts";
import { createSyncServer } from "./server.ts";

const DEFAULT_DB_PATH = "./razorbill-sync.db";
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8787;

export type CliOptions = {
  readonly env?: Record<string, string | undefined>;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
};

const USAGE = `Usage:
  razorbill-sync serve
  razorbill-sync token:create <label>
  razorbill-sync token:list
  razorbill-sync token:revoke <deviceId>

Environment variables (for serve and token commands):
  RAZORBILL_DB    SQLite database path (default: ${DEFAULT_DB_PATH})
  RAZORBILL_HOST  HTTP bind host (default: ${DEFAULT_HOST})
  RAZORBILL_PORT  HTTP bind port (default: ${DEFAULT_PORT})`;

const parsePort = (rawPort: string | undefined): number | null => {
  if (rawPort === undefined) {
    return DEFAULT_PORT;
  }
  if (!/^\d+$/.test(rawPort)) {
    return null;
  }
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    return null;
  }
  return port;
};

const getDbPath = (env: Record<string, string | undefined>): string =>
  env.RAZORBILL_DB ?? DEFAULT_DB_PATH;

const runServe = async (
  env: Record<string, string | undefined>,
  stdout: (line: string) => void,
  stderr: (line: string) => void,
): Promise<number> => {
  const port = parsePort(env.RAZORBILL_PORT);
  if (port === null) {
    stderr(`Invalid RAZORBILL_PORT: ${env.RAZORBILL_PORT ?? ""}`);
    return 1;
  }

  const hostname = env.RAZORBILL_HOST ?? DEFAULT_HOST;
  const dbPath = getDbPath(env);
  const db = createSyncDatabase(dbPath);
  const instance = createSyncServer({ db, hostname, port });

  stdout(
    `razorbill-sync listening on ${instance.url} (db=${dbPath}, journal=${db.getJournalMode()})`,
  );

  await new Promise<void>((resolve) => {
    let shuttingDown = false;

    const shutdown = () => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      process.removeListener("SIGINT", shutdown);
      process.removeListener("SIGTERM", shutdown);
      void instance.stop(true).finally(resolve);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });

  return 0;
};

const runTokenCreate = (
  args: readonly string[],
  env: Record<string, string | undefined>,
  stdout: (line: string) => void,
  stderr: (line: string) => void,
): number => {
  const label = args.join(" ").trim();
  if (label.length === 0) {
    stderr("Usage: razorbill-sync token:create <label>");
    return 1;
  }

  const db = createSyncDatabase(getDbPath(env));
  try {
    const created = db.createDevice(label);
    stdout("Device token created (shown once):");
    stdout(`id: ${created.device.id}`);
    stdout(`label: ${created.device.label}`);
    stdout(`tokenPrefix: ${created.device.tokenPrefix}`);
    stdout(`token: ${created.token}`);
    return 0;
  } finally {
    db.checkpointAndClose();
  }
};

const runTokenList = (
  env: Record<string, string | undefined>,
  stdout: (line: string) => void,
): number => {
  const db = createSyncDatabase(getDbPath(env));
  try {
    const devices = db.listDevices();
    stdout(JSON.stringify(devices, null, 2));
    return 0;
  } finally {
    db.checkpointAndClose();
  }
};

const runTokenRevoke = (
  args: readonly string[],
  env: Record<string, string | undefined>,
  stdout: (line: string) => void,
  stderr: (line: string) => void,
): number => {
  const deviceId = args[0]?.trim() ?? "";
  if (deviceId.length === 0 || args.length > 1) {
    stderr("Usage: razorbill-sync token:revoke <deviceId>");
    return 1;
  }

  const db = createSyncDatabase(getDbPath(env));
  try {
    const revoked = db.revokeDevice(deviceId);
    if (revoked === null) {
      stderr(`Device not found: ${deviceId}`);
      return 1;
    }
    stdout(`Revoked device ${revoked.id} (${revoked.label})`);
    return 0;
  } finally {
    db.checkpointAndClose();
  }
};

export const runCli = async (
  args: readonly string[],
  options: CliOptions = {},
): Promise<number> => {
  const env = options.env ?? Bun.env;
  const stdout = options.stdout ?? ((line: string) => console.log(line));
  const stderr = options.stderr ?? ((line: string) => console.error(line));

  const command = args[0] ?? "serve";
  const rest = args.slice(1);

  switch (command) {
    case "serve":
      return runServe(env, stdout, stderr);
    case "token:create":
      return runTokenCreate(rest, env, stdout, stderr);
    case "token:list":
      return runTokenList(env, stdout);
    case "token:revoke":
      return runTokenRevoke(rest, env, stdout, stderr);
    default:
      stderr(`Unknown command: ${command}`);
      stderr(USAGE);
      return 1;
  }
};
