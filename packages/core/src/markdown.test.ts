import { describe, expect, it } from "vite-plus/test";

import { normalizeTag, parseMarkdown } from "./markdown.ts";

describe("markdown parser", () => {
  it("normalizes tags consistently", () => {
    expect(normalizeTag("  ##Project/Alpha- ")).toBe("project/alpha");
    expect(normalizeTag('"quoted-tag"')).toBe("quoted-tag");
    expect(normalizeTag("   ###  ")).toBeNull();
  });

  it("extracts frontmatter tags from inline array, comma-separated, and YAML list syntax", () => {
    const arrayDoc = [
      "---",
      'tags: [Work, "#planning", "design/v1"]',
      "title: Roadmap",
      "---",
      "Body #InlineTag",
    ].join("\n");
    expect(parseMarkdown(arrayDoc).tags).toEqual(["design/v1", "inlinetag", "planning", "work"]);

    const listDoc = [
      "---",
      "tags:",
      "  - Alpha # comment",
      "  - beta",
      "",
      "  # standalone comment",
      "  - #Gamma",
      "author: dev",
      "---",
      "Hello",
    ].join("\n");
    expect(parseMarkdown(listDoc).tags).toEqual(["alpha", "beta", "gamma"]);

    const csvDoc = ["---", "tags: one, two, three", "---", "Text"].join("\n");
    expect(parseMarkdown(csvDoc).tags).toEqual(["one", "three", "two"]);

    const hashArrayDoc = ["---", "tags: [#work, #personal] # trailing comment", "---", "Body"].join(
      "\n",
    );
    expect(parseMarkdown(hashArrayDoc).tags).toEqual(["personal", "work"]);

    const singleHashDoc = ["---", "tags: #work # trailing comment", "---", "Body"].join("\n");
    expect(parseMarkdown(singleHashDoc).tags).toEqual(["work"]);

    const hashListDoc = [
      "---",
      "tags:",
      "  - #work",
      "  - #personal # comment",
      "---",
      "Body",
    ].join("\n");
    expect(parseMarkdown(hashListDoc).tags).toEqual(["personal", "work"]);
  });

  it("ignores unterminated frontmatter", () => {
    const doc = ["---", "tags: [should-not-parse]", "Body #real"].join("\n");
    const parsed = parseMarkdown(doc);
    expect(parsed.frontmatterEnd).toBe(0);
    expect(parsed.tags).toEqual(["real"]);
  });

  it("ignores fenced code blocks (backtick and tilde) and inline code spans", () => {
    const doc = [
      "# Top Heading",
      "",
      "Use `[[InlineCodeLink]]` and `#inlineCodeTag` safely.",
      "Double ticks ``code with ` tick [[AlsoIgnored]] #nope`` then [[RealLink]].",
      "",
      "````markdown",
      "# Fake Heading",
      "```",
      "[[StillInsideFence]] #stillIgnored",
      "```",
      "````",
      "",
      "~~~ts",
      "const s = '[[TildeIgnored]] #tildeTag';",
      "~~~",
      "",
      "Unmatched backtick ` stays literal before [[AfterUnmatched]] and #visible.",
      "Visit https://example.com#anchor and C# and #123 and foo#bar.",
      "[[Target#SectionTag]] should not emit that section as a tag.",
    ].join("\n");

    const parsed = parseMarkdown(doc);
    expect(parsed.headings).toEqual([{ level: 1, text: "Top Heading", start: 0, end: 13 }]);
    expect(parsed.wikilinks.map((link) => link.normalizedKey)).toEqual([
      "reallink",
      "afterunmatched",
      "target",
    ]);
    expect(parsed.tags).toEqual(["visible"]);
  });

  it("extracts single-line wikilinks with alias, folder path, section, and exact offsets", () => {
    const doc = [
      "See [[Alpha]], [[Beta|Display]], [[Folder/Gamma.md#Intro]], and [[Dir/Delta#Part 2|Alias 2]].",
      "Ignore multi-line [[First",
      "Second]] and empty [[]] or [[#SelfOnly]].",
    ].join("\n");

    const parsed = parseMarkdown(doc);
    expect(parsed.wikilinks).toHaveLength(4);
    expect(parsed.wikilinks[0]).toMatchObject({
      raw: "[[Alpha]]",
      target: "Alpha",
      normalizedKey: "alpha",
    });
    expect(parsed.wikilinks[1]).toMatchObject({
      raw: "[[Beta|Display]]",
      target: "Beta",
      normalizedKey: "beta",
      alias: "Display",
    });
    expect(parsed.wikilinks[2]).toMatchObject({
      raw: "[[Folder/Gamma.md#Intro]]",
      target: "Folder/Gamma.md",
      normalizedKey: "folder/gamma",
      section: "Intro",
    });
    expect(parsed.wikilinks[3]).toMatchObject({
      raw: "[[Dir/Delta#Part 2|Alias 2]]",
      target: "Dir/Delta",
      normalizedKey: "dir/delta",
      section: "Part 2",
      alias: "Alias 2",
    });

    for (const link of parsed.wikilinks) {
      expect(doc.slice(link.start, link.end)).toBe(link.raw);
    }
  });

  it("excludes '[' from wikilink targets so malformed nested brackets match the inner link", () => {
    const doc = "Malformed [[foo [[bar]] here.";
    const parsed = parseMarkdown(doc);
    expect(parsed.wikilinks).toHaveLength(1);
    expect(parsed.wikilinks[0]).toMatchObject({
      raw: "[[bar]]",
      target: "bar",
      normalizedKey: "bar",
    });
    expect(doc.slice(parsed.wikilinks[0]?.start, parsed.wikilinks[0]?.end)).toBe("[[bar]]");
  });
});
