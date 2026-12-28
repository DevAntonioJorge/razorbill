// @vitest-environment happy-dom

import { FakeClock, InMemoryFileSystemAdapter, InMemoryMetaStore } from "@razorbill/core";
import { type MarkdownEditorHandle } from "@razorbill/editor";
import { ok, type NoteId } from "@razorbill/protocol";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { RazorbillApp, createVaultStore } from "../index.ts";

afterEach(() => {
  cleanup();
});

const makeIdGenerator = () => {
  let seq = 0;
  return (): NoteId => {
    seq += 1;
    return `note-${String(seq)}`;
  };
};

const setupStore = async (options?: {
  readonly withDevice?: boolean;
  readonly withConflict?: boolean;
}) => {
  const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
  const fs = new InMemoryFileSystemAdapter({ clock });
  const meta = new InMemoryMetaStore();
  const applyTheme = vi.fn();

  await fs.write(
    "projects/Alpha.md",
    "# Alpha\n\nOverview linking to [[Beta]] and [[Missing Note]]. #roadmap",
  );
  await fs.write("projects/Beta.md", "# Beta\n\nReference to [[Alpha]]. #design");

  if (options?.withConflict) {
    await fs.write(
      "projects/Beta (conflict 2026-12-28 1430 device-b).md",
      "# Beta\n\nLocal divergent edit.",
    );
  }

  const store = createVaultStore({
    fs,
    meta,
    clock,
    generateNoteId: makeIdGenerator(),
    applyTheme,
  });

  if (options?.withDevice ?? true) {
    await store.getState().configureSync({
      serverUrl: "https://sync.example.com",
      deviceId: "workstation",
    });
  }

  await store.getState().loadVault();
  return { store, fs, meta, applyTheme };
};

describe("RazorbillApp", () => {
  it("gates on OnboardingScreen when deviceState is null and dismisses on continue offline", async () => {
    const { store } = await setupStore({ withDevice: false });
    const onConfigureConnection = vi
      .fn()
      .mockResolvedValue(ok({ ok: true, runtime: "bun", journalMode: "wal" }));

    render(
      <RazorbillApp
        store={store}
        folderPickerSlot={<div>Desktop folder picker</div>}
        onConfigureConnection={onConfigureConnection}
      />,
    );

    expect(screen.getByText("Connect razorbill")).toBeDefined();
    expect(screen.getByText("Desktop folder picker")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Continue offline" }));
    await waitFor(() => {
      expect(screen.getByRole("complementary", { name: "Vault sidebar" })).toBeDefined();
    });
  });

  it("supports desktop workspace navigation, editing, ModeToggle, inspector tabs, tree actions, and Ctrl+K search", async () => {
    const { store, applyTheme } = await setupStore({ withConflict: true });
    const onCopyWikilink = vi.fn();

    render(<RazorbillApp store={store} needsOnboarding={false} onCopyWikilink={onCopyWikilink} />);

    // Sidebar & inspector toggles
    expect(screen.getByLabelText("Vault sidebar")).toBeDefined();
    expect(screen.getByLabelText("Note inspector")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.queryByLabelText("Vault sidebar")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse inspector" }));
    expect(screen.queryByLabelText("Note inspector")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand inspector" }));

    // Open folder note
    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("projects/Alpha.md");
    });

    // Inspector tabs: Outline, Backlinks, Outgoing links, Note info
    const inspector = screen.getByRole("complementary", { name: "Note inspector" });
    expect(within(inspector).getByText("Alpha")).toBeDefined();
    fireEvent.click(within(inspector).getByRole("tab", { name: "Backlinks" }));
    expect(within(inspector).getByRole("button", { name: /Beta/i })).toBeDefined();

    fireEvent.click(within(inspector).getByRole("tab", { name: "Outgoing links" }));
    expect(within(inspector).getByRole("button", { name: "Beta" })).toBeDefined();
    expect(within(inspector).getByRole("button", { name: "Missing Note (missing)" })).toBeDefined();

    fireEvent.click(within(inspector).getByRole("tab", { name: "Note info" }));
    expect(within(inspector).getByText("r0")).toBeDefined();

    // Note overflow menu: ModeToggle, Favorite, Copy Wikilink
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    expect(store.getState().editorMode).toBe("source");
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin as favorite" }));
    expect(store.getState().favorites).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy [[Alpha]]" }));
    expect(onCopyWikilink).toHaveBeenCalledWith("[[Alpha]]");

    // Rename dialog from Note overflow menu shows Wikilink count preview
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    expect(screen.getByRole("status").textContent).toContain("1 Wikilink will be updated");
    fireEvent.change(screen.getByLabelText("New path"), {
      target: { value: "projects/AlphaPrime.md" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Rename & Update Links" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("projects/AlphaPrime.md");
    });

    // Sidebar Favorites & Tags tabs
    fireEvent.click(screen.getByRole("tab", { name: "Favorites" }));
    expect(screen.getByRole("button", { name: "AlphaPrime" })).toBeDefined();

    fireEvent.click(screen.getByRole("tab", { name: "Tags" }));
    fireEvent.click(screen.getByRole("button", { name: /roadmap/i }));
    expect(store.getState().selectedTag).toBe("roadmap");

    // Ctrl+K opens QuickSearchModal
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Quick Search" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Close Quick Search" }));

    // Sync popover theme/font toggles & conflict review
    fireEvent.click(screen.getByRole("button", { name: /Sync status:/i }));
    fireEvent.click(screen.getByRole("button", { name: "dark" }));
    expect(applyTheme).toHaveBeenCalledWith("dark", "sans");
    fireEvent.click(screen.getByRole("button", { name: "serif" }));
    expect(applyTheme).toHaveBeenCalledWith("dark", "serif");

    // Floating toast when syncing (also shown in SyncBadge)
    store.setState({ syncState: "syncing", syncMessage: "Uploading r43…" });
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Uploading r43…");
    });

    // Sync now button triggers store.syncNow()
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    await waitFor(() => {
      expect(store.getState().syncState).toBe("offline");
    });

    // Navigate to ConflictReviewScreen and resolve
    const syncPopover = screen.getByRole("dialog", { name: "Sync and appearance" });
    fireEvent.click(within(syncPopover).getByRole("button", { name: /Review conflicts/i }));
    expect(screen.getByText("Conflict Copy Review")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Keep Remote" }));
    await waitFor(() => {
      expect(store.getState().conflicts).toHaveLength(0);
    });
    expect(screen.getByText("No active Conflict Copies")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Return to editor" }));

    // Return to editor and exercise vault tree `⋯` menu + outgoing missing wikilink creation
    fireEvent.click(within(inspector).getByRole("tab", { name: "Outgoing links" }));
    fireEvent.click(within(inspector).getByRole("button", { name: "Missing Note (missing)" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("Missing Note.md");
    });

    // Switch sidebar back to Vault tab and test tree context menu
    fireEvent.click(screen.getByRole("tab", { name: "Vault" }));
    fireEvent.click(screen.getByRole("button", { name: "More actions for Missing Note" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
    fireEvent.click(screen.getByRole("option", { name: "projects" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Note" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("projects/Missing Note.md");
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions for Missing Note" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Favorite" }));
    expect(store.getState().favorites).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "More actions for Missing Note" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy Wikilink" }));
    expect(onCopyWikilink).toHaveBeenCalledWith("[[Missing Note]]");

    // Collapse & expand folder
    fireEvent.click(screen.getByRole("button", { name: "Collapse projects" }));
    expect(screen.queryByRole("button", { name: "Missing Note" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand projects" }));
    expect(screen.getByRole("button", { name: "Missing Note" })).toBeDefined();

    // Delete dialog shows Tombstone warning and deletes active note
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete (Tombstone)" }));
    expect(screen.getByRole("alert").textContent).toContain("Tombstone");
    fireEvent.click(screen.getByRole("button", { name: "Delete Note" }));
    await waitFor(() => {
      expect(store.getState().activeNoteId).toBeNull();
    });
  });

  it("renders mobile drawers, MobileIsland speed dial, keyboard bar slot, and hides MobileIsland when imeOpen is true", async () => {
    const { store } = await setupStore();
    const firstNoteId = Object.keys(store.getState().notes)[0];
    if (firstNoteId) {
      await store.getState().openNote(firstNoteId);
    }

    const { rerender } = render(
      <RazorbillApp
        store={store}
        platform="mobile"
        needsOnboarding={false}
        imeOpen={false}
        vaultSwitcherSlot={<button type="button">Switch Vault</button>}
        mobileKeyboardBarSlot={<div data-testid="ime-toolbar">[[ ]] # **</div>}
      />,
    );

    // Drawers start collapsed on mobile
    expect(screen.queryByLabelText("Vault sidebar")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeDefined();
    const imeToolbar = screen.getByTestId("ime-toolbar");
    expect(imeToolbar.parentElement?.className).not.toContain("border-t");

    // Open left drawer over scrim and close via scrim; vaultSwitcherSlot is desktop-only
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByLabelText("Vault sidebar")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Switch Vault" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close drawer overlay" }));
    expect(screen.queryByLabelText("Vault sidebar")).toBeNull();

    // FAB Speed Dial opens Quick Search
    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Quick Search" }));
    expect(screen.getByRole("dialog", { name: "Quick Search" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Close Quick Search" }));

    // Hide MobileIsland when imeOpen is true
    rerender(
      <RazorbillApp
        store={store}
        platform="mobile"
        needsOnboarding={false}
        imeOpen={true}
        mobileKeyboardBarSlot={<div data-testid="ime-toolbar">[[ ]] # **</div>}
      />,
    );
    expect(screen.queryByRole("navigation", { name: "Mobile navigation" })).toBeNull();
    expect(screen.getByTestId("ime-toolbar")).toBeDefined();
  });

  it("exercises sidebar creation actions, QuickSearch creation, tree rename/delete, and mobile island nav", async () => {
    const { store } = await setupStore({ withConflict: true });

    const editorRef = createRef<MarkdownEditorHandle | null>();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { rerender } = render(
      <RazorbillApp
        store={store}
        needsOnboarding={false}
        editorRef={editorRef}
        vaultSwitcherSlot={<button type="button">Switch Vault</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "Switch Vault" })).toBeDefined();

    // Empty state Daily Note & sidebar New Folder / New Note
    const sidebar = screen.getByRole("complementary", { name: "Vault sidebar" });
    fireEvent.click(within(sidebar).getByRole("button", { name: "Daily Note" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toMatch(/^daily\/\d{4}-\d{2}-\d{2}\.md$/);
    });
    expect(editorRef.current).not.toBeNull();

    // Default clipboard copy when onCopyWikilink is omitted
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Copy \[\[/ }));
    expect(writeText).toHaveBeenCalledTimes(1);

    fireEvent.click(within(sidebar).getByRole("button", { name: "New Folder" }));
    fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: "ideas" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Folder" }));
    expect(store.getState().folders).toContain("ideas");

    fireEvent.click(within(sidebar).getByRole("button", { name: "New Note" }));
    fireEvent.change(screen.getByLabelText("Note title or path"), { target: { value: "Idea 1" } });
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "ideas" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Note" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("ideas/Idea 1.md");
    });

    // Note overflow menu Move to…
    fireEvent.click(screen.getByRole("button", { name: "Note actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
    fireEvent.click(screen.getByRole("option", { name: "projects" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Note" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("projects/Idea 1.md");
    });

    // Tree menu Rename & Delete
    fireEvent.click(screen.getByRole("button", { name: "More actions for Idea 1" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("New path"), { target: { value: "projects/Idea 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename & Update Links" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("projects/Idea 2.md");
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions for Idea 2" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete (Tombstone)" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Note" }));
    await waitFor(() => {
      expect(store.getState().activeNoteId).toBeNull();
    });

    // QuickSearch typing & creating a note inside RazorbillApp
    fireEvent.click(screen.getByRole("button", { name: "Quick Search" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search Notes" }), {
      target: { value: "Scratchpad" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Note Scratchpad\.md/i }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toBe("Scratchpad.md");
    });

    // MobileIsland nav tabs (Vault, Tags, Sync -> Conflict Review) & FAB actions
    rerender(<RazorbillApp store={store} platform="mobile" needsOnboarding={false} />);
    const nav = screen.getByRole("navigation", { name: "Mobile navigation" });
    fireEvent.click(within(nav).getByRole("button", { name: "Vault" }));
    expect(screen.getByLabelText("Vault sidebar")).toBeDefined();
    fireEvent.click(within(nav).getByRole("button", { name: "Tags" }));
    fireEvent.click(within(nav).getByRole("button", { name: "Sync" }));
    expect(screen.getByText("Conflict Copy Review")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New Note" }));
    expect(screen.getByRole("dialog", { name: "New Note" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New Folder" }));
    expect(screen.getByRole("dialog", { name: "New Folder" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Daily Note" }));
    await waitFor(() => {
      expect(store.getState().activeNotePath).toMatch(/^daily\/\d{4}-\d{2}-\d{2}\.md$/);
    });
  });
});
