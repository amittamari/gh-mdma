import { expect, it } from "vitest";
import { renderMarkdown } from "../src/markdown";
import { lineRanges, quote, selectedLines, suggestion } from "../src/text";

const url = "https://github.com/o/r/blob/sha/a.md";

function setUp(source: string) {
  const { content, blocks } = renderMarkdown(source, {
    side: "head",
    linkBase: url,
    imageBase: url,
    repoRoot: { link: url, image: url },
    proxiedImages: new Map(),
  });
  const host = document.createElement("div");
  host.append(content);
  const parts = blocks.map((block) => ({
    block,
    element: host.querySelector(`[data-mdma="${block.id}"]`)!,
  }));
  return { host, parts };
}

/** Selects from the start of one text to the end of another. */
function select(host: Element, from: string, to: string) {
  const range = document.createRange();
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let isStarted = false;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!isStarted && node.data.includes(from)) {
      range.setStart(node, node.data.indexOf(from));
      isStarted = true;
    }
    if (isStarted && node.data.includes(to)) {
      range.setEnd(node, node.data.indexOf(to) + to.length);
      return range;
    }
  }
  throw new Error("Text not found");
}

it("splits a paragraph into its source lines", () => {
  const { parts } = setUp("one **two\nthree** four\nfive");
  const lines = lineRanges(parts[0]!.element, parts[0]!.block);
  expect(lines.map(({ start, range }) => [start, range.toString()])).toEqual([
    [1, "one two"],
    [2, "three four"],
    [3, "five"],
  ]);
});

it("splits an item without its nested items", () => {
  const { parts } = setUp("- one\n  two\n  - nested");
  const lines = lineRanges(parts[0]!.element, parts[0]!.block);
  expect(lines.map(({ start, range }) => [start, range.toString().trim()])).toEqual([
    [1, "one"],
    [2, expect.stringMatching(/^two/)],
  ]);
});

it("keeps a paragraph whole when its lines can't be told apart", () => {
  const { parts } = setUp("a `code\nspan` b\nc");
  expect(lineRanges(parts[0]!.element, parts[0]!.block)).toMatchObject([{ start: 1, end: 3 }]);
});

it("finds the selected lines", () => {
  const { host, parts } = setUp("one\ntwo\nthree\nfour");
  const { element, block } = parts[0]!;
  expect(selectedLines(select(host, "two", "thr"), element, block)).toEqual({ start: 2, end: 3 });
  expect(selectedLines(select(host, "two", "two"), element, block)).toEqual({ start: 2, end: 2 });
});

it("quotes part of a paragraph, keeping code and escaping tags", () => {
  const { host, parts } = setUp("Use `map<T>` with \\<T> here");
  expect(quote(select(host, "se ", "here"), parts)).toBe("> se `map<T>` with \\<T> here");
});

it("quotes blocks of different kinds", () => {
  const { host, parts } = setUp(
    "Intro\n\n- a\n- b\n\n```js\nlet x;\n\n  y();\n```\n\n| h | i |\n|---|---|\n| 1 | 2 |",
  );
  expect(quote(select(host, "tro", "2"), parts)).toBe(
    [
      "> tro", ">", "> - a", "> - b", ">", "> ```", "> let x;", ">", ">   y();", "> ```", ">",
      "> h | i\\", "> 1 | 2",
    ].join("\n"),
  );
});

it("suggests source lines as they are, ready to type after them", () => {
  const { text, caret } = suggestion(["  - **a**", "", "    b  "]);
  expect(text).toBe("```suggestion\n  - **a**\n\n    b  \n```\n");
  expect(text.slice(0, caret)).toBe("```suggestion\n  - **a**\n\n    b  ");
});

it("fences a suggestion with more backticks than it holds", () => {
  expect(suggestion(["````md", "```", "````"]).text).toBe(
    "`````suggestion\n````md\n```\n````\n`````\n",
  );
});
