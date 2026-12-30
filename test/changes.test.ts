import { describe, expect, it } from "vitest";
import { compareBlocks, compareWords, countHiddenChanges, type OldVersions, showChanges } from "../src/changes";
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
  const olds: OldVersions = new Map();
  const elements = showChanges(head, base, olds);
  const host = document.createElement("div");
  host.append(head.content);
  return { host, hidden, types, elements, base, old: [...olds.values()].flat() };
}

/** The document as nested tags, with the state of changed blocks. */
function outlineOf(node: Element): string {
  const name = node.tagName.toLowerCase();
  const state = ["removed", "added", "edited"].find((name) => node.classList.contains(name));
  const label = (state ? { removed: "-", added: "+", edited: "~" }[state] : "") + name;
  const children = [...node.children].map(outlineOf).join(" ");
  return children ? `${label}(${children})` : label;
}
const shape = (host: Element) => [...host.children].map(outlineOf).join(" ");
const marked = (element: Element, name: string) =>
  [...element.querySelectorAll(`.${name}`)].map((mark) => mark.textContent);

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

describe("compareWords", () => {
  const show = (before: string, now: string) =>
    compareWords(before, now).map((p) => ("same" in p ? p.same : `[${p.del}|${p.ins}]`)).join("");

  it("takes a reworded phrase as one change", () => {
    expect(show("We start with internal teams in March.", "We start with paying customers in April."))
      .toBe("We start with [internal teams in March|paying customers in April].");
  });

  it("takes numbers and dates as a whole", () => {
    expect(show("0.1%", "0%")).toBe("[0.1%|0%]");
    expect(show("on 2026-09-22 we", "on 2026-09-09 we")).toBe("on [2026-09-22|2026-09-09] we");
  });

  it("keeps changes apart that have more text between them", () => {
    expect(show("the old cat sat on the mat for a day", "the new cat sat on the mat for a week"))
      .toBe("the [old|new] cat sat on the mat for a [day|week]");
    expect(show("on USB, which is slow. End", "on USB. End")).toBe("on USB[, which is slow|]. End");
  });
});

describe("showChanges", () => {
  it("marks nothing when the text is the same", () => {
    expect(compare("# A\n\ntext", "# A\n\ntext").types).toEqual([]);
  });

  it("marks changed words inside inline formatting", () => {
    const { host, types, old } = compare("The **quick brown** fox", "The **quick red** fox");
    expect(types).toEqual(["edited"]);
    expect(old[0]!.querySelector("strong .word-old")!.textContent).toBe("brown");
    expect(host.querySelector("strong .word-added")!.textContent).toBe("red");
    expect(host.textContent!.trim()).toBe("The quick red fox");
  });

  it("marks words removed at the end of a cell in that cell", () => {
    const head = "| a | b |\n|---|---|\n";
    const { old } = compare(
      `${head}| one two three gone | four five six lost |`,
      `${head}| one two three | four five six |`,
    );
    const cells = [...old[0]!.children];
    expect(cells.map((cell) => cell.querySelector(".word-old")?.textContent)).toEqual(["gone", "lost"]);
  });

  it("keeps the cells of a row when columns are added or removed", () => {
    const two = "| Key | Value |\n|---|---|\n| one key | 10 |";
    const four = "| Key | Value | Owner | Status |\n|---|---|---|---|\n| one key | 10 | | |";
    const added = compare(two, four);
    expect(shape(added.host)).toBe(
      "table(thead(~tr(th th th(ins) th(ins))) tbody(~tr(td td td td)))",
    );
    const removed = compare(four, two);
    expect(removed.old.map((row) => row.children.length)).toEqual([4, 4]);
    expect(marked(removed.old[0]!, "word-old")).toEqual(["Owner", "Status"]);
  });

  it("does not take changes in neighbouring cells as one", () => {
    const head = "| a | b | c |\n|---|---|---|\n";
    const { host } = compare(`${head}| same text | old | 10 |`, `${head}| same text | new | 20 |`);
    const words = [...host.querySelectorAll("tr.edited td")].map((cell) =>
      [...cell.querySelectorAll(".word-added")].map((word) => word.textContent),
    );
    expect(words).toEqual([[], ["new"], ["20"]]);
  });

  it("shows the old version of an item without its nested items", () => {
    const { old } = compare("- one two three gone\n  - nested", "- one two three\n  - nested");
    expect(old[0]!.textContent.trim()).toBe("one two three gone");
    // No empty box for code that did not change.
    const code = compare("- old words here\n  ```\n  a\n  ```", "- new words here\n  ```\n  a\n  ```");
    expect(code.old[0]!.querySelector("pre")).toBeNull();
  });

  it("shows removed blocks inside the boxes they were in", () => {
    const code = compare("1. one\n\n   ```\n   x\n   ```\n\n2. two\n", "1. one\n\n2. two\n");
    expect(shape(code.host)).toBe("ol(li(p pre(code(-span))) li(p))");
    const table = compare(
      "<details>\n<summary>S</summary>\n\nfirst\n\n| a |\n|---|\n| b |\n\nlast\n\n</details>",
      "<details>\n<summary>S</summary>\n\nfirst\n\nlast\n\n</details>",
    );
    expect(shape(table.host)).toBe("details(summary p table(thead(-tr(th)) tbody(-tr(td))) p)");
    const nested = compare("- a\n  - b\n  - c\n- d", "- a\n- d");
    expect(shape(nested.host)).toBe("ul(li(ul(-li -li)) li)");
    const first = compare("- a\n  - b\n  - c", "- a\n  - c");
    expect(shape(first.host)).toBe("ul(li(ul(-li li)))");
    const inside = compare(
      "<details>\n<summary>S</summary>\n\ngone\n\nlast\n\n</details>",
      "<details>\n<summary>S</summary>\n\nlast\n\n</details>",
    );
    expect(shape(inside.host)).toBe("details(summary -p p)");
  });

  it("shows a removed section as its tag and what was in it", () => {
    const { host } = compare("a\n\n<details>\n<summary>S</summary>\n\ntext\n\n</details>\n\nz\n\nb", "a\n\nb");
    expect(shape(host)).toBe("p -pre -p -p p");
  });

  it("shows a removed diagram as source", () => {
    const { host } = compare("a\n\n```mermaid\nflowchart\nA\n```\n\nb", "a\n\nb");
    expect(shape(host)).toBe("p pre(code(-span -span)) p");
  });

  it("shows old text above the text that replaced it", () => {
    const { host } = compare(
      "start\n\nIt was a dark and stormy night.\n\nend",
      "start\n\nPrices went up by half.\n\nend",
    );
    expect(shape(host)).toBe("p -p +p p");
  });

  it("shows both boxes when the box is what changed", () => {
    const alert = compare("> [!NOTE]\n> Mind the gap.", "> [!WARNING]\n> Mind the gap.");
    expect([...alert.host.children].map((e) => e.getAttribute("data-title"))).toEqual(["Note", "Warning"]);
    const gone = compare("a\n\n> [!WARNING]\n> Mind the gap.", "a");
    expect(gone.host.querySelector("blockquote")!.getAttribute("data-title")).toBe("Warning");
    const list = compare("- a\n- b", "1. a\n2. b");
    expect(shape(list.host)).toBe("ul(-li -li) ol(+li +li)");
  });

  it("marks a changed address and changed formatting", () => {
    const { host, old } = compare("See [the docs](a.md) for **more** now.", "See [the docs](b.md) for more now.");
    expect(marked(host, "word-added")).toEqual(["the docs", "more"]);
    expect(host.querySelector(".moved")!.getAttribute("data-address")).toBe("b.md");
    expect(marked(old[0]!, "word-old")).toEqual(["the docs", "more"]);
    // The same relative address is another URL in each version.
    expect(compare("one [a](a.md)", "two words [a](a.md)").host.querySelector(".moved")).toBeNull();
    const image = compare("Look: ![x](a.png)", "Look: ![x](b.png)");
    expect(image.host.querySelector(".word-added [data-address='b.png']")).toBeTruthy();
  });

  it("pairs a block with the old one that is most like it", () => {
    const { old } = compare(
      "1. alpha step here\n2. gamma step here\n3. delta step here now",
      "1. alpha step here\n2. delta step here",
    );
    expect(old.map((e) => e.textContent.trim())).toEqual(["delta step here now"]);
  });

  it("keeps the numbers of a list, and marks no item for its number only", () => {
    const { host, types } = compare("1. a\n2. b\n3. c\n4. d", "1. a\n2. c\n3. d");
    expect(types).toEqual(["removed"]);
    expect([...host.querySelectorAll("li")].map((li) => li.value)).toEqual([1, 2, 2, 3]);
    expect(compare("1. a\n2. b", "3. a\n4. b").types).toEqual(["edited"]);
  });

  it("ignores where lines break and how a table is padded", () => {
    expect(compare("one two\nthree", "one\ntwo three").types).toEqual([]);
    expect(compare("one  \ntwo", "one\ntwo").types).toEqual(["edited"]);
    expect(compare("| a |\n|---|\n| b |", "| a    |\n|------|\n| b    |").types).toEqual([]);
    expect(marked(compare("one two\nthree four", "one\ntwo three five").host, "word-added")).toEqual(["five"]);
  });

  it("marks the tag of a section, not what is in it", () => {
    const source = (name: string) => `<details>\n<summary>${name}</summary>\n\ntext\n\n</details>`;
    const { host, old } = compare(source("Old name"), source("New name"));
    expect(shape(host)).toBe("~details(summary p)");
    expect(host.querySelector("details")!.className).toBe("markup edited");
    expect(old.map((e) => e.className)).toEqual(["old open", "source open"]);
    expect(marked(old[0]!, "word-old")).toEqual(["Old"]);
    expect(marked(old[1]!, "word-added")).toEqual(["New"]);
  });

  it("takes a list as the same when space is added between its items", () => {
    const before = "- one\n- two\n- three";
    expect(compare(before, "- one\n\n- two\n\n- three").types).toEqual([]);
    const { host, types } = compare(before, "- one\n- two\n\n  more\n- three");
    expect(types).toEqual(["added"]);
    expect(shape(host)).toBe("ul(li(p) li(p +p) li(p))");
  });

  it("ignores another way to write the same", () => {
    const same = [
      ["text", "text  "],
      ["*a* and __b__", "_a_ and **b**"],
      ["- a\n  - b", "*   a\n    * b"],
      ["Title\n=====", "# Title"],
      ["> [!NOTE]\n> one\n> two", "> [!NOTE]\n> one two"],
    ];
    for (const [before, after] of same) expect(compare(before!, after!).types).toEqual([]);
    const { types, hidden } = compare("a text", "a <!-- note --> text");
    expect([types, hidden]).toEqual([[], 1]);
    // The same text in another place is not the same.
    expect(compare("- a\n- b", "- a\n  - b").types).not.toEqual([]);
    expect(compare("> a", "a").types).not.toEqual([]);
  });

  it("keeps the order when two boxes become one", () => {
    const { host } = compare("## A\n\n- a1\n- a2\n\n## B\n\n- b1\n- b2", "## A\n\n- a1\n- a2\n- b2");
    expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["a1", "a2", "b1", "b2"]);
  });

  it("marks HTML that does not start with its tag", () => {
    const source = (name: string) =>
      `<details>\n<summary>A</summary>\n\ntext\n\n</details>\n<details>\n<summary>${name}</summary>\n\nmore\n\n</details>`;
    const { types, hidden } = compare(source("Old"), source("New"));
    expect([types, hidden]).toEqual([["edited"], 0]);
  });

  it("does not take the classes of a document for its own", () => {
    const { host } = compare('<p class="removed">Stays</p>\n\none', '<p class="removed">Stays</p>\n\ntwo words');
    expect(host.querySelector("p")!.className).toBe("");
    const inline = compare("x", 'x <b title="a>b" class=shell data-mdma="base-0">y</b>');
    expect(inline.host.querySelector("b")!.outerHTML).not.toMatch(/ class| data-mdma/);
  });

  it("shows a change of alignment", () => {
    const { host, types, hidden } = compare("| a |\n|---|\n| b |", "| a |\n|--:|\n| b |");
    expect(types).toEqual(["edited"]);
    expect(marked(host, "word-added")).toEqual(["a"]);
    expect(hidden).toBe(0);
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
    expect(shape(host)).toBe("p -p blockquote(+p)");
  });

  it("shows blocks removed from the top first", () => {
    const { host } = compare("gone\n\nstays", "stays");
    expect(host.firstElementChild!.className).toBe("removed");
  });

  it("shows a removed parent item without its nested items", () => {
    const { host } = compare("- a\n- parent\n  - child words\n", "- a\n  - child words\n");
    expect(host.querySelector("li.removed")!.textContent!.trim()).toBe("parent");
    expect(host.textContent).not.toMatch(/child[^]*child/);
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

  it("ignores the fences of code that is marked", () => {
    expect(compare("a", "a\n\n```js\nx\n```").hidden).toBe(0);
    expect(compare("a\n\n```mermaid\nx\n```", "a").hidden).toBe(0);
    expect(compare("```js\nx\n```", "```ts\nx\n```").hidden).toBe(2);
    expect(compare("a", "a\n\n<details>\n\nb\n\n</details>").hidden).toBe(0);
    // But not a section that ends somewhere else.
    const end = "\n\n</details>";
    const section = "<details>\n<summary>S</summary>\n\na";
    expect(compare(`${section}${end}\n\nb`, `${section}\n\nb${end}`).hidden).toBe(2);
  });

  it("ignores visible changes and table delimiters", () => {
    expect(compare("| a |\n|---|\n| 1 |", "| a |\n|:-----|\n| 2 |").hidden).toBe(0);
  });
});
