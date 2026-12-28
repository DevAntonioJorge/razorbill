// @vitest-environment happy-dom

import { FakeClock, InMemoryFileSystemAdapter, InMemoryMetaStore } from "@razorbill/core";
import { createVaultStore } from "@razorbill/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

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
});
