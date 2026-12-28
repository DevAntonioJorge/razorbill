import type { SyncError } from "@razorbill/core";
import type { HealthResponse, Result } from "@razorbill/protocol";
import { CheckCircle2, Eye, EyeOff, Server, ShieldAlert, WifiOff } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../components/Button.tsx";
import { InputField } from "../components/InputField.tsx";
import { cn } from "../lib/cn.ts";

export interface ConnectionConfig {
  readonly serverUrl: string;
  readonly token: string;
  readonly deviceId: string;
}

export interface OnboardingScreenProps {
  readonly platform?: "desktop" | "mobile" | undefined;
  readonly folderPickerSlot?: ReactNode;
  readonly initialServerUrl?: string | undefined;
  readonly initialDeviceId?: string | undefined;
  readonly onConfigureConnection?:
    | ((config: ConnectionConfig) => Promise<Result<HealthResponse, SyncError>>)
    | undefined;
  readonly onConnected?: ((config: ConnectionConfig, health: HealthResponse) => void) | undefined;
  readonly onContinueOffline?: (() => void) | undefined;
  readonly className?: string | undefined;
}

type ConnectionStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "success"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

const describeSyncError = (error: SyncError): string => {
  switch (error._tag) {
    case "UnauthorizedError":
      return "Device Token was rejected by the sync server. Verify the token and try again.";
    case "NetworkError":
      return error.status !== undefined
        ? `Health check failed with HTTP ${String(error.status)}: ${error.message}`
        : `Could not reach sync server: ${error.message}`;
    default:
      return error.message;
  }
};

export const OnboardingScreen = ({
  platform = "desktop",
  folderPickerSlot,
  initialServerUrl = "",
  initialDeviceId = "",
  onConfigureConnection,
  onConnected,
  onContinueOffline,
  className,
}: OnboardingScreenProps) => {
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [token, setToken] = useState("");
  const [deviceId, setDeviceId] = useState(initialDeviceId);
  const [showToken, setShowToken] = useState(false);
  const [urlError, setUrlError] = useState<string | undefined>(undefined);
  const [tokenError, setTokenError] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<ConnectionStatus>({ kind: "idle" });

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedUrl = serverUrl.trim().replace(/\/+$/, "");
    const trimmedToken = token.trim();
    const trimmedDeviceId = deviceId.trim() || "device-local";

    let valid = true;
    if (trimmedUrl.length === 0) {
      setUrlError("Enter your sync server URL.");
      valid = false;
    } else if (!/^https?:\/\//i.test(trimmedUrl)) {
      setUrlError("Server URL must start with http:// or https://");
      valid = false;
    } else {
      setUrlError(undefined);
    }

    if (trimmedToken.length === 0) {
      setTokenError("Enter your Device Token.");
      valid = false;
    } else {
      setTokenError(undefined);
    }

    if (!valid) {
      setStatus({ kind: "idle" });
      return;
    }

    if (!onConfigureConnection) {
      setStatus({
        kind: "error",
        message: "Sync connection handler is not configured in this shell.",
      });
      return;
    }

    setStatus({ kind: "checking" });
    const config: ConnectionConfig = {
      serverUrl: trimmedUrl,
      token: trimmedToken,
      deviceId: trimmedDeviceId,
    };

    const result = await onConfigureConnection(config);
    if (!result.ok) {
      setStatus({ kind: "error", message: describeSyncError(result.error) });
      return;
    }

    const health = result.value;
    setStatus({
      kind: "success",
      message: `Connected to ${trimmedUrl} (${health.runtime} · ${health.journalMode})`,
    });
    onConnected?.(config, health);
  };

  const isChecking = status.kind === "checking";

  return (
    <div
      data-platform={platform}
      className={cn(
        "flex min-h-screen w-full items-center justify-center bg-bg px-4 py-8 font-ui text-text",
        className,
      )}
    >
      <main className="w-full max-w-[var(--container-modal)] rounded-lg border border-border bg-surface p-6 shadow-modal sm:p-8">
        <header className="mb-6 flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted uppercase">
            <Server className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {platform === "mobile" ? "Device Setup · Private Sandbox" : "Vault & Device Setup"}
            </span>
          </div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Connect razorbill</h1>
          <p className="text-[13px] leading-relaxed text-text-secondary">
            {folderPickerSlot
              ? "Choose your local Vault folder and authorize this Device with your self-hosted sync server."
              : "Notes are stored privately inside this Device sandbox. Connect your self-hosted sync server to sync your Vault."}
          </p>
        </header>

        {folderPickerSlot ? (
          <section
            aria-label="Local Vault folder"
            className="mb-6 rounded-md border border-border bg-surface-alt p-4"
          >
            {folderPickerSlot}
          </section>
        ) : null}

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          noValidate
          className="flex flex-col gap-4"
        >
          <InputField
            id="onboarding-server-url"
            label="Server URL"
            mono
            value={serverUrl}
            onChange={(next) => {
              setServerUrl(next);
              if (urlError) setUrlError(undefined);
            }}
            placeholder="https://sync.example.com"
            hint="Base URL used for /health check and Vault synchronization."
            error={urlError}
          />

          <div className="flex items-end gap-2">
            <InputField
              id="onboarding-device-token"
              label="Device Token"
              mono
              type={showToken ? "text" : "password"}
              value={token}
              onChange={(next) => {
                setToken(next);
                if (tokenError) setTokenError(undefined);
              }}
              placeholder="rzb_…"
              hint="Unique, revocable credential bound to this Device."
              error={tokenError}
              className="flex-1"
            />
            <Button
              tone="secondary"
              size="md"
              aria-label={showToken ? "Hide Device Token" : "Show Device Token"}
              onClick={() => {
                setShowToken((prev) => !prev);
              }}
              className={cn("mb-[22px] h-9 w-9 p-0", platform === "mobile" && "min-h-11 min-w-11")}
            >
              {showToken ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>

          <InputField
            id="onboarding-device-id"
            label="Device ID (optional)"
            mono
            value={deviceId}
            onChange={setDeviceId}
            placeholder={platform === "mobile" ? "pixel-8" : "workstation"}
            hint="Human-readable label used in Conflict Copy filenames."
          />

          {status.kind === "success" ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-md border border-success/30 bg-success-subtle px-3 py-2.5 text-xs text-success"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{status.message}</span>
            </div>
          ) : null}

          {status.kind === "error" ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger-subtle px-3 py-2.5 text-xs text-danger"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{status.message}</span>
            </div>
          ) : null}

          <div className="mt-2 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            {onContinueOffline ? (
              <Button
                tone="ghost"
                size={platform === "mobile" ? "lg" : "md"}
                onClick={onContinueOffline}
                className={cn(platform === "mobile" && "min-h-11 w-full sm:w-auto")}
              >
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Continue offline</span>
              </Button>
            ) : (
              <span />
            )}

            <Button
              type="submit"
              tone="primary"
              size={platform === "mobile" ? "lg" : "md"}
              disabled={isChecking}
              className={cn(platform === "mobile" && "min-h-11 w-full sm:w-auto")}
            >
              <span>{isChecking ? "Checking /health…" : "Test & Connect"}</span>
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
};
