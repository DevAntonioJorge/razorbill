# Glossary

Canonical domain vocabulary for **razorbill**. Use these terms in PRDs, specs, ADRs, tickets, tests, and domain code.

## Vault

A single collection of **Notes** organized in a folder hierarchy owned by the user. It is the unit synchronized across all **Devices**.

_Avoid:_ workspace, repository, notebook, space.

## Note

A plain-text Markdown document (`.md`) inside a **Vault**, stably identified regardless of renames or moves performed within the app. It is the source of truth for user content.

_Avoid:_ page, file (when referring to the domain concept), document, card, entry.

## Revision

An immutable, sequential version of a **Note** recorded on the sync server after an accepted change. It serves as the basis for conflict detection and incremental synchronization across **Devices**.

_Avoid:_ commit, version (when referring to the sequential server record), snapshot.

## Base Snapshot

The last confirmed content of a **Note** that a **Device** synchronized with the server at a given **Revision**. It is the common reference used to compute local and remote changes in a three-way merge.

_Avoid:_ ancestor, checkpoint, previous state, diff base.

## Conflict Copy

A new **Note** generated automatically when concurrent changes on two **Devices** cannot be merged safely without risk of data loss. It preserves the entire divergent version for manual review by the user.

_Avoid:_ duplicate, branch, fork, error file.

## Tombstone

A persistent record marking the logical deletion of a **Note** so offline **Devices** recognize the removal when syncing again, preventing the note from being accidentally recreated.

_Avoid:_ soft delete flag (in product vocabulary), trash, dead record.

## Device

A client installation of the app (desktop or Android) authorized to sync a **Vault** with the self-hosted server. It maintains its own local copy of the **Notes** and an independent sync cursor.

_Avoid:_ node, peer, session, client (when referring to the registered installation).

## Device Token

A unique, revocable credential associated with a single **Device** to authenticate it with the sync server without exposing or sharing the credential of other devices.

_Avoid:_ global API key, password, session cookie.

## Wikilink

An internal reference between **Notes** written directly in Markdown text (in the format `[[Target]]`). It connects the **Vault** in a navigable way and must stay coherent when the target note is renamed inside the app.

_Avoid:_ hyperlink (for internal links), tag, mention, anchor.

## Backlink

An inverse reference derived automatically by the local index indicating which **Notes** contain a **Wikilink** pointing to the current **Note**.

_Avoid:_ incoming link, reverse reference, citation.

## Tag

A free-form label associated with a **Note** (in the Markdown body or in frontmatter metadata) used for grouping and cross-cutting search outside the folder hierarchy.

_Avoid:_ category, virtual folder, label, hashtag (as a domain term).
