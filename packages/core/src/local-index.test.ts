import { describe, expect, it } from "vite-plus/test";

import { LocalIndex, rewriteWikilinksForRename } from "./local-index.ts";

describe("LocalIndex", () => {
  it("tracks backlinks, outgoing links, tags, and resolves wikilinks", () => {
    const index = new LocalIndex();

    index.upsert({
      noteId: "n1",
      path: "projects/roadmap.md",
      content: [
        "---",
        "tags: [planning, q4]",
        "---",
        "# Roadmap",
        "Linked to [[Alpha|the alpha]] and [[notes/beta#Specs]] plus #strategy.",
      ].join("\n"),
    });
    index.upsert({
      noteId: "n2",
      path: "alpha.md",
      content: "Details for [[projects/roadmap]] #planning",
    });
    index.upsert({
      noteId: "n3",
      path: "notes/beta.md",
      content: "Spec details with #backend",
    });

    expect(index.resolveWikilink("Alpha")).toBe("n2");
    expect(index.resolveWikilink("notes/beta.md#Specs|B")).toBe("n3");
    expect(index.resolveWikilink("beta")).toBe("n3");
    expect(index.resolveWikilink("missing/page")).toBeNull();
    expect(index.resolveWikilink("")).toBeNull();

    expect(index.getOutgoingLinks("n1").map((link) => link.normalizedKey)).toEqual([
      "alpha",
      "notes/beta",
    ]);
    expect(index.getOutgoingLinks("unknown")).toEqual([]);

    const alphaBacklinks = index.getBacklinks("alpha.md");
    expect(alphaBacklinks).toHaveLength(1);
    expect(alphaBacklinks[0]).toMatchObject({
      sourceNoteId: "n1",
      sourcePath: "projects/roadmap.md",
      raw: "[[Alpha|the alpha]]",
      alias: "the alpha",
    });

    const betaBacklinks = index.getBacklinks("notes/beta.md");
    expect(betaBacklinks).toHaveLength(1);
    expect(betaBacklinks[0]).toMatchObject({
      sourceNoteId: "n1",
      section: "Specs",
    });

    expect(index.getTags()).toEqual([
      { tag: "planning", count: 2 },
      { tag: "backend", count: 1 },
      { tag: "q4", count: 1 },
      { tag: "strategy", count: 1 },
    ]);
    expect(index.getNotesByTag("#PLANNING")).toEqual(["n1", "n2"]);
    expect(index.getNotesByTag("nonexistent")).toEqual([]);
    expect(index.getNotesByTag("   ")).toEqual([]);
  });

  it("supports incremental upsert and clean removal without stale reverse entries", () => {
    const index = new LocalIndex();

    index.upsert({
      noteId: "n1",
      path: "hub.md",
      content: "Old text referencing [[target]] #oldtag",
    });
    index.upsert({
      noteId: "n2",
      path: "target.md",
      content: "Target body",
    });

    expect(index.getBacklinks("target.md")).toHaveLength(1);
    expect(index.getNotesByTag("oldtag")).toEqual(["n1"]);

    index.upsert({
      noteId: "n1",
      path: "hub.md",
      content: "New text #newtag",
    });

    expect(index.getBacklinks("target.md")).toEqual([]);
    expect(index.backlinks.size).toBe(0);
    expect(index.getNotesByTag("oldtag")).toEqual([]);
    expect(index.tagIndex.has("oldtag")).toBe(false);
    expect(index.getNotesByTag("newtag")).toEqual(["n1"]);

    index.remove("n1");
    expect(index.tagIndex.size).toBe(0);
    expect(index.search("new")).toEqual([]);
    // Removing a missing note is a safe no-op.
    index.remove("n1");
  });

  it("resolves ambiguous basenames deterministically by path", () => {
    const index = new LocalIndex();
    index.upsert({ noteId: "n2", path: "z/index.md", content: "Second" });
    index.upsert({ noteId: "n1", path: "a/index.md", content: "First" });

    expect(index.resolveWikilink("index")).toBe("n1");
    expect(index.resolveWikilink("z/index")).toBe("n2");
  });

  it("ranks title matches above body matches and filters by tag and limit", () => {
    const index = new LocalIndex();
    index.upsert({
      noteId: "n1",
      path: "notes/architecture.md",
      content: "General overview of the system #eng",
    });
    index.upsert({
      noteId: "n2",
      path: "notes/meeting.md",
      content: "Discussed architecture decisions for Q4 #eng",
    });
    index.upsert({
      noteId: "n3",
      path: "notes/personal.md",
      content: "Home architecture sketch #home",
    });

    const all = index.search("arch");
    expect(all.map((entry) => entry.noteId)).toEqual(["n1", "n2", "n3"]);
    expect(all[0]?.titleMatched).toBe(true);
    expect(all[1]?.bodyMatched).toBe(true);

    const engOnly = index.search("architecture", { tag: "eng" });
    expect(engOnly.map((entry) => entry.noteId)).toEqual(["n1", "n2"]);

    const limited = index.search("arch", { limit: 1 });
    expect(limited).toHaveLength(1);
    expect(limited[0]?.noteId).toBe("n1");

    expect(index.search("arch", { limit: 0 })).toEqual([]);
    expect(index.search("", { tag: "eng" }).map((entry) => entry.noteId)).toEqual(["n1", "n2"]);
    expect(index.search("")).toEqual([]);
    expect(index.search("arch", { tag: "missing" })).toEqual([]);
    expect(index.search("arch", { tag: "  " })).toEqual([]);
    expect(index.search("architecture decisions").map((entry) => entry.noteId)).toEqual(["n2"]);
  });
});

describe("rewriteWikilinksForRename", () => {
  it("updates matching wikilinks preserving aliases/sections and ignoring code", () => {
    const content = [
      "Same folder: [[alpha]], [[alpha|Alias]], [[alpha#Sec|Sec Alias]], [[notes/alpha.md#Top]].",
      "Keep code untouched: `[[alpha]]`",
      "```md",
      "[[alpha]] and [[notes/alpha|Nope]]",
      "```",
      "Unrelated: [[beta]].",
    ].join("\n");

    const sameDir = rewriteWikilinksForRename(content, "notes/alpha.md", "notes/alpha-v2.md");
    expect(sameDir).toContain(
      "Same folder: [[alpha-v2]], [[alpha-v2|Alias]], [[alpha-v2#Sec|Sec Alias]], [[notes/alpha-v2#Top]].",
    );
    expect(sameDir).toContain("`[[alpha]]`");
    expect(sameDir).toContain("[[alpha]] and [[notes/alpha|Nope]]");
    expect(sameDir).toContain("Unrelated: [[beta]].");

    const crossDir = rewriteWikilinksForRename(content, "notes/alpha.md", "archive/alpha-v2.md");
    expect(crossDir).toContain(
      "Same folder: [[archive/alpha-v2]], [[archive/alpha-v2|Alias]], [[archive/alpha-v2#Sec|Sec Alias]], [[archive/alpha-v2#Top]].",
    );

    expect(rewriteWikilinksForRename(content, "notes/alpha.md", "notes/alpha.md")).toBe(content);
    expect(rewriteWikilinksForRename("No links here", "a.md", "b.md")).toBe("No links here");
    expect(rewriteWikilinksForRename("[[other]]", "a.md", "b.md")).toBe("[[other]]");
  });
});
