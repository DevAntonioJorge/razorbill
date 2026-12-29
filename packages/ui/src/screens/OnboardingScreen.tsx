import type { SyncError } from "@razorbill/core";
import type { HealthResponse, Result } from "@razorbill/protocol";
import { CheckCircle2, Eye, EyeOff, KeyRound, Server, ShieldAlert, WifiOff } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../components/Button.tsx";
import { InputField } from "../components/InputField.tsx";
import { cn } from "../lib/cn.ts";

export type ConnectionAuthMode = "login" | "register" | "token";

export interface ConnectionConfig {
  readonly serverUrl: string;
  readonly authMode: ConnectionAuthMode;
  readonly email?: string | undefined;
  readonly password?: string | undefined;
  readonly token?: string | undefined;
  readonly deviceId: string;
}

export interface OnboardingScreenProps {
  readonly platform?: "desktop" | "mobile" | undefined;
  readonly folderPickerSlot?: ReactNode;
  readonly initialServerUrl?: string | undefined;
  readonly initialDeviceId?: string | undefined;
  readonly initialAuthMode?: ConnectionAuthMode | undefined;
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

const DEFAULT_SERVER_URL = "http://127.0.0.1:8787";

const describeSyncError = (error: SyncError, authMode: ConnectionAuthMode): string => {
  switch (error._tag) {
    case "UnauthorizedError":
      return authMode === "token"
        ? "Device Token was rejected by the sync server. Verify the token and try again."
        : "Invalid email or password. Check your credentials and try again.";
    case "NetworkError":
      if (error.status === 409) {
        return "An account with this email already exists. Try signing in instead.";
      }
      return error.status !== undefined
        ? `Sync request failed with HTTP ${String(error.status)}: ${error.message}`
        : `Could not reach sync server: ${error.message}`;
    default:
      return error.message;
  }
};

export const OnboardingScreen = ({
  platform = "desktop",
  folderPickerSlot,
  initialServerUrl = DEFAULT_SERVER_URL,
  initialDeviceId = "",
  initialAuthMode = "login",
  onConfigureConnection,
  onConnected,
  onContinueOffline,
  className,
}: OnboardingScreenProps) => {
  const [authMode, setAuthMode] = useState<ConnectionAuthMode>(initialAuthMode);
  const [serverUrl, setServerUrl] = useState(initialServerUrl || DEFAULT_SERVER_URL);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [deviceId, setDeviceId] = useState(initialDeviceId);
  const [showSecret, setShowSecret] = useState(false);
  const [urlError, setUrlError] = useState<string | undefined>(undefined);
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [tokenError, setTokenError] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<ConnectionStatus>({ kind: "idle" });

  const switchAuthMode = (nextMode: ConnectionAuthMode) => {
    setAuthMode(nextMode);
    setEmailError(undefined);
    setPasswordError(undefined);
    setTokenError(undefined);
    setStatus({ kind: "idle" });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedUrl = serverUrl.trim().replace(/\/+$/, "");
    const trimmedEmail = email.trim();
    const trimmedToken = token.trim();
    const trimmedDeviceId =
      deviceId.trim() || (platform === "mobile" ? "mobile-device" : "workstation");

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

    if (authMode === "token") {
      if (trimmedToken.length === 0) {
        setTokenError("Enter your Device Token.");
        valid = false;
      } else {
        setTokenError(undefined);
      }
    } else {
      if (trimmedEmail.length === 0 || !trimmedEmail.includes("@")) {
        setEmailError("Enter a valid email address.");
        valid = false;
      } else {
        setEmailError(undefined);
      }

      if (password.length < 8) {
        setPasswordError("Password must be at least 8 characters.");
        valid = false;
      } else {
        setPasswordError(undefined);
      }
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
    const config: ConnectionConfig =
      authMode === "token"
        ? {
            serverUrl: trimmedUrl,
            authMode,
            token: trimmedToken,
            deviceId: trimmedDeviceId,
          }
        : {
            serverUrl: trimmedUrl,
            authMode,
            email: trimmedEmail,
            password,
            deviceId: trimmedDeviceId,
          };

    const result = await onConfigureConnection(config);
    if (!result.ok) {
      setStatus({ kind: "error", message: describeSyncError(result.error, authMode) });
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
  const submitLabel = isChecking
    ? authMode === "register"
      ? "Creating account…"
      : authMode === "login"
        ? "Signing in…"
        : "Checking /health…"
    : authMode === "register"
      ? "Create account"
      : authMode === "login"
        ? "Sign in"
        : "Test & Connect";

  return (
    <div
      data-platform={platform}
      className={cn(
        "flex min-h-screen w-full items-center justify-center bg-bg px-4 py-8 font-ui text-text",
        className,
      )}
    >
      <main className="w-full max-w-[var(--container-modal)] rounded-lg border border-border bg-surface p-6 shadow-modal sm:p-8">
        <header className="mb-5 flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted uppercase">
            <Server className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {platform === "mobile" ? "Device Setup · Private Sandbox" : "Vault & Sync Account"}
            </span>
          </div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Connect razorbill</h1>
          <p className="text-[13px] leading-relaxed text-text-secondary">
            {folderPickerSlot
              ? "Choose your local Vault folder and sign in or create an account to sync across Devices."
              : "Notes are stored privately inside this Device sandbox. Sign in or create an account to sync your Vault."}
          </p>
        </header>

        {folderPickerSlot ? (
          <section
            aria-label="Local Vault folder"
            className="mb-5 rounded-md border border-border bg-surface-alt p-4"
          >
            {folderPickerSlot}
          </section>
        ) : null}

        {authMode !== "token" ? (
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="mb-5 grid grid-cols-2 gap-1 rounded-sm border border-border bg-bg p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={authMode === "login"}
              onClick={() => {
                switchAuthMode("login");
              }}
              className={cn(
                "h-8 rounded-xs text-xs font-medium transition-colors cursor-pointer",
                authMode === "login"
                  ? "bg-accent-subtle text-text shadow-inset-active"
                  : "text-muted hover:text-text",
              )}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMode === "register"}
              onClick={() => {
                switchAuthMode("register");
              }}
              className={cn(
                "h-8 rounded-xs text-xs font-medium transition-colors cursor-pointer",
                authMode === "register"
                  ? "bg-accent-subtle text-text shadow-inset-active"
                  : "text-muted hover:text-text",
              )}
            >
              Create account
            </button>
          </div>
        ) : null}

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          noValidate
          className="flex flex-col gap-4"
        >
          {authMode === "token" ? (
            <div className="flex items-end gap-2">
              <InputField
                id="onboarding-device-token"
                label="Device Token"
                mono
                type={showSecret ? "text" : "password"}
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
                size="icon"
                aria-label={showSecret ? "Hide Device Token" : "Show Device Token"}
                onClick={() => {
                  setShowSecret((prev) => !prev);
                }}
                className={cn("mb-[22px] h-9 w-9", platform === "mobile" && "min-h-11 min-w-11")}
              >
                {showSecret ? (
                  <EyeOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </Button>
            </div>
          ) : (
            <>
              <InputField
                id="onboarding-email"
                label="Email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(next) => {
                  setEmail(next);
                  if (emailError) setEmailError(undefined);
                }}
                placeholder="you@example.com"
                error={emailError}
              />

              <div className="flex items-end gap-2">
                <InputField
                  id="onboarding-password"
                  label="Password"
                  type={showSecret ? "text" : "password"}
                  autoComplete={authMode === "register" ? "new-password" : "current-password"}
                  value={password}
                  onChange={(next) => {
                    setPassword(next);
                    if (passwordError) setPasswordError(undefined);
                  }}
                  placeholder="••••••••"
                  hint={
                    authMode === "register"
                      ? "At least 8 characters. Stored hashed with Argon2id."
                      : undefined
                  }
                  error={passwordError}
                  className="flex-1"
                />
                <Button
                  tone="secondary"
                  size="icon"
                  aria-label={showSecret ? "Hide password" : "Show password"}
                  onClick={() => {
                    setShowSecret((prev) => !prev);
                  }}
                  className={cn(
                    authMode === "register" || passwordError ? "mb-[22px]" : "",
                    "h-9 w-9",
                    platform === "mobile" && "min-h-11 min-w-11",
                  )}
                >
                  {showSecret ? (
                    <EyeOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                </Button>
              </div>
            </>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <InputField
              id="onboarding-server-url"
              label="Server URL"
              mono
              value={serverUrl}
              onChange={(next) => {
                setServerUrl(next);
                if (urlError) setUrlError(undefined);
              }}
              placeholder={DEFAULT_SERVER_URL}
              error={urlError}
            />

            <InputField
              id="onboarding-device-id"
              label="Device name (optional)"
              mono
              value={deviceId}
              onChange={setDeviceId}
              placeholder={platform === "mobile" ? "pixel-8" : "workstation"}
            />
          </div>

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

          <div className="mt-1 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {onContinueOffline ? (
                <Button
                  tone="ghost"
                  size={platform === "mobile" ? "lg" : "md"}
                  onClick={onContinueOffline}
                  className={cn(platform === "mobile" && "min-h-11 w-full sm:w-auto")}
                >
                  <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Continue offline</span>
                </Button>
              ) : null}

              <Button
                tone="ghost"
                size="sm"
                onClick={() => {
                  switchAuthMode(authMode === "token" ? "login" : "token");
                }}
                className="text-muted"
              >
                <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{authMode === "token" ? "Use email & password" : "Use Device Token"}</span>
              </Button>
            </div>

            <Button
              type="submit"
              tone="primary"
              size={platform === "mobile" ? "lg" : "md"}
              disabled={isChecking}
              className={cn(platform === "mobile" && "min-h-11 w-full sm:w-auto")}
            >
              <span>{submitLabel}</span>
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
};
