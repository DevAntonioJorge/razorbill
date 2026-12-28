import { describe, expect, it } from "vite-plus/test";

import { threeWayMerge } from "./three-way-merge.ts";

describe("threeWayMerge", () => {
  it("handles fast paths when one or both sides match", () => {
    expect(threeWayMerge("a\nb\n", "a\nb\n", "a\nb\n")).toEqual({ ok: true, merged: "a\nb\n" });
    expect(threeWayMerge("a\nb\n", "x\nb\n", "x\nb\n")).toEqual({ ok: true, merged: "x\nb\n" });
    expect(threeWayMerge("a\nb\n", "a\nb\n", "a\nc\n")).toEqual({ ok: true, merged: "a\nc\n" });
    expect(threeWayMerge("a\nb\n", "x\nb\n", "a\nb\n")).toEqual({ ok: true, merged: "x\nb\n" });
  });

  it("cleanly merges non-overlapping edits in different paragraphs", () => {
    const base = [
      "# Title",
      "",
      "Paragraph one.",
      "",
      "Paragraph two.",
      "",
      "Paragraph three.",
      "",
    ].join("\n");
    const local = [
      "# Title",
      "",
      "Paragraph one (edited locally).",
      "",
      "Paragraph two.",
      "",
      "Paragraph three.",
      "",
    ].join("\n");
    const remote = [
      "# Title",
      "",
      "Paragraph one.",
      "",
      "Paragraph two.",
      "",
      "Paragraph three (edited remotely).",
      "",
    ].join("\n");

    const result = threeWayMerge(base, local, remote);
    expect(result).toEqual({
      ok: true,
      merged: [
        "# Title",
        "",
        "Paragraph one (edited locally).",
        "",
        "Paragraph two.",
        "",
        "Paragraph three (edited remotely).",
        "",
      ].join("\n"),
    });
  });

  it("cleanly merges insertions at start and end when separated by unchanged lines", () => {
    const base = "line 1\nline 2\nline 3\n";
    const local = "header\nline 1\nline 2\nline 3\n";
    const remote = "line 1\nline 2\nline 3\nfooter\n";

    expect(threeWayMerge(base, local, remote)).toEqual({
      ok: true,
      merged: "header\nline 1\nline 2\nline 3\nfooter\n",
    });
  });

  it("handles insertions and deletions across disjoint lines", () => {
    const base = "a\nb\nc\nd\ne\n";
    const local = "a\nc\nd\ne\n"; // deleted b
    const remote = "a\nb\nc\nd\nE\nf\n"; // replaced e, added f

    expect(threeWayMerge(base, local, remote)).toEqual({
      ok: true,
      merged: "a\nc\nd\nE\nf\n",
    });
  });

  it("detects overlapping edits on the same line without dropping bytes", () => {
    const base = "line 1\nline 2\nline 3\n";
    const local = "line 1\nLOCAL\nline 3\n";
    const remote = "line 1\nREMOTE\nline 3\n";

    const result = threeWayMerge(base, local, remote);
    expect(result).toEqual({
      ok: false,
      conflicts: [
        {
          baseStart: 1,
          baseEnd: 2,
          baseText: "line 2\n",
          localText: "LOCAL\n",
          remoteText: "REMOTE\n",
        },
      ],
    });
  });

  it("detects adjacent edits on consecutive lines as conflicts", () => {
    const base = "line 1\nline 2\nline 3\n";
    const local = "LOCAL 1\nline 2\nline 3\n";
    const remote = "line 1\nREMOTE 2\nline 3\n";

    const result = threeWayMerge(base, local, remote);
    expect(result).toEqual({
      ok: false,
      conflicts: [
        {
          baseStart: 0,
          baseEnd: 2,
          baseText: "line 1\nline 2\n",
          localText: "LOCAL 1\nline 2\n",
          remoteText: "line 1\nREMOTE 2\n",
        },
      ],
    });
  });

  it("merges identical overlapping edits cleanly while flagging divergent ones", () => {
    const base = "a\nb\nc\nd\ne\n";
    const local = "a\nSAME\nc\nd\nLOCAL\n";
    const remote = "a\nSAME\nc\nd\nREMOTE\n";

    const result = threeWayMerge(base, local, remote);
    expect(result).toEqual({
      ok: false,
      conflicts: [
        {
          baseStart: 4,
          baseEnd: 5,
          baseText: "e\n",
          localText: "LOCAL\n",
          remoteText: "REMOTE\n",
        },
      ],
    });
  });

  it("handles empty files and trailing newline edge cases faithfully", () => {
    expect(threeWayMerge("", "local\n", "")).toEqual({ ok: true, merged: "local\n" });
    expect(threeWayMerge("", "", "remote")).toEqual({ ok: true, merged: "remote" });
    expect(threeWayMerge("", "local\n", "remote\n")).toEqual({
      ok: false,
      conflicts: [
        {
          baseStart: 0,
          baseEnd: 0,
          baseText: "",
          localText: "local\n",
          remoteText: "remote\n",
        },
      ],
    });

    // Trailing newline preserved when editing without trailing newline.
    const base = "alpha\nbeta\ngamma";
    const local = "ALPHA\nbeta\ngamma";
    const remote = "alpha\nbeta\ngamma\ndelta";
    expect(threeWayMerge(base, local, remote)).toEqual({
      ok: true,
      merged: "ALPHA\nbeta\ngamma\ndelta",
    });

    // Competing final-line newline vs no-newline edits conflict instead of concatenating.
    expect(threeWayMerge("a", "a\nb", "a\nc")).toEqual({
      ok: false,
      conflicts: [
        {
          baseStart: 0,
          baseEnd: 1,
          baseText: "a",
          localText: "a\nb",
          remoteText: "a\nc",
        },
      ],
    });

    // Preserves CRLF endings cleanly.
    expect(
      threeWayMerge(
        "one\r\ntwo\r\nthree\r\n",
        "ONE\r\ntwo\r\nthree\r\n",
        "one\r\ntwo\r\nTHREE\r\n",
      ),
    ).toEqual({
      ok: true,
      merged: "ONE\r\ntwo\r\nTHREE\r\n",
    });
  });

  it("safely falls back to a conflict hunk on huge divergent edits exceeding Myers limit", () => {
    const baseLines = Array.from({ length: 600 }, (_, i) => `base-${String(i)}\n`);
    const localLines = Array.from({ length: 600 }, (_, i) => `local-${String(i)}\n`);
    const remoteLines = Array.from({ length: 600 }, (_, i) => `remote-${String(i)}\n`);
    const result = threeWayMerge(baseLines.join(""), localLines.join(""), remoteLines.join(""));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.conflicts).toHaveLength(1);
      expect(result.conflicts[0]?.localText).toBe(localLines.join(""));
      expect(result.conflicts[0]?.remoteText).toBe(remoteLines.join(""));
    }
  });
});
