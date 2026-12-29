import { describe, expect, it } from "vitest";
import { compareBlocks, countHiddenChanges, showChanges } from "../src/changes";
import { changedShare } from "../src/share";
import { renderMarkdown } from "../src/markdown";

const url = "https://github.com/o/r/blob/sha/a.md";
const render = (source: string, side: "base" | "head") =>
  renderMarkdown(source, {
    side,
    linkBase: url,
    imageBase: url,
    repoRoot: { link: url, image: url },
    proxiedImages: new Map(),
  });

function compare(before: string, after: string) {
  const base = render(before, "base");
  const head = render(after, "head");
  const hidden = countHiddenChanges(before, after, base.blocks, head.blocks);
  const types = compareBlocks(base.blocks, head.blocks)
    .map((change) => change.type)
    .filter((type) => type !== "same");
  const elements = showChanges(head, base);
  const host = document.createElement("div");
  host.append(head.content);
  return { host, hidden, types, elements, base };
}

describe("changedShare", () => {
  it("counts an edited line once and ignores blank lines", () => {
    expect(changedShare("a\n\nb\nc\nd", "a\nb\n\n\nc\nD\n")).toBe(0.25);
  });

  it("counts removed lines", () => {
    expect(changedShare("a\nb\nc\nd", "a\nb")).toBe(0.5);
  });

  it("takes new and removed files as fully changed", () => {
    expect(changedShare(null, "a")).toBe(1);
    expect(changedShare("a", null)).toBe(1);
    expect(changedShare("", "")).toBe(0);
  });
});

describe("showChanges", () => {
  it("marks nothing when the text is the same", () => {
    expect(compare("# A\n\ntext", "# A\n\ntext").types).toEqual([]);
  });

  it("marks changed words inside inline formatting", () => {
    const { host, types } = compare("The **quick brown** fox", "The **quick red** fox");
    expect(types).toEqual(["edited"]);
    expect(host.querySelector("strong .word-removed")!.textContent).toBe("brown");
    expect(host.querySelector("strong .word-added")!.textContent).toBe("red");
    expect(host.textContent!.trim()).toBe("The quick brownred fox");
  });

  it("puts removed rows, items and code lines back in place", () => {
    const { host } = compare(
      "| h |\n|---|\n| a |\n| b |\n| c |\n\n- x\n- y\n- z\n\n```\n1\n2\n3\n```",
      "| h |\n|---|\n| a |\n| c |\n\n- x\n- z\n\n```\n1\n3\n```",
    );
    expect([...host.querySelectorAll("tbody tr")].map((tr) => tr.className)).toEqual(["", "removed", ""]);
    expect([...host.querySelectorAll("li")].map((li) => li.className)).toEqual(["", "removed", ""]);
    expect([...host.querySelectorAll(".line")].map((line) => line.className)).toEqual(["line", "line removed", "line"]);
  });

  it("keeps the order of removed blocks of different kinds", () => {
    const { host } = compare("start\n\n## Gone\n\nold words\n\n- item\n\nend", "start\n\nend");
    expect([...host.children].map((element) => element.textContent)).toEqual([
      "start", "Gone", "old words", "item", "end",
    ]);
  });

  it("keeps removed text out of a new quote before it", () => {
    const { host } = compare("start\n\ngone text", "start\n\n> quote");
    expect(host.querySelector("blockquote .removed")).toBeNull();
    expect(host.lastElementChild!.className).toBe("removed");
  });

  it("shows blocks removed from the top first", () => {
    const { host } = compare("gone\n\nstays", "stays");
    expect(host.firstElementChild!.className).toBe("removed");
  });

  it("shows a removed parent item without its nested items", () => {
    const { host } = compare("- a\n- parent\n  - child\n", "- a\n- child\n");
    expect(host.querySelector("li.removed")!.textContent!.trim()).toBe("parent");
  });
});

it("finds an element for every block of the old version", () => {
  const { host, base, elements } = compare("same\n\nold words here\n\ngone", "same\n\nnew words here");
  const found = base.blocks.map((block) => elements.get(block.id)!);
  expect(found.map((element) => element.className)).toEqual(["", "edited", "removed"]);
  expect(found.every((element) => host.contains(element))).toBe(true);
});

describe("countHiddenChanges", () => {
  it("counts changed lines that render to nothing", () => {
    expect(compare("[a]\n\n[a]: https://x.test/1", "[a]\n\n[a]: https://x.test/2").hidden).toBe(2);
    expect(compare("text", "text\n\n<!-- secret -->").hidden).toBe(1);
  });

  it("ignores an unchanged last line that is no longer the last", () => {
    const code = "```js\na\n```";
    expect(compare(code, `${code}\n\n> [!TIP]\n> text`).hidden).toBe(0);
  });

  it("ignores visible changes and table delimiters", () => {
    expect(compare("| a |\n|---|\n| 1 |", "| a |\n|:-----|\n| 2 |").hidden).toBe(0);
  });
});
