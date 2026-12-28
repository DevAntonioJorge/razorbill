import { getNoteDirectory } from "@razorbill/core";
import type { NoteId, RelativeNotePath } from "@razorbill/protocol";
import { AlertTriangle, FilePlus2, Folder, FolderInput, FolderPlus, Pencil, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../components/Button.tsx";
import { InputField } from "../components/InputField.tsx";
import { cn } from "../lib/cn.ts";
import { normalizeNoteFilename } from "./line-diff.ts";

export type NoteDialogState =
  | { readonly kind: "create-note"; readonly defaultFolder?: string | undefined }
  | { readonly kind: "create-folder"; readonly defaultParent?: string | undefined }
  | {
      readonly kind: "move-note";
      readonly noteId: NoteId;
      readonly currentPath: RelativeNotePath;
    }
  | {
      readonly kind: "rename-note";
      readonly noteId: NoteId;
      readonly currentPath: RelativeNotePath;
      readonly wikilinkCount: number;
    }
  | {
      readonly kind: "delete-note";
      readonly noteId: NoteId;
      readonly currentPath: RelativeNotePath;
    };

export interface NoteDialogsProps {
  readonly dialog: NoteDialogState | null;
  readonly folders: readonly string[];
  readonly onClose: () => void;
  readonly onCreateNote: (path: RelativeNotePath) => Promise<string | null> | string | null;
  readonly onCreateFolder: (folderPath: string) => void;
  readonly onMoveNote: (
    noteId: NoteId,
    targetFolder: string,
  ) => Promise<string | null> | string | null;
  readonly onRenameNote: (
    noteId: NoteId,
    newPath: RelativeNotePath,
  ) => Promise<string | null> | string | null;
  readonly onDeleteNote: (noteId: NoteId) => Promise<string | null> | string | null;
}

interface DialogFrameProps {
  readonly title: string;
  readonly icon: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

const DialogFrame = ({ title, icon, onClose, children }: DialogFrameProps) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center p-4 font-ui"
    onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }}
  >
    <button
      type="button"
      aria-label="Close dialog backdrop"
      onClick={onClose}
      className="fixed inset-0 bg-scrim cursor-default"
    />
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="relative z-10 w-full max-w-md rounded-lg border border-border bg-surface p-5 text-text shadow-modal"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-muted">{icon}</span>
          <h2 className="text-[15px] font-semibold text-text">{title}</h2>
        </div>
        <Button
          tone="ghost"
          size="sm"
          aria-label="Close dialog"
          onClick={onClose}
          className="h-7 w-7 p-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {children}
    </div>
  </div>
);

const CreateNoteDialog = ({
  defaultFolder,
  folders,
  onClose,
  onCreateNote,
}: {
  readonly defaultFolder?: string | undefined;
  readonly folders: readonly string[];
  readonly onClose: () => void;
  readonly onCreateNote: NoteDialogsProps["onCreateNote"];
}) => {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState(defaultFolder ?? "");
  const [error, setError] = useState<string | undefined>(undefined);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Enter a Note title or relative path.");
      return;
    }
    const targetPath = normalizeNoteFilename(name, folder);
    const resultError = await onCreateNote(targetPath);
    if (resultError) {
      setError(resultError);
      return;
    }
    onClose();
  };

  return (
    <DialogFrame
      title="New Note"
      icon={<FilePlus2 className="h-4 w-4" aria-hidden="true" />}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <InputField
          id="dialog-new-note-name"
          label="Note title or path"
          mono
          value={name}
          onChange={(next) => {
            setName(next);
            if (error) setError(undefined);
          }}
          placeholder="Architecture Notes"
          hint="The .md extension is added automatically."
          error={error}
        />

        {folders.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="dialog-new-note-folder"
              className="font-ui text-xs font-medium text-text-secondary"
            >
              Folder
            </label>
            <select
              id="dialog-new-note-folder"
              value={folder}
              onChange={(event) => {
                setFolder(event.target.value);
              }}
              className="h-9 rounded-md border border-border bg-surface px-2.5 font-mono text-[13px] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <option value="">Vault root</option>
              {folders.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button tone="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" tone="primary">
            Create Note
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
};

const CreateFolderDialog = ({
  defaultParent,
  onClose,
  onCreateFolder,
}: {
  readonly defaultParent?: string | undefined;
  readonly onClose: () => void;
  readonly onCreateFolder: (folderPath: string) => void;
}) => {
  const [folderPath, setFolderPath] = useState(defaultParent ? `${defaultParent}/` : "");
  const [error, setError] = useState<string | undefined>(undefined);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = folderPath.trim().replace(/^\/+|\/+$/g, "");
    if (cleaned.length === 0) {
      setError("Enter a folder name.");
      return;
    }
    if (cleaned.split("/").some((segment) => segment === "..")) {
      setError("Folder path cannot escape the Vault.");
      return;
    }
    onCreateFolder(cleaned);
    onClose();
  };

  return (
    <DialogFrame
      title="New Folder"
      icon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <InputField
          id="dialog-new-folder-path"
          label="Folder path"
          mono
          value={folderPath}
          onChange={(next) => {
            setFolderPath(next);
            if (error) setError(undefined);
          }}
          placeholder="projects/q1"
          error={error}
        />

        <div className="flex justify-end gap-2">
          <Button tone="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" tone="primary">
            Create Folder
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
};

const MoveNoteDialog = ({
  noteId,
  currentPath,
  folders,
  onClose,
  onMoveNote,
}: {
  readonly noteId: NoteId;
  readonly currentPath: RelativeNotePath;
  readonly folders: readonly string[];
  readonly onClose: () => void;
  readonly onMoveNote: NoteDialogsProps["onMoveNote"];
}) => {
  const currentDir = getNoteDirectory(currentPath);
  const [targetFolder, setTargetFolder] = useState(currentDir);
  const [error, setError] = useState<string | undefined>(undefined);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const resultError = await onMoveNote(noteId, targetFolder.trim());
    if (resultError) {
      setError(resultError);
      return;
    }
    onClose();
  };

  const folderOptions = ["", ...folders];

  return (
    <DialogFrame
      title="Move Note"
      icon={<FolderInput className="h-4 w-4" aria-hidden="true" />}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <p className="text-xs text-text-secondary">
          Moving <span className="font-mono text-text">{currentPath}</span>
        </p>

        <div
          role="listbox"
          aria-label="Destination folder"
          className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-surface-alt p-1.5"
        >
          {folderOptions.map((option) => {
            const label = option.length === 0 ? "Vault root" : option;
            const isSelected = targetFolder === option;
            return (
              <button
                key={option || "__root__"}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  setTargetFolder(option);
                  if (error) setError(undefined);
                }}
                className={cn(
                  "flex items-center gap-2 rounded-sm px-2.5 py-1.5 text-left font-mono text-xs transition-colors cursor-pointer",
                  isSelected
                    ? "bg-accent text-on-accent"
                    : "text-text-secondary hover:bg-surface-hover hover:text-text",
                )}
              >
                <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        <InputField
          id="dialog-move-custom-folder"
          label="Or type a destination folder"
          mono
          value={targetFolder}
          onChange={(next) => {
            setTargetFolder(next);
            if (error) setError(undefined);
          }}
          placeholder="archive/2026"
          error={error}
        />

        <div className="flex justify-end gap-2">
          <Button tone="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" tone="primary">
            Move Note
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
};

const RenameNoteDialog = ({
  noteId,
  currentPath,
  wikilinkCount,
  onClose,
  onRenameNote,
}: {
  readonly noteId: NoteId;
  readonly currentPath: RelativeNotePath;
  readonly wikilinkCount: number;
  readonly onClose: () => void;
  readonly onRenameNote: NoteDialogsProps["onRenameNote"];
}) => {
  const [nextPath, setNextPath] = useState(currentPath);
  const [error, setError] = useState<string | undefined>(undefined);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (nextPath.trim().length === 0) {
      setError("Enter a new Note path.");
      return;
    }
    const normalized = normalizeNoteFilename(nextPath);
    const resultError = await onRenameNote(noteId, normalized);
    if (resultError) {
      setError(resultError);
      return;
    }
    onClose();
  };

  return (
    <DialogFrame
      title="Rename Note"
      icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <InputField
          id="dialog-rename-path"
          label="New path"
          mono
          value={nextPath}
          onChange={(next) => {
            setNextPath(next);
            if (error) setError(undefined);
          }}
          hint={`Current path: ${currentPath}`}
          error={error}
        />

        <div
          role="status"
          className="rounded-md border border-border bg-accent-subtle px-3 py-2.5 text-xs text-text-secondary"
        >
          <span className="font-semibold text-text tabular-nums">{String(wikilinkCount)}</span>{" "}
          {wikilinkCount === 1 ? "Wikilink" : "Wikilinks"} will be updated automatically across your
          Vault.
        </div>

        <div className="flex justify-end gap-2">
          <Button tone="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" tone="primary">
            Rename &amp; Update Links
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
};

const DeleteNoteDialog = ({
  noteId,
  currentPath,
  onClose,
  onDeleteNote,
}: {
  readonly noteId: NoteId;
  readonly currentPath: RelativeNotePath;
  readonly onClose: () => void;
  readonly onDeleteNote: NoteDialogsProps["onDeleteNote"];
}) => {
  const [error, setError] = useState<string | undefined>(undefined);

  const handleConfirm = async () => {
    const resultError = await onDeleteNote(noteId);
    if (resultError) {
      setError(resultError);
      return;
    }
    onClose();
  };

  return (
    <DialogFrame
      title="Delete Note"
      icon={<AlertTriangle className="h-4 w-4 text-danger" aria-hidden="true" />}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <p className="text-[13px] leading-relaxed text-text-secondary">
          Delete <span className="font-mono font-medium text-text">{currentPath}</span> from this
          Vault?
        </p>

        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-subtle px-3 py-2.5 text-xs leading-relaxed text-danger"
        >
          A persistent <strong>Tombstone</strong> will be recorded so other Devices remove this Note
          on the next sync and do not accidentally recreate it.
        </div>

        {error ? <p className="text-xs text-danger">{error}</p> : null}

        <div className="flex justify-end gap-2">
          <Button tone="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            tone="danger"
            onClick={() => {
              void handleConfirm();
            }}
          >
            Delete Note
          </Button>
        </div>
      </div>
    </DialogFrame>
  );
};

export const NoteDialogs = ({
  dialog,
  folders,
  onClose,
  onCreateNote,
  onCreateFolder,
  onMoveNote,
  onRenameNote,
  onDeleteNote,
}: NoteDialogsProps) => {
  if (!dialog) {
    return null;
  }

  switch (dialog.kind) {
    case "create-note":
      return (
        <CreateNoteDialog
          key={`create-note:${dialog.defaultFolder ?? ""}`}
          defaultFolder={dialog.defaultFolder}
          folders={folders}
          onClose={onClose}
          onCreateNote={onCreateNote}
        />
      );
    case "create-folder":
      return (
        <CreateFolderDialog
          key={`create-folder:${dialog.defaultParent ?? ""}`}
          defaultParent={dialog.defaultParent}
          onClose={onClose}
          onCreateFolder={onCreateFolder}
        />
      );
    case "move-note":
      return (
        <MoveNoteDialog
          key={`move-note:${dialog.noteId}`}
          noteId={dialog.noteId}
          currentPath={dialog.currentPath}
          folders={folders}
          onClose={onClose}
          onMoveNote={onMoveNote}
        />
      );
    case "rename-note":
      return (
        <RenameNoteDialog
          key={`rename-note:${dialog.noteId}:${dialog.currentPath}`}
          noteId={dialog.noteId}
          currentPath={dialog.currentPath}
          wikilinkCount={dialog.wikilinkCount}
          onClose={onClose}
          onRenameNote={onRenameNote}
        />
      );
    case "delete-note":
      return (
        <DeleteNoteDialog
          key={`delete-note:${dialog.noteId}`}
          noteId={dialog.noteId}
          currentPath={dialog.currentPath}
          onClose={onClose}
          onDeleteNote={onDeleteNote}
        />
      );
    default:
      return null;
  }
};
