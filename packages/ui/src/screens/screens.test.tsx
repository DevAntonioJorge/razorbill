// @vitest-environment happy-dom

import type { SyncError } from "@razorbill/core";
import { err, ok, type HealthResponse, type NoteId } from "@razorbill/protocol";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { VaultNoteRecord } from "../store/vault-store.ts";
import {
  ConflictReviewScreen,
  NoteDialogs,
  OnboardingScreen,
  QuickSearchModal,
  SyncStatusToast,
  buildAlignedThreeWayDiff,
  buildVaultTree,
  extractNoteExcerpt,
  formatShortHash,
  formatWikilinkFromPath,
  normalizeNoteFilename,
} from "../index.ts";

afterEach(() => {
  cleanup();
});

const makeNoteRecord = (
  noteId: NoteId,
  path: string,
  content: string,
  opts?: {
    readonly isConflictCopy?: boolean;
    readonly baseSnapshot?: string | null;
    readonly conflictBaseSnapshot?: string | null;
    readonly rev?: number;
  },
): VaultNoteRecord => ({
  noteId,
  path,
  content,
  isConflictCopy: opts?.isConflictCopy ?? false,
  meta: {
    noteId,
    path,
    lastSyncedRev: opts?.rev ?? 1,
    lastSyncedHash: "abcdef1234567890",
    lastLocalHash: "1234567890abcdef",
    deleted: false,
    baseSnapshot: opts?.baseSnapshot ?? null,
    ...(opts?.conflictBaseSnapshot !== undefined
      ? { conflictBaseSnapshot: opts.conflictBaseSnapshot }
      : {}),
  },
});

describe("line-diff & tree helpers", () => {
  it("computes aligned three-way diff rows across insertions, deletions, and modifications", () => {
    expect(buildAlignedThreeWayDiff("", "", "")).toEqual([]);

    const rows = buildAlignedThreeWayDiff(
      "line 1\nline 2\nline 3",
      "line 1\nremote inserted\nline 2\nline 3 modified",
      "line 1\nlocal inserted\nline 2",
    );

    expect(
      rows.some((row) => row.remote === "remote inserted" && row.remoteStatus === "added"),
    ).toBe(true);
    expect(rows.some((row) => row.local === "local inserted" && row.localStatus === "added")).toBe(
      true,
    );
    expect(
      rows.some((row) => row.remote === "line 3 modified" && row.remoteStatus === "modified"),
    ).toBe(true);
    expect(rows.some((row) => row.local === null && row.localStatus === "removed")).toBe(true);
  });

  it("keeps unchanged lines aligned across multi-line insertions and deletions via LCS", () => {
    const base = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"].join("\n");
    const remote = [
      "alpha",
      "ins-1",
      "ins-2",
      "ins-3",
      "beta",
      "gamma",
      "delta",
      "epsilon",
      "zeta",
    ].join("\n");
    const local = ["alpha", "beta", "zeta"].join("\n");

    const rows = buildAlignedThreeWayDiff(base, remote, local);

    const alphaRow = rows.find((row) => row.base === "alpha");
    expect(alphaRow?.remote).toBe("alpha");
    expect(alphaRow?.remoteStatus).toBe("same");
    expect(alphaRow?.local).toBe("alpha");
    expect(alphaRow?.localStatus).toBe("same");

    const betaRow = rows.find((row) => row.base === "beta");
    expect(betaRow?.remote).toBe("beta");
    expect(betaRow?.remoteStatus).toBe("same");
    expect(betaRow?.local).toBe("beta");
    expect(betaRow?.localStatus).toBe("same");

    const zetaRow = rows.find((row) => row.base === "zeta");
    expect(zetaRow?.remote).toBe("zeta");
    expect(zetaRow?.remoteStatus).toBe("same");
    expect(zetaRow?.local).toBe("zeta");
    expect(zetaRow?.localStatus).toBe("same");

    expect(rows.filter((row) => row.remoteStatus === "added").map((row) => row.remote)).toEqual([
      "ins-1",
      "ins-2",
      "ins-3",
    ]);

    expect(rows.filter((row) => row.localStatus === "removed").map((row) => row.base)).toEqual([
      "gamma",
      "delta",
      "epsilon",
    ]);
  });

  it("builds sorted vault trees, excerpts, hashes, filenames, and wikilinks", () => {
    const notes: Record<NoteId, VaultNoteRecord> = {
      n1: makeNoteRecord("n1", "projects/Zeta.md", "# Zeta\n\nBody"),
      n2: makeNoteRecord("n2", "projects/Alpha.md", "---\ntags: [a]\n---\n# Alpha\n\nHello world"),
      n3: makeNoteRecord("n3", "Root.md", "Root body"),
    };
    const tree = buildVaultTree(notes, ["archive/2026", "projects"]);
    expect(tree.map((node) => node.name)).toEqual(["archive", "projects", "Root"]);

    expect(extractNoteExcerpt("---\ntags: [x]\n---\n# Heading\n\nShort text")).toBe(
      "Heading Short text",
    );
    expect(extractNoteExcerpt("a".repeat(150), 20)).toHaveLength(20);
    expect(formatShortHash(null)).toBe("—");
    expect(formatShortHash("short")).toBe("short");
    expect(formatShortHash("abcdef1234567890")).toBe("abcdef1234");
    expect(normalizeNoteFilename("My Note", "projects")).toBe("projects/My Note.md");
    expect(normalizeNoteFilename("already/Path.md", "projects")).toBe("already/Path.md");
    expect(normalizeNoteFilename("Root", "")).toBe("Root.md");
    expect(formatWikilinkFromPath("projects/Alpha.md")).toBe("[[Alpha]]");
  });
});

describe("OnboardingScreen", () => {
  it("renders folderPickerSlot on desktop and omits it on mobile sandbox", () => {
    const { rerender } = render(
      <OnboardingScreen
        platform="desktop"
        folderPickerSlot={<button type="button">Choose Vault Folder</button>}
      />,
    );
    expect(screen.getByRole("button", { name: "Choose Vault Folder" })).toBeDefined();

    rerender(<OnboardingScreen platform="mobile" />);
    expect(screen.queryByRole("button", { name: "Choose Vault Folder" })).toBeNull();
    expect(screen.getByText(/private sandbox/i)).toBeDefined();
  });

  it("validates inputs, toggles Device Token visibility, and runs /health checks", async () => {
    const health: HealthResponse = {
      ok: true,
      runtime: "bun",
      journalMode: "wal",
    };
    const onConfigureConnection = vi
      .fn<
        (config: {
          serverUrl: string;
          authMode: "login" | "register" | "token";
          email?: string | undefined;
          password?: string | undefined;
          token?: string | undefined;
          deviceId: string;
        }) => Promise<ReturnType<typeof ok<HealthResponse>> | ReturnType<typeof err<SyncError>>>
      >()
      .mockResolvedValueOnce(err({ _tag: "UnauthorizedError", message: "Bad token" }))
      .mockResolvedValueOnce(err({ _tag: "NetworkError", status: 503, message: "Unavailable" }))
      .mockResolvedValueOnce(err({ _tag: "NetworkError", message: "Offline" }))
      .mockResolvedValueOnce(err({ _tag: "AbortedError", message: "Cancelled" }))
      .mockResolvedValueOnce(ok(health));

    const onConnected = vi.fn();
    const onContinueOffline = vi.fn();

    render(
      <OnboardingScreen
        initialAuthMode="token"
        initialServerUrl=""
        onConfigureConnection={onConfigureConnection}
        onConnected={onConnected}
        onContinueOffline={onContinueOffline}
      />,
    );

    // Clear default URL to test empty URL validation
    fireEvent.change(screen.getByLabelText("Server URL"), { target: { value: "" } });

    // Empty submit validates URL and token
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));
    expect(screen.getByText("Enter your sync server URL.")).toBeDefined();
    expect(screen.getByText("Enter your Device Token.")).toBeDefined();

    // Non-http URL validation
    fireEvent.change(screen.getByLabelText("Server URL"), { target: { value: "ftp://bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));
    expect(screen.getByText("Server URL must start with http:// or https://")).toBeDefined();

    // Token visibility toggle
    const tokenInput = screen.getByLabelText<HTMLInputElement>("Device Token");
    expect(tokenInput.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show Device Token" }));
    expect(tokenInput.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide Device Token" }));
    expect(tokenInput.type).toBe("password");

    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "https://sync.example.com/" },
    });
    fireEvent.change(tokenInput, { target: { value: "test-token-value" } });
    fireEvent.change(screen.getByLabelText("Device name (optional)"), {
      target: { value: "laptop" },
    });

    // Unauthorized error
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Device Token was rejected");
    });

    // NetworkError with status
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("HTTP 503");
    });

    // NetworkError without status
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Could not reach sync server");
    });

    // Other SyncError fallback
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Cancelled");
    });

    // Success
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Connected to https://sync.example.com",
      );
    });
    expect(onConnected).toHaveBeenCalledWith(
      {
        serverUrl: "https://sync.example.com",
        authMode: "token",
        token: "test-token-value",
        deviceId: "laptop",
      },
      health,
    );

    fireEvent.click(screen.getByRole("button", { name: "Continue offline" }));
    expect(onContinueOffline).toHaveBeenCalledTimes(1);
  });

  it("supports email/password Sign in and Create account modes", async () => {
    const health: HealthResponse = {
      ok: true,
      runtime: "bun",
      journalMode: "wal",
    };
    const onConfigureConnection = vi
      .fn()
      .mockResolvedValueOnce(err({ _tag: "UnauthorizedError", message: "Bad creds" }))
      .mockResolvedValueOnce(err({ _tag: "NetworkError", status: 409, message: "Exists" }))
      .mockResolvedValueOnce(ok(health));
    const onConnected = vi.fn();

    render(
      <OnboardingScreen onConfigureConnection={onConfigureConnection} onConnected={onConnected} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Enter a valid email address.")).toBeDefined();
    expect(screen.getByText("Password must be at least 8 characters.")).toBeDefined();

    const passwordInput = screen.getByLabelText<HTMLInputElement>("Password");
    expect(passwordInput.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(passwordInput.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(passwordInput.type).toBe("password");

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "dev@example.com" } });
    fireEvent.change(passwordInput, { target: { value: "supersecret123" } });

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Invalid email or password");
    });

    fireEvent.click(screen.getByRole("tab", { name: "Create account" }));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("already exists");
    });

    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => {
      expect(onConnected).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Use Device Token" }));
    expect(screen.getByLabelText("Device Token")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Use email & password" }));
    expect(screen.getByLabelText("Email")).toBeDefined();
  });

  it("shows a helpful error when no connection handler is wired", async () => {
    render(<OnboardingScreen initialServerUrl="https://sync.example.com" />);
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "dev@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("not configured");
    });
  });
});

describe("NoteDialogs", () => {
  it("handles create-note, create-folder, move-note, rename-note with Wikilink count, and delete-note with Tombstone warning", async () => {
    const onClose = vi.fn();
    const onCreateNote = vi
      .fn()
      .mockResolvedValueOnce("Already exists")
      .mockResolvedValueOnce(null);
    const onCreateFolder = vi.fn();
    const onMoveNote = vi.fn().mockResolvedValueOnce("Move failed").mockResolvedValueOnce(null);
    const onRenameNote = vi.fn().mockResolvedValueOnce("Rename failed").mockResolvedValueOnce(null);
    const onDeleteNote = vi.fn().mockResolvedValueOnce("Delete failed").mockResolvedValueOnce(null);

    const commonProps = {
      folders: ["projects", "archive"],
      onClose,
      onCreateNote,
      onCreateFolder,
      onMoveNote,
      onRenameNote,
      onDeleteNote,
    };

    const { rerender } = render(<NoteDialogs {...commonProps} dialog={null} />);
    expect(screen.queryByRole("dialog")).toBeNull();

    // Create Note
    rerender(
      <NoteDialogs {...commonProps} dialog={{ kind: "create-note", defaultFolder: "projects" }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Note" }));
    expect(screen.getByText("Enter a Note title or relative path.")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Note title or path"), { target: { value: "Spec" } });
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "archive" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Note" }));
    await waitFor(() => {
      expect(screen.getByText("Already exists")).toBeDefined();
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Note" }));
    await waitFor(() => {
      expect(onCreateNote).toHaveBeenLastCalledWith("archive/Spec.md");
    });

    // Escape closes dialog
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();

    // Create Folder
    rerender(
      <NoteDialogs {...commonProps} dialog={{ kind: "create-folder", defaultParent: "archive" }} />,
    );
    fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Folder" }));
    expect(screen.getByText("Enter a folder name.")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: "../escape" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Folder" }));
    expect(screen.getByText("Folder path cannot escape the Vault.")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: "notes/2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Folder" }));
    expect(onCreateFolder).toHaveBeenCalledWith("notes/2026");

    // Move Note
    rerender(
      <NoteDialogs
        {...commonProps}
        dialog={{ kind: "move-note", noteId: "n1", currentPath: "projects/Plan.md" }}
      />,
    );
    fireEvent.click(screen.getByRole("option", { name: "archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Note" }));
    await waitFor(() => {
      expect(screen.getByText("Move failed")).toBeDefined();
    });
    fireEvent.click(screen.getByRole("button", { name: "Move Note" }));
    await waitFor(() => {
      expect(onMoveNote).toHaveBeenLastCalledWith("n1", "archive");
    });

    // Rename Note with Wikilink count preview
    rerender(
      <NoteDialogs
        {...commonProps}
        dialog={{
          kind: "rename-note",
          noteId: "n1",
          currentPath: "projects/Plan.md",
          wikilinkCount: 4,
        }}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("4 Wikilinks will be updated");

    fireEvent.change(screen.getByLabelText("New path"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename & Update Links" }));
    expect(screen.getByText("Enter a new Note path.")).toBeDefined();

    fireEvent.change(screen.getByLabelText("New path"), {
      target: { value: "projects/Roadmap" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Rename & Update Links" }));
    await waitFor(() => {
      expect(screen.getByText("Rename failed")).toBeDefined();
    });
    fireEvent.click(screen.getByRole("button", { name: "Rename & Update Links" }));
    await waitFor(() => {
      expect(onRenameNote).toHaveBeenLastCalledWith("n1", "projects/Roadmap.md");
    });

    // Delete Note with Tombstone warning
    rerender(
      <NoteDialogs
        {...commonProps}
        dialog={{ kind: "delete-note", noteId: "n1", currentPath: "projects/Roadmap.md" }}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("Tombstone");
    fireEvent.click(screen.getByRole("button", { name: "Delete Note" }));
    await waitFor(() => {
      expect(screen.getByText("Delete failed")).toBeDefined();
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete Note" }));
    await waitFor(() => {
      expect(onDeleteNote).toHaveBeenLastCalledWith("n1");
    });
  });
});

describe("QuickSearchModal", () => {
  it("searches, filters by Tag, navigates with keyboard, and creates missing Notes", () => {
    const notes: Record<NoteId, VaultNoteRecord> = {
      n1: makeNoteRecord("n1", "Alpha.md", "# Alpha\n\nRoadmap details #plan"),
      n2: makeNoteRecord("n2", "Beta.md", "# Beta\n\nDesign tokens #ui"),
    };
    const onQueryChange = vi.fn();
    const onTagToggle = vi.fn();
    const onSelectNote = vi.fn();
    const onCreateNote = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <QuickSearchModal
        open={false}
        query=""
        selectedTag={null}
        tags={[{ tag: "plan", count: 1 }]}
        results={[]}
        notes={notes}
        activeNoteId={null}
        onQueryChange={onQueryChange}
        onTagToggle={onTagToggle}
        onSelectNote={onSelectNote}
        onCreateNote={onCreateNote}
        onClose={onClose}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    rerender(
      <QuickSearchModal
        open={true}
        query="New Topic"
        selectedTag="plan"
        tags={[
          { tag: "plan", count: 1 },
          { tag: "ui", count: 1 },
        ]}
        results={[
          { noteId: "n1", path: "Alpha.md", score: 10, titleMatched: true, bodyMatched: false },
        ]}
        notes={notes}
        activeNoteId="n1"
        onQueryChange={onQueryChange}
        onTagToggle={onTagToggle}
        onSelectNote={onSelectNote}
        onCreateNote={onCreateNote}
        onClose={onClose}
      />,
    );

    // One-click create missing note
    fireEvent.click(screen.getByRole("button", { name: /Create Note New Topic\.md/i }));
    expect(onCreateNote).toHaveBeenCalledWith("New Topic.md");
    expect(onClose).toHaveBeenCalled();

    // Tag toggle & keyboard nav
    fireEvent.click(screen.getByRole("button", { name: /ui 1/i }));
    expect(onTagToggle).toHaveBeenCalledWith("ui");
    fireEvent.click(screen.getByRole("button", { name: /^plan$/i }));
    expect(onTagToggle).toHaveBeenCalledWith(null);

    const searchInput = screen.getByRole("searchbox", { name: "Search Notes" });
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    fireEvent.keyDown(searchInput, { key: "ArrowUp" });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectNote).toHaveBeenCalledWith("n1");

    // Enter creates missing note when there are no results
    rerender(
      <QuickSearchModal
        open={true}
        platform="mobile"
        query="Ghost Note"
        selectedTag={null}
        tags={[]}
        results={[]}
        notes={notes}
        activeNoteId={null}
        onQueryChange={onQueryChange}
        onTagToggle={onTagToggle}
        onSelectNote={onSelectNote}
        onCreateNote={onCreateNote}
        onClose={onClose}
      />,
    );
    expect(screen.getByText("No Notes match your current filter.")).toBeDefined();
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "Search Notes" }), { key: "Enter" });
    expect(onCreateNote).toHaveBeenLastCalledWith("Ghost Note.md");

    fireEvent.keyDown(screen.getByRole("searchbox", { name: "Search Notes" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Clear search query" }));
    expect(onQueryChange).toHaveBeenCalledWith("");
  });
});

describe("ConflictReviewScreen & SyncStatusToast", () => {
  it("displays Base/Remote/Local diff and resolves Conflict Copies on desktop and mobile", async () => {
    const conflictPath = "notes/Plan (conflict 2026-12-28 1430 device-b).md";
    const notes: Record<NoteId, VaultNoteRecord> = {
      main: makeNoteRecord("main", "notes/Plan.md", "line 1\nremote line 2", {
        baseSnapshot: "line 1\nremote line 2",
        rev: 41,
      }),
      conflict: makeNoteRecord("conflict", conflictPath, "line 1\nlocal line 2", {
        isConflictCopy: true,
        conflictBaseSnapshot: "line 1\nbase line 2",
        rev: 41,
      }),
    };
    const onResolve = vi.fn().mockResolvedValue(undefined);
    const onBack = vi.fn();

    const { rerender } = render(
      <ConflictReviewScreen
        platform="desktop"
        conflicts={[conflictPath]}
        notes={notes}
        onResolve={onResolve}
        onBack={onBack}
      />,
    );

    expect(screen.getByRole("region", { name: "Base Snapshot" }).textContent).toContain(
      "base line 2",
    );
    expect(screen.getByRole("region", { name: "Remote (main Note)" }).textContent).toContain(
      "remote line 2",
    );
    expect(screen.getByRole("region", { name: "Local (Conflict Copy)" }).textContent).toContain(
      "local line 2",
    );

    fireEvent.click(screen.getByRole("button", { name: "Keep Remote" }));
    await waitFor(() => {
      expect(onResolve).toHaveBeenCalledWith(conflictPath, "keep-remote", "notes/Plan.md");
    });

    fireEvent.click(screen.getByRole("button", { name: "Keep Conflict Copy" }));
    await waitFor(() => {
      expect(onResolve).toHaveBeenCalledWith(conflictPath, "keep-local", "notes/Plan.md");
    });

    fireEvent.click(screen.getByRole("button", { name: "Keep Both" }));
    await waitFor(() => {
      expect(onResolve).toHaveBeenCalledWith(conflictPath, "keep-both", "notes/Plan.md");
    });

    // Mobile stacked view keeps min-h-11 touch targets
    rerender(
      <ConflictReviewScreen
        platform="mobile"
        conflicts={[conflictPath]}
        notes={notes}
        onResolve={onResolve}
        onBack={onBack}
      />,
    );
    expect(screen.getByRole("button", { name: "Keep Remote" }).className).toContain("min-h-11");

    // Empty state
    const mainNote = notes.main;
    rerender(
      <ConflictReviewScreen
        platform="desktop"
        conflicts={[]}
        notes={mainNote ? { main: mainNote } : {}}
        onResolve={onResolve}
        onBack={onBack}
      />,
    );
    expect(screen.getByText("No active Conflict Copies")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Return to editor" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("renders SyncStatusToast only while visible with a message", () => {
    const { rerender } = render(<SyncStatusToast visible={false} message="Uploading r43…" />);
    expect(screen.queryByRole("status")).toBeNull();

    rerender(<SyncStatusToast visible={true} message="Uploading r43…" />);
    expect(screen.getByRole("status").textContent).toContain("Uploading r43…");
  });
});
