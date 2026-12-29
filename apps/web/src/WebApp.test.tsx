// @vitest-environment happy-dom

import { FakeClock, InMemoryFileSystemAdapter, InMemoryMetaStore } from "@razorbill/core";
import { createVaultStore } from "@razorbill/ui";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { vi } from "vite-plus/test";

import { WebApp } from "./WebApp.tsx";

afterEach(() => {
  cleanup();
});

describe("WebApp", () => {
  it("renders the Razorbill workspace immediately without blocking on onboarding", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({
      clock,
      initialFiles: { "Welcome.md": "# Welcome\n\nWeb workspace note." },
    });
    const meta = new InMemoryMetaStore();
    const store = createVaultStore({ fs, meta, clock });
    await store.getState().loadVault();

    render(<WebApp store={store} />);

    await waitFor(() => {
      expect(screen.getAllByText("Welcome").length).toBeGreaterThan(0);
    });
  });

  it("supports opening Sign in to sync from the sync popover and authenticating an account", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();
    const store = createVaultStore({ fs, meta, clock });
    await store.getState().loadVault();

    const fetchFn = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/auth/login")) {
        return new Response(
          JSON.stringify({
            userId: "u-1",
            email: "dev@example.com",
            deviceId: "web-browser",
            token: "rzb_web_token",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true, runtime: "bun", journalMode: "wal" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    render(<WebApp store={store} fetchFn={fetchFn} />);

    fireEvent.click(screen.getByRole("button", { name: /Sync status:/i }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in to sync" }));

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "dev@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(store.getState().deviceState?.deviceId).toBe("web-browser");
    });
  });
});
