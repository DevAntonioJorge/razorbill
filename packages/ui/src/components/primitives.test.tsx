// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  BacklinkItem,
  Button,
  InputField,
  InspectorTabs,
  LOCAL_FONT_FAMILIES,
  MobileIsland,
  ModeToggle,
  NoteRow,
  SidebarTabs,
  SyncBadge,
  TagChip,
  VaultTreeItem,
  applyThemeToDocument,
  cn,
  type SyncBadgeState,
} from "../index.ts";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.noteFont;
});

describe("Theme, fonts, and class helper", () => {
  it("applies light, dark, system themes and sans/serif note fonts to document root", () => {
    expect(LOCAL_FONT_FAMILIES.ui).toContain("Geist");
    expect(LOCAL_FONT_FAMILIES.note).toContain("Plus Jakarta Sans");
    expect(LOCAL_FONT_FAMILIES.noteSerif).toContain("Source Serif 4");
    expect(LOCAL_FONT_FAMILIES.mono).toContain("JetBrains Mono");

    applyThemeToDocument("dark", "serif");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.noteFont).toBe("serif");

    applyThemeToDocument("light", "sans");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.noteFont).toBeUndefined();

    applyThemeToDocument("system", "sans");
    expect(document.documentElement.dataset.theme).toBeUndefined();

    const customRoot = document.createElement("div");
    applyThemeToDocument("dark", "serif", customRoot);
    expect(customRoot.dataset.theme).toBe("dark");
    expect(customRoot.dataset.noteFont).toBe("serif");
  });

  it("joins truthy class names", () => {
    expect(cn("a", false, null, undefined, "", "b")).toBe("a b");
  });
});

describe("Base UI primitives", () => {
  it("renders Button with tones, sizes, label fallback, and click handler", () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button tone="primary" size="lg" label="Save" onClick={onClick} />);

    const btn = screen.getByRole("button", { name: "Save" });
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button tone="danger" size="sm" disabled>
        Delete
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Delete" }).hasAttribute("disabled")).toBe(true);

    rerender(<Button tone="ghost">Cancel</Button>);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
  });

  it("renders TagChip with normalized hash, count, and pressed state", () => {
    const onClick = vi.fn();
    const { rerender } = render(<TagChip label="#design" count={4} onClick={onClick} />);

    const chip = screen.getByRole("button", { name: /design/i });
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(chip.textContent).toContain("4");
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<TagChip label="notes" active={true} />);
    expect(screen.getByRole("button", { name: /notes/i }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("renders SyncBadge across all states, static and interactive", () => {
    const states: readonly SyncBadgeState[] = ["online", "syncing", "offline", "error", "conflict"];
    for (const state of states) {
      const { unmount } = render(<SyncBadge state={state} />);
      const status = screen.getByRole("status");
      expect(status.getAttribute("data-state")).toBe(state);
      unmount();
    }

    const onClick = vi.fn();
    render(<SyncBadge state="syncing" label="Uploading r43…" onClick={onClick} />);
    const interactive = screen.getByRole("button", { name: "Sync status: Uploading r43…" });
    fireEvent.click(interactive);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders ModeToggle and emits live/source changes", () => {
    const onChange = vi.fn();
    render(<ModeToggle mode="live" onChange={onChange} />);

    const liveTab = screen.getByRole("tab", { name: "Live" });
    const sourceTab = screen.getByRole("tab", { name: "Source" });
    expect(liveTab.getAttribute("aria-selected")).toBe("true");
    expect(sourceTab.getAttribute("aria-selected")).toBe("false");

    fireEvent.click(sourceTab);
    expect(onChange).toHaveBeenCalledWith("source");
  });

  it("renders VaultTreeItem for folder, note, and conflict with expand and menu actions", () => {
    const onSelect = vi.fn();
    const onToggleExpand = vi.fn();
    const onMenuClick = vi.fn();

    const { rerender } = render(
      <VaultTreeItem
        kind="folder"
        label="Projects"
        indent={1}
        expanded={false}
        onToggleExpand={onToggleExpand}
        onMenuClick={onMenuClick}
      />,
    );

    const expandBtn = screen.getByRole("button", { name: "Expand Projects" });
    expect(expandBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expandBtn);
    expect(onToggleExpand).toHaveBeenCalledTimes(1);

    // Clicking folder label without onSelect also toggles expand
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(onToggleExpand).toHaveBeenCalledTimes(2);

    const menuBtn = screen.getByRole("button", { name: "More actions for Projects" });
    fireEvent.click(menuBtn);
    expect(onMenuClick).toHaveBeenCalledTimes(1);

    rerender(
      <VaultTreeItem
        kind="folder"
        label="Projects"
        expanded={true}
        onSelect={onSelect}
        onToggleExpand={onToggleExpand}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Collapse Projects" }).getAttribute("aria-expanded"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(onSelect).toHaveBeenCalledTimes(1);

    rerender(
      <VaultTreeItem kind="note" label="Plan.md" active={true} indent={2} onSelect={onSelect} />,
    );
    expect(screen.getByRole("button", { name: "Plan.md" }).getAttribute("aria-current")).toBe(
      "page",
    );

    rerender(<VaultTreeItem kind="conflict" label="Plan (conflict).md" onSelect={onSelect} />);
    expect(screen.getByRole("button", { name: "Plan (conflict).md" })).toBeDefined();
  });

  it("renders BacklinkItem with optional section and snippet", () => {
    const onClick = vi.fn();
    render(
      <BacklinkItem
        source="Architecture"
        section="Sync"
        snippet="See [[Roadmap]] for milestone dates."
        onClick={onClick}
      />,
    );

    const btn = screen.getByRole("button", { name: /Architecture/i });
    expect(btn.textContent).toContain("#Sync");
    expect(btn.textContent).toContain("See [[Roadmap]]");
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders NoteRow active and conflict states with amber side bar class", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <NoteRow
        title="Sync Notes"
        updated="2m ago"
        excerpt="Three-way merge details"
        path="docs/sync-notes.md"
        active={true}
        onClick={onClick}
      />,
    );

    const row = screen.getByRole("button", { name: /Sync Notes/i });
    expect(row.getAttribute("aria-current")).toBe("true");
    expect(row.textContent).toContain("2m ago");
    expect(row.textContent).toContain("docs/sync-notes.md");
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<NoteRow title="Sync Notes" conflict={true} active={true} />);
    const conflictRow = screen.getByRole("button", { name: /Sync Notes/i });
    expect(conflictRow.getAttribute("data-conflict")).toBe("");
    expect(conflictRow.className).toContain("border-l-[3px]");
    expect(conflictRow.className).toContain("border-l-warning");
  });

  it("renders InputField with label, mono mode, hint, error, and onChange", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <InputField
        id="server-url"
        label="Server URL"
        value="https://sync.example"
        hint="Use HTTPS in production"
        mono={true}
        onChange={onChange}
      />,
    );

    const input = screen.getByLabelText("Server URL");
    expect(input.className).toContain("font-mono");
    expect(screen.getByText("Use HTTPS in production")).toBeDefined();

    fireEvent.change(input, { target: { value: "https://new.example" } });
    expect(onChange).toHaveBeenCalledWith("https://new.example");

    rerender(
      <InputField
        id="server-url"
        label="Server URL"
        value="invalid"
        hint="Use HTTPS in production"
        error="Invalid URL"
        onChange={onChange}
      />,
    );
    expect(screen.getByText("Invalid URL")).toBeDefined();
    expect(screen.queryByText("Use HTTPS in production")).toBeNull();
    expect(screen.getByLabelText("Server URL").getAttribute("aria-invalid")).toBe("true");
  });

  it("renders icon-only SidebarTabs and InspectorTabs and emits changes", () => {
    const onSidebarChange = vi.fn();
    render(<SidebarTabs value="vault" onChange={onSidebarChange} />);
    expect(screen.getByRole("tab", { name: "Vault" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Favorites" }));
    expect(onSidebarChange).toHaveBeenCalledWith("favorites");
    fireEvent.click(screen.getByRole("tab", { name: "Tags" }));
    expect(onSidebarChange).toHaveBeenCalledWith("tags");

    const onInspectorChange = vi.fn();
    render(<InspectorTabs value="outline" onChange={onInspectorChange} />);
    expect(screen.getByRole("tab", { name: "Outline" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Backlinks" }));
    expect(onInspectorChange).toHaveBeenCalledWith("backlinks");
    fireEvent.click(screen.getByRole("tab", { name: "Outgoing links" }));
    expect(onInspectorChange).toHaveBeenCalledWith("links");
    fireEvent.click(screen.getByRole("tab", { name: "Note info" }));
    expect(onInspectorChange).toHaveBeenCalledWith("info");
  });

  it("renders MobileIsland with Speed Dial actions, scrim close, and hidden state", () => {
    const onNavigate = vi.fn();
    const onNewNote = vi.fn();
    const onDailyNote = vi.fn();
    const onNewFolder = vi.fn();
    const onQuickSearch = vi.fn();

    const { rerender } = render(
      <MobileIsland
        active="vault"
        hasConflict={true}
        onNavigate={onNavigate}
        onNewNote={onNewNote}
        onDailyNote={onDailyNote}
        onNewFolder={onNewFolder}
        onQuickSearch={onQuickSearch}
      />,
    );

    expect(screen.getByLabelText("Conflict copy detected")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Tags" }));
    expect(onNavigate).toHaveBeenCalledWith("tags");

    const fab = screen.getByRole("button", { name: "Open quick actions" });
    expect(fab.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(fab);

    expect(screen.getByRole("menu", { name: "Quick actions" })).toBeDefined();
    fireEvent.click(screen.getByRole("menuitem", { name: "New Note" }));
    expect(onNewNote).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "Quick actions" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Daily Note" }));
    expect(onDailyNote).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New Folder" }));
    expect(onNewFolder).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Quick Search" }));
    expect(onQuickSearch).toHaveBeenCalledTimes(1);

    // Close via overlay scrim
    fireEvent.click(screen.getByRole("button", { name: "Open quick actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Close quick actions overlay" }));
    expect(screen.queryByRole("menu", { name: "Quick actions" })).toBeNull();

    // Controlled speedDialOpen prop
    const onSpeedDialOpenChange = vi.fn();
    rerender(
      <MobileIsland
        active="sync"
        speedDialOpen={true}
        onSpeedDialOpenChange={onSpeedDialOpenChange}
      />,
    );
    expect(screen.getByRole("menu", { name: "Quick actions" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Close quick actions" }));
    expect(onSpeedDialOpenChange).toHaveBeenCalledWith(false);

    // Hidden when IME keyboard is open
    rerender(<MobileIsland active="vault" hidden={true} />);
    expect(screen.queryByRole("navigation", { name: "Mobile navigation" })).toBeNull();
  });
});
