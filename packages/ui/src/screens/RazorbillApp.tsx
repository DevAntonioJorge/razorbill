import {
  getNoteBasename,
  parseMarkdown,
  type ParsedHeading,
  type SyncError,
} from "@razorbill/core";
import { MarkdownEditor, type MarkdownEditorHandle } from "@razorbill/editor";
import type { HealthResponse, NoteId, RelativeNotePath, Result } from "@razorbill/protocol";
import {
  CalendarPlus,
  Copy,
  FilePlus2,
  FolderInput,
  FolderPlus,
  GitCompareArrows,
  MoreVertical,
  PanelLeft,
  PanelRight,
  Pencil,
  RefreshCw,
  Search,
  Star,
  Trash2,
} from "lucide-react";
import { Component, useState, type ReactNode, type RefObject } from "react";

import { BacklinkItem } from "../components/BacklinkItem.tsx";
import { Button } from "../components/Button.tsx";
import { InspectorTabs, type InspectorTabValue } from "../components/InspectorTabs.tsx";
import { MobileIsland, type MobileIslandTab } from "../components/MobileIsland.tsx";
import { ModeToggle } from "../components/ModeToggle.tsx";
import { SidebarTabs, type SidebarTabValue } from "../components/SidebarTabs.tsx";
import { SyncBadge } from "../components/SyncBadge.tsx";
import { TagChip } from "../components/TagChip.tsx";
import { VaultTreeItem } from "../components/VaultTreeItem.tsx";
import "../styles/fonts.ts";
import { cn } from "../lib/cn.ts";
import type { ConflictCopyResolution, VaultNoteRecord, VaultStore } from "../store/vault-store.ts";
import type { NoteFont, ThemeMode } from "../theme.ts";
import { ConflictReviewScreen, SyncStatusToast } from "./ConflictReviewScreen.tsx";
import {
  buildVaultTree,
  formatShortHash,
  formatWikilinkFromPath,
  normalizeNoteFilename,
  type VaultTreeNode,
} from "./line-diff.ts";
import { NoteDialogs, type NoteDialogState } from "./NoteDialogs.tsx";
import { OnboardingScreen, type ConnectionConfig } from "./OnboardingScreen.tsx";
import { QuickSearchModal } from "./QuickSearchModal.tsx";

export interface RazorbillAppProps {
  readonly store: VaultStore;
  readonly platform?: "desktop" | "mobile" | undefined;
  readonly needsOnboarding?: boolean | undefined;
  readonly folderPickerSlot?: ReactNode;
  readonly vaultSwitcherSlot?: ReactNode;
  readonly mobileKeyboardBarSlot?: ReactNode;
  readonly editorRef?: RefObject<MarkdownEditorHandle | null> | undefined;
  readonly imeOpen?: boolean | undefined;
  readonly onConfigureConnection?:
    | ((config: ConnectionConfig) => Promise<Result<HealthResponse, SyncError>>)
    | undefined;
  readonly onCopyWikilink?: ((wikilink: string) => void) | undefined;
  readonly className?: string | undefined;
}

interface WindowShortcutListenerProps {
  readonly onQuickSearchShortcut: () => void;
}

// Uses a class component so the global Ctrl+K / Cmd+K window listener uses standard
// lifecycle methods without violating `razorbill/no-unreasoned-state-sync`.
class WindowShortcutListener extends Component<WindowShortcutListenerProps> {
  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      this.props.onQuickSearchShortcut();
    }
  };

  override componentDidMount(): void {
    window.addEventListener("keydown", this.handleKeyDown);
  }

  override componentWillUnmount(): void {
    window.removeEventListener("keydown", this.handleKeyDown);
  }

  override render() {
    return null;
  }
}

interface VaultTreeBranchProps {
  readonly nodes: readonly VaultTreeNode[];
  readonly indent: number;
  readonly activeNoteId: NoteId | null;
  readonly collapsedFolders: ReadonlySet<string>;
  readonly openMenuNoteId: NoteId | null;
  readonly favorites: readonly NoteId[];
  readonly onToggleFolder: (folderPath: string) => void;
  readonly onSelectNote: (noteId: NoteId) => void;
  readonly onToggleNoteMenu: (noteId: NoteId) => void;
  readonly onCloseNoteMenu: () => void;
  readonly onRenameNote: (noteId: NoteId, path: RelativeNotePath) => void;
  readonly onMoveNote: (noteId: NoteId, path: RelativeNotePath) => void;
  readonly onToggleFavorite: (noteId: NoteId) => void;
  readonly onCopyWikilink: (path: RelativeNotePath) => void;
  readonly onDeleteNote: (noteId: NoteId, path: RelativeNotePath) => void;
}

const VaultTreeBranch = ({
  nodes,
  indent,
  activeNoteId,
  collapsedFolders,
  openMenuNoteId,
  favorites,
  onToggleFolder,
  onSelectNote,
  onToggleNoteMenu,
  onCloseNoteMenu,
  onRenameNote,
  onMoveNote,
  onToggleFavorite,
  onCopyWikilink,
  onDeleteNote,
}: VaultTreeBranchProps) => (
  <>
    {nodes.map((node) => {
      if (node.kind === "folder") {
        const expanded = !collapsedFolders.has(node.path);
        return (
          <div key={`folder:${node.path}`}>
            <VaultTreeItem
              kind="folder"
              label={node.name}
              indent={indent}
              expanded={expanded}
              onToggleExpand={() => {
                onToggleFolder(node.path);
              }}
              onSelect={() => {
                onToggleFolder(node.path);
              }}
            />
            {expanded ? (
              <VaultTreeBranch
                nodes={node.children}
                indent={indent + 1}
                activeNoteId={activeNoteId}
                collapsedFolders={collapsedFolders}
                openMenuNoteId={openMenuNoteId}
                favorites={favorites}
                onToggleFolder={onToggleFolder}
                onSelectNote={onSelectNote}
                onToggleNoteMenu={onToggleNoteMenu}
                onCloseNoteMenu={onCloseNoteMenu}
                onRenameNote={onRenameNote}
                onMoveNote={onMoveNote}
                onToggleFavorite={onToggleFavorite}
                onCopyWikilink={onCopyWikilink}
                onDeleteNote={onDeleteNote}
              />
            ) : null}
          </div>
        );
      }

      const isMenuOpen = openMenuNoteId === node.noteId;
      const isFavorite = favorites.includes(node.noteId);

      return (
        <div key={`note:${node.noteId}`} className="relative">
          <VaultTreeItem
            kind={node.isConflictCopy ? "conflict" : "note"}
            label={node.name}
            indent={indent}
            active={node.noteId === activeNoteId}
            onSelect={() => {
              onSelectNote(node.noteId);
            }}
            onMenuClick={() => {
              onToggleNoteMenu(node.noteId);
            }}
          />

          {isMenuOpen ? (
            <div
              role="menu"
              aria-label={`Actions for ${node.name}`}
              className="mt-1 mb-1 ml-6 flex flex-col gap-0.5 rounded-md border border-border bg-surface p-1 shadow-md"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseNoteMenu();
                  onRenameNote(node.noteId, node.path);
                }}
                className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                <span>Rename</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseNoteMenu();
                  onMoveNote(node.noteId, node.path);
                }}
                className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
              >
                <FolderInput className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                <span>Move to…</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseNoteMenu();
                  onToggleFavorite(node.noteId);
                }}
                className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
              >
                <Star className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                <span>{isFavorite ? "Unfavorite" : "Favorite"}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseNoteMenu();
                  onCopyWikilink(node.path);
                }}
                className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                <span>Copy Wikilink</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseNoteMenu();
                  onDeleteNote(node.noteId, node.path);
                }}
                className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-danger hover:bg-danger-subtle cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete (Tombstone)</span>
              </button>
            </div>
          ) : null}
        </div>
      );
    })}
  </>
);

const THEME_MODES: readonly ThemeMode[] = ["light", "dark", "system"];
const NOTE_FONTS: readonly NoteFont[] = ["sans", "serif"];

export const RazorbillApp = ({
  store,
  platform = "desktop",
  needsOnboarding,
  folderPickerSlot,
  vaultSwitcherSlot,
  mobileKeyboardBarSlot,
  editorRef,
  imeOpen = false,
  onConfigureConnection,
  onCopyWikilink,
  className,
}: RazorbillAppProps) => {
  const isMobile = platform === "mobile";

  const notes = store((s) => s.notes);
  const noteMetas = store((s) => s.noteMetas);
  const activeNoteId = store((s) => s.activeNoteId);
  const activeNoteContent = store((s) => s.activeNoteContent);
  const activeNotePath = store((s) => s.activeNotePath);
  const folders = store((s) => s.folders);
  const favorites = store((s) => s.favorites);
  const editorMode = store((s) => s.editorMode);
  const themeMode = store((s) => s.themeMode);
  const noteFont = store((s) => s.noteFont);
  const selectedTag = store((s) => s.selectedTag);
  const searchQuery = store((s) => s.searchQuery);
  const searchResults = store((s) => s.searchResults);
  const syncState = store((s) => s.syncState);
  const syncMessage = store((s) => s.syncMessage);
  const conflicts = store((s) => s.conflicts);
  const deviceState = store((s) => s.deviceState);
  const indexVersion = store((s) => s.indexVersion);

  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(!isMobile);
  const [inspectorOpen, setInspectorOpen] = useState(!isMobile);
  const [sidebarTab, setSidebarTab] = useState<SidebarTabValue>("vault");
  const [inspectorTab, setInspectorTab] = useState<InspectorTabValue>("outline");
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [syncPopoverOpen, setSyncPopoverOpen] = useState(false);
  const [noteMenuOpen, setNoteMenuOpen] = useState(false);
  const [treeMenuNoteId, setTreeMenuNoteId] = useState<NoteId | null>(null);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [activeView, setActiveView] = useState<"editor" | "conflicts">("editor");
  const [activeDialog, setActiveDialog] = useState<NoteDialogState | null>(null);
  const [outlineState, setOutlineState] = useState<{
    readonly noteId: NoteId | null;
    readonly headings: readonly ParsedHeading[];
  }>({ noteId: null, headings: [] });

  const showOnboarding =
    needsOnboarding === true ||
    (needsOnboarding === undefined && deviceState === null && !onboardingDismissed);

  if (showOnboarding) {
    return (
      <OnboardingScreen
        platform={platform}
        folderPickerSlot={folderPickerSlot}
        initialServerUrl={deviceState?.serverUrl ?? ""}
        initialDeviceId={deviceState?.deviceId ?? ""}
        onConfigureConnection={onConfigureConnection}
        onConnected={() => {
          setOnboardingDismissed(true);
        }}
        onContinueOffline={() => {
          setOnboardingDismissed(true);
        }}
        className={className}
      />
    );
  }

  // Tie index-derived selectors to indexVersion so updates reflect immediately.
  const tags = indexVersion >= 0 ? store.getState().getTags() : [];
  const activeRecord: VaultNoteRecord | null =
    activeNoteId !== null ? (notes[activeNoteId] ?? null) : null;
  const activeMeta =
    activeRecord?.meta ??
    (activeNoteId !== null ? noteMetas.find((item) => item.noteId === activeNoteId) : undefined) ??
    null;
  const isActiveFavorite = activeNoteId !== null && favorites.includes(activeNoteId);

  const outlineHeadings: readonly ParsedHeading[] =
    activeNoteId === null
      ? []
      : outlineState.noteId === activeNoteId
        ? outlineState.headings
        : parseMarkdown(activeNoteContent).headings;

  const backlinks =
    activeNotePath !== null && indexVersion >= 0
      ? store.getState().getBacklinks(activeNotePath)
      : [];
  const outgoingLinks =
    activeNoteId !== null && indexVersion >= 0
      ? store.getState().getOutgoingLinks(activeNoteId)
      : [];

  const vaultTree = buildVaultTree(notes, folders);

  const toggleFolder = (folderPath: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  };

  const openNoteAndFocus = (noteId: NoteId) => {
    setActiveView("editor");
    setNoteMenuOpen(false);
    setTreeMenuNoteId(null);
    void store.getState().openNote(noteId);
    if (isMobile) {
      setSidebarOpen(false);
      setInspectorOpen(false);
    }
  };

  const openRenameDialog = (noteId: NoteId, currentPath: RelativeNotePath) => {
    const wikilinkCount = store.getState().countWikilinksToUpdate(currentPath);
    setActiveDialog({ kind: "rename-note", noteId, currentPath, wikilinkCount });
  };

  const handleCopyWikilink = (path: RelativeNotePath) => {
    const wikilink = formatWikilinkFromPath(path);
    if (onCopyWikilink) {
      onCopyWikilink(wikilink);
      return;
    }
    void globalThis.navigator?.clipboard?.writeText?.(wikilink);
  };

  const handleWikilinkClick = (target: string) => {
    const existingId = store.getState().resolveWikilink(target);
    if (existingId) {
      openNoteAndFocus(existingId);
      return;
    }
    const newPath = normalizeNoteFilename(target);
    void store
      .getState()
      .createNote(newPath, `# ${getNoteBasename(newPath)}\n\n`)
      .then((res) => {
        if (res.ok) {
          setActiveView("editor");
        }
      });
  };

  const handleTagClick = (tag: string) => {
    store.getState().setSelectedTag(tag);
    setQuickSearchOpen(true);
  };

  const handleMobileNavigate = (tab: MobileIslandTab) => {
    if (tab === "vault") {
      setSidebarTab("vault");
      setInspectorOpen(false);
      setSidebarOpen(true);
      setActiveView("editor");
      return;
    }
    if (tab === "search") {
      setQuickSearchOpen(true);
      return;
    }
    if (tab === "tags") {
      setSidebarTab("tags");
      setInspectorOpen(false);
      setSidebarOpen(true);
      setActiveView("editor");
      return;
    }
    if (conflicts.length > 0) {
      setActiveView("conflicts");
      setSidebarOpen(false);
      setInspectorOpen(false);
    } else {
      setSyncPopoverOpen((prev) => !prev);
    }
  };

  const handleResolveConflict = async (
    conflictPath: RelativeNotePath,
    resolution: ConflictCopyResolution,
    targetPath?: RelativeNotePath,
  ) => {
    await store.getState().resolveConflictCopy(conflictPath, resolution, targetPath);
  };

  const favoriteNotes = favorites
    .map((id) => notes[id])
    .filter((record): record is VaultNoteRecord => record !== undefined);

  const tagFilteredNotes =
    selectedTag !== null
      ? searchResults
          .map((result) => notes[result.noteId])
          .filter((record): record is VaultNoteRecord => record !== undefined)
      : [];

  const mobileIslandActive: MobileIslandTab = quickSearchOpen
    ? "search"
    : activeView === "conflicts" || syncPopoverOpen
      ? "sync"
      : sidebarOpen && sidebarTab === "tags"
        ? "tags"
        : "vault";

  const sidebarContent = (
    <aside
      aria-label="Vault sidebar"
      className={cn(
        "flex h-full flex-col border-r border-border bg-surface font-ui",
        isMobile ? "fixed inset-y-0 left-0 z-40 w-72 shadow-modal" : "w-64 shrink-0",
      )}
    >
      {!isMobile && vaultSwitcherSlot ? (
        <div className="border-b border-border px-2 py-1.5">{vaultSwitcherSlot}</div>
      ) : null}
      <div className="flex items-center gap-1 border-b border-border p-2">
        <SidebarTabs value={sidebarTab} onChange={setSidebarTab} />
      </div>

      {sidebarTab === "vault" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-1 border-b border-border px-2 py-1.5">
            <span className="px-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
              Vault
            </span>
            <div className="flex items-center gap-0.5">
              <Button
                tone="ghost"
                size="sm"
                aria-label="New Note"
                title="New Note"
                onClick={() => {
                  setActiveDialog({ kind: "create-note" });
                }}
                className="h-7 w-7 p-0"
              >
                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                tone="ghost"
                size="sm"
                aria-label="New Folder"
                title="New Folder"
                onClick={() => {
                  setActiveDialog({ kind: "create-folder" });
                }}
                className="h-7 w-7 p-0"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                tone="ghost"
                size="sm"
                aria-label="Daily Note"
                title="Daily Note"
                onClick={() => {
                  setActiveView("editor");
                  void store.getState().createDailyNote();
                }}
                className="h-7 w-7 p-0"
              >
                <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5">
            {vaultTree.length === 0 ? (
              <p className="px-2 py-4 text-xs text-muted">No Notes yet. Create your first Note.</p>
            ) : (
              <VaultTreeBranch
                nodes={vaultTree}
                indent={0}
                activeNoteId={activeNoteId}
                collapsedFolders={collapsedFolders}
                openMenuNoteId={treeMenuNoteId}
                favorites={favorites}
                onToggleFolder={toggleFolder}
                onSelectNote={openNoteAndFocus}
                onToggleNoteMenu={(noteId) => {
                  setTreeMenuNoteId((prev) => (prev === noteId ? null : noteId));
                }}
                onCloseNoteMenu={() => {
                  setTreeMenuNoteId(null);
                }}
                onRenameNote={openRenameDialog}
                onMoveNote={(noteId, currentPath) => {
                  setActiveDialog({ kind: "move-note", noteId, currentPath });
                }}
                onToggleFavorite={(noteId) => {
                  store.getState().toggleFavorite(noteId);
                }}
                onCopyWikilink={handleCopyWikilink}
                onDeleteNote={(noteId, currentPath) => {
                  setActiveDialog({ kind: "delete-note", noteId, currentPath });
                }}
              />
            )}
          </div>
        </div>
      ) : null}

      {sidebarTab === "favorites" ? (
        <div className="flex-1 overflow-y-auto p-1.5">
          <div className="px-2 py-1.5 text-[11px] font-semibold tracking-wide text-muted uppercase">
            Favorites
          </div>
          {favoriteNotes.length === 0 ? (
            <p className="px-2 py-4 text-xs text-muted">
              No favorite Notes yet. Star a Note from its menu to pin it here.
            </p>
          ) : (
            favoriteNotes.map((record) => (
              <VaultTreeItem
                key={record.noteId}
                kind={record.isConflictCopy ? "conflict" : "note"}
                label={getNoteBasename(record.path)}
                active={record.noteId === activeNoteId}
                onSelect={() => {
                  openNoteAndFocus(record.noteId);
                }}
              />
            ))
          )}
        </div>
      ) : null}

      {sidebarTab === "tags" ? (
        <div className="flex flex-1 flex-col overflow-y-auto p-2.5">
          <div className="mb-2 text-[11px] font-semibold tracking-wide text-muted uppercase">
            Tags
          </div>
          {tags.length === 0 ? (
            <p className="text-xs text-muted">Add #tags to any Note to filter here.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tags.map(({ tag, count }) => (
                <TagChip
                  key={tag}
                  label={tag}
                  count={count}
                  active={selectedTag === tag}
                  onClick={() => {
                    store.getState().setSelectedTag(selectedTag === tag ? null : tag);
                  }}
                />
              ))}
            </div>
          )}

          {selectedTag !== null ? (
            <div className="mt-3 flex flex-col gap-1 border-t border-border pt-2.5">
              <div className="px-1 text-[11px] font-medium text-muted">Tagged #{selectedTag}</div>
              {tagFilteredNotes.length === 0 ? (
                <p className="px-1 py-2 text-xs text-muted">No Notes with this Tag.</p>
              ) : (
                tagFilteredNotes.map((record) => (
                  <VaultTreeItem
                    key={record.noteId}
                    kind={record.isConflictCopy ? "conflict" : "note"}
                    label={getNoteBasename(record.path)}
                    active={record.noteId === activeNoteId}
                    onSelect={() => {
                      openNoteAndFocus(record.noteId);
                    }}
                  />
                ))
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {deviceState ? (
        <footer className="border-t border-border px-3 py-2 text-[11px] text-muted font-mono truncate">
          {deviceState.deviceId}
        </footer>
      ) : null}
    </aside>
  );

  const inspectorContent = (
    <aside
      aria-label="Note inspector"
      className={cn(
        "flex h-full flex-col border-l border-border bg-surface font-ui",
        isMobile ? "fixed inset-y-0 right-0 z-40 w-72 shadow-modal" : "w-68 shrink-0",
      )}
    >
      <div className="flex items-center gap-1 border-b border-border p-2">
        <InspectorTabs value={inspectorTab} onChange={setInspectorTab} />
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {inspectorTab === "outline" ? (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted uppercase">
              Outline
            </h3>
            {outlineHeadings.length === 0 ? (
              <p className="text-xs text-muted">No headings in this Note.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {outlineHeadings.map((heading) => (
                  <li
                    key={`${String(heading.start)}-${heading.text}`}
                    style={{ paddingInlineStart: `${String((heading.level - 1) * 10)}px` }}
                    className="truncate text-xs text-text-secondary"
                  >
                    {heading.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {inspectorTab === "backlinks" ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted uppercase">
              Backlinks{" "}
              <span className="font-normal tabular-nums">({String(backlinks.length)})</span>
            </h3>
            {backlinks.length === 0 ? (
              <p className="text-xs text-muted">No other Notes link here yet.</p>
            ) : (
              backlinks.map((entry) => (
                <BacklinkItem
                  key={`${entry.sourceNoteId}-${entry.raw}-${entry.snippet}`}
                  source={getNoteBasename(entry.sourcePath)}
                  section={entry.section}
                  snippet={entry.snippet}
                  onClick={() => {
                    openNoteAndFocus(entry.sourceNoteId);
                  }}
                />
              ))
            )}
          </div>
        ) : null}

        {inspectorTab === "links" ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted uppercase">
              Outgoing links{" "}
              <span className="font-normal tabular-nums">({String(outgoingLinks.length)})</span>
            </h3>
            {outgoingLinks.length === 0 ? (
              <p className="text-xs text-muted">No Wikilinks in this Note.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {outgoingLinks.map((link) => {
                  const exists = store.getState().resolveWikilink(link.target) !== null;
                  return (
                    <li key={`${String(link.start)}-${link.raw}`}>
                      <button
                        type="button"
                        onClick={() => {
                          handleWikilinkClick(link.target);
                        }}
                        className={cn(
                          "w-full truncate rounded-sm px-2 py-1 text-left text-xs transition-colors cursor-pointer hover:bg-surface-hover",
                          exists
                            ? "text-accent underline decoration-solid"
                            : "text-danger underline decoration-dashed",
                        )}
                      >
                        {link.alias ?? link.target}
                        {!exists ? " (missing)" : ""}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}

        {inspectorTab === "info" ? (
          <div className="flex flex-col gap-3">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted uppercase">
              Note info
            </h3>
            {activeMeta ? (
              <dl className="flex flex-col gap-2 text-xs">
                <div>
                  <dt className="text-muted">Path</dt>
                  <dd className="mt-0.5 break-all font-mono text-text">{activeMeta.path}</dd>
                </div>
                <div>
                  <dt className="text-muted">Revision</dt>
                  <dd className="mt-0.5 font-mono text-text tabular-nums">
                    r{String(activeMeta.lastSyncedRev)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Synced hash</dt>
                  <dd className="mt-0.5 font-mono text-text-secondary">
                    {formatShortHash(activeMeta.lastSyncedHash)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Local hash</dt>
                  <dd className="mt-0.5 font-mono text-text-secondary">
                    {formatShortHash(activeMeta.lastLocalHash)}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-muted">Select a Note to inspect its metadata.</p>
            )}

            {conflicts.length > 0 ? (
              <div className="rounded-md border border-warning/30 bg-warning-subtle p-2.5 text-xs text-warning">
                <div className="font-semibold tabular-nums">
                  {String(conflicts.length)}{" "}
                  {conflicts.length === 1 ? "Conflict Copy" : "Conflict Copies"}
                </div>
                <Button
                  tone="secondary"
                  size="sm"
                  onClick={() => {
                    setActiveView("conflicts");
                    if (isMobile) setInspectorOpen(false);
                  }}
                  className="mt-2 w-full"
                >
                  Review conflicts
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );

  return (
    <div
      data-platform={platform}
      tabIndex={-1}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          setQuickSearchOpen(true);
        }
      }}
      className={cn(
        "relative flex h-screen w-full flex-col overflow-hidden bg-bg font-ui text-text focus:outline-none",
        className,
      )}
    >
      <WindowShortcutListener
        onQuickSearchShortcut={() => {
          setQuickSearchOpen(true);
        }}
      />

      <header className="relative z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Button
            tone="ghost"
            size="sm"
            aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
            aria-expanded={sidebarOpen}
            onClick={() => {
              setSidebarOpen((prev) => !prev);
              if (isMobile) setInspectorOpen(false);
            }}
            className="h-8 w-8 p-0"
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </Button>

          <Button
            tone="secondary"
            size="sm"
            aria-label="Quick Search"
            onClick={() => {
              setQuickSearchOpen(true);
            }}
            className="h-8 gap-2 px-2.5 text-muted"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Search Notes…</span>
            {!isMobile ? (
              <kbd className="hidden rounded-xs border border-border bg-surface-alt px-1 py-0.5 font-mono text-[10px] text-muted sm:inline">
                Ctrl+K
              </kbd>
            ) : null}
          </Button>
        </div>

        <div className="relative flex items-center gap-1.5">
          <SyncBadge
            state={syncState}
            label={syncMessage ?? undefined}
            onClick={() => {
              setSyncPopoverOpen((prev) => !prev);
            }}
          />

          {syncPopoverOpen ? (
            <div
              role="dialog"
              aria-label="Sync and appearance"
              className="absolute top-10 right-0 z-50 flex w-64 flex-col gap-3 rounded-lg border border-border bg-surface p-3 shadow-modal"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-text">Sync status</span>
                <span className="font-mono text-muted tabular-nums">
                  Cursor r{String(deviceState?.lastCursor ?? 0)}
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                <Button
                  tone="primary"
                  size="sm"
                  onClick={() => {
                    void store.getState().syncNow();
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sync now</span>
                </Button>

                {conflicts.length > 0 ? (
                  <Button
                    tone="secondary"
                    size="sm"
                    onClick={() => {
                      setSyncPopoverOpen(false);
                      setActiveView("conflicts");
                    }}
                  >
                    <GitCompareArrows className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                    <span className="tabular-nums">
                      Review conflicts ({String(conflicts.length)})
                    </span>
                  </Button>
                ) : null}
              </div>

              <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
                <span className="text-[11px] font-medium text-muted">Theme</span>
                <div className="grid grid-cols-3 gap-1">
                  {THEME_MODES.map((mode) => (
                    <Button
                      key={mode}
                      tone={themeMode === mode ? "primary" : "secondary"}
                      size="sm"
                      onClick={() => {
                        store.getState().setThemeMode(mode);
                      }}
                      className="capitalize"
                    >
                      {mode}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
                <span className="text-[11px] font-medium text-muted">Note font</span>
                <div className="grid grid-cols-2 gap-1">
                  {NOTE_FONTS.map((font) => (
                    <Button
                      key={font}
                      tone={noteFont === font ? "primary" : "secondary"}
                      size="sm"
                      onClick={() => {
                        store.getState().setNoteFont(font);
                      }}
                      className="capitalize"
                    >
                      {font}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          <Button
            tone="ghost"
            size="sm"
            aria-label={inspectorOpen ? "Collapse inspector" : "Expand inspector"}
            aria-expanded={inspectorOpen}
            onClick={() => {
              setInspectorOpen((prev) => !prev);
              if (isMobile) setSidebarOpen(false);
            }}
            className="h-8 w-8 p-0"
          >
            <PanelRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {isMobile && (sidebarOpen || inspectorOpen) ? (
          <button
            type="button"
            aria-label="Close drawer overlay"
            onClick={() => {
              setSidebarOpen(false);
              setInspectorOpen(false);
            }}
            className="fixed inset-0 z-30 bg-scrim cursor-default"
          />
        ) : null}

        {sidebarOpen ? sidebarContent : null}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-bg">
          {activeView === "conflicts" ? (
            <ConflictReviewScreen
              platform={platform}
              conflicts={conflicts}
              notes={notes}
              onResolve={handleResolveConflict}
              onBack={() => {
                setActiveView("editor");
              }}
            />
          ) : activeNoteId !== null && activeNotePath !== null ? (
            <>
              <div className="relative flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-bg px-4">
                <div className="truncate font-mono text-xs text-muted">{activeNotePath}</div>
                <div className="relative flex items-center">
                  <Button
                    tone="ghost"
                    size="sm"
                    aria-label="Note actions"
                    aria-expanded={noteMenuOpen}
                    onClick={() => {
                      setNoteMenuOpen((prev) => !prev);
                    }}
                    className="h-7 w-7 p-0"
                  >
                    <MoreVertical className="h-4 w-4" aria-hidden="true" />
                  </Button>

                  {noteMenuOpen ? (
                    <div
                      role="menu"
                      aria-label="Note menu"
                      className="absolute top-8 right-0 z-40 flex w-60 flex-col gap-1.5 rounded-lg border border-border bg-surface p-2 shadow-modal"
                    >
                      <div className="flex items-center justify-between px-1 py-0.5">
                        <span className="text-[11px] font-medium text-muted">Mode</span>
                        <ModeToggle
                          mode={editorMode}
                          onChange={(nextMode) => {
                            store.getState().setEditorMode(nextMode);
                          }}
                        />
                      </div>

                      <div className="border-t border-border pt-1.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            store.getState().toggleFavorite(activeNoteId);
                            setNoteMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
                        >
                          <Star className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                          <span>{isActiveFavorite ? "Unpin favorite" : "Pin as favorite"}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            handleCopyWikilink(activeNotePath);
                            setNoteMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                          <span>Copy {formatWikilinkFromPath(activeNotePath)}</span>
                        </button>
                        <div className="px-2 py-1 text-[11px] text-muted tabular-nums">
                          Revision r{String(activeMeta?.lastSyncedRev ?? 0)}
                        </div>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setNoteMenuOpen(false);
                            openRenameDialog(activeNoteId, activeNotePath);
                          }}
                          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                          <span>Rename…</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setNoteMenuOpen(false);
                            setActiveDialog({
                              kind: "move-note",
                              noteId: activeNoteId,
                              currentPath: activeNotePath,
                            });
                          }}
                          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-text hover:bg-surface-hover cursor-pointer"
                        >
                          <FolderInput className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                          <span>Move to…</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setNoteMenuOpen(false);
                            setActiveDialog({
                              kind: "delete-note",
                              noteId: activeNoteId,
                              currentPath: activeNotePath,
                            });
                          }}
                          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-danger hover:bg-danger-subtle cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete (Tombstone)</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
                <div className="mx-auto w-full max-w-[var(--container-note)]">
                  <MarkdownEditor
                    key={activeNoteId}
                    editorRef={editorRef}
                    value={activeNoteContent}
                    mode={editorMode}
                    placeholder="Start writing Markdown…"
                    onChange={(nextValue) => {
                      void store.getState().updateNoteContent(activeNoteId, nextValue);
                    }}
                    onModeToggleShortcut={(nextMode) => {
                      store.getState().setEditorMode(nextMode);
                    }}
                    onWikilinkClick={(target) => {
                      handleWikilinkClick(target);
                    }}
                    onTagClick={handleTagClick}
                    onOutlineChange={(headings) => {
                      setOutlineState({ noteId: activeNoteId, headings });
                    }}
                    resolveWikilink={(target) => store.getState().resolveWikilink(target) !== null}
                  />
                </div>
              </div>

              {isMobile ? (mobileKeyboardBarSlot ?? null) : null}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
              <div className="flex flex-col gap-1">
                <h2 className="text-base font-semibold text-text">Select a Note</h2>
                <p className="text-xs text-text-secondary">
                  Pick a Note from the Vault sidebar, search with Ctrl+K, or create a new one.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  tone="primary"
                  onClick={() => {
                    setActiveDialog({ kind: "create-note" });
                  }}
                >
                  <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New Note</span>
                </Button>
                <Button
                  tone="secondary"
                  onClick={() => {
                    setActiveView("editor");
                    void store.getState().createDailyNote();
                  }}
                >
                  <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Daily Note</span>
                </Button>
              </div>
            </div>
          )}
        </div>

        {inspectorOpen ? inspectorContent : null}
      </div>

      {isMobile ? (
        <MobileIsland
          active={mobileIslandActive}
          hidden={imeOpen}
          hasConflict={conflicts.length > 0}
          onNavigate={handleMobileNavigate}
          onNewNote={() => {
            setActiveDialog({ kind: "create-note" });
          }}
          onDailyNote={() => {
            setActiveView("editor");
            void store.getState().createDailyNote();
          }}
          onNewFolder={() => {
            setActiveDialog({ kind: "create-folder" });
          }}
          onQuickSearch={() => {
            setQuickSearchOpen(true);
          }}
        />
      ) : null}

      <SyncStatusToast visible={syncState === "syncing"} message={syncMessage} />

      <QuickSearchModal
        open={quickSearchOpen}
        platform={platform}
        query={searchQuery}
        selectedTag={selectedTag}
        tags={tags}
        results={searchResults}
        notes={notes}
        activeNoteId={activeNoteId}
        onQueryChange={(nextQuery) => {
          store.getState().searchNotes(nextQuery);
        }}
        onTagToggle={(nextTag) => {
          store.getState().setSelectedTag(nextTag);
        }}
        onSelectNote={openNoteAndFocus}
        onCreateNote={(path) => {
          void store
            .getState()
            .createNote(path, `# ${getNoteBasename(path)}\n\n`)
            .then((res) => {
              if (res.ok) {
                setActiveView("editor");
              }
            });
        }}
        onClose={() => {
          setQuickSearchOpen(false);
        }}
      />

      <NoteDialogs
        dialog={activeDialog}
        folders={folders}
        onClose={() => {
          setActiveDialog(null);
        }}
        onCreateNote={async (path) => {
          const res = await store.getState().createNote(path, `# ${getNoteBasename(path)}\n\n`);
          if (!res.ok) return res.error.message;
          setActiveView("editor");
          return null;
        }}
        onCreateFolder={(folderPath) => {
          store.getState().createFolder(folderPath);
        }}
        onMoveNote={async (noteId, targetFolder) => {
          const res = await store.getState().moveNote(noteId, targetFolder);
          return res.ok ? null : res.error.message;
        }}
        onRenameNote={async (noteId, newPath) => {
          const res = await store.getState().renameNote(noteId, newPath);
          return res.ok ? null : res.error.message;
        }}
        onDeleteNote={async (noteId) => {
          const res = await store.getState().deleteNote(noteId);
          return res.ok ? null : res.error.message;
        }}
      />
    </div>
  );
};
