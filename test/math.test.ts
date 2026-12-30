import { beforeAll, describe, expect, it } from "vitest";
import { type OldVersions, showChanges } from "../src/changes";
import { renderMarkdown } from "../src/markdown";
import { loadMath, mayHaveMath, toTex } from "../src/math";
import { quote } from "../src/text";

beforeAll(() => loadMath(() => import("../src/temml")));

const url = "https://github.com/o/r/blob/sha/a.md";

function render(source: string, side: "base" | "head" = "head") {
  const result = renderMarkdown(source, {
    side,
    linkBase: url,
    imageBase: url,
    repoRoot: { link: url, image: url },
    proxiedImages: new Map(),
  });
  return result;
}

const formulas = (source: string) =>
  [...render(source).content.querySelectorAll("[data-math]")].map((e) => e.getAttribute("data-math"));

describe("finding math the way GitHub does", () => {
  it.each([
    ["a $x_1$ b", ["$x_1$"]],
    ["($x$), **$y$**, $z$-axis", ["$x$", "$y$", "$z$"]],
    ["$$x$$ and $`a_b`$", ["$$x$$", "$`a_b`$"]],
    ["$$\nx\n+y\n$$", ["$$\nx\n+y\n$$"]],
    ["| $a$ | b |\n|---|---|\n| $c$ | d |", ["$a$", "$c$"]],
    ["```math\nx\n```", ["```math\nx\n```"]],
    ["cost $5 and $10", []],
    ["$HOME/$USER and US$5", []],
    ["$ x $ and `$x$` and a$b$", []],
    ["text\n$$\nx\n$$", []],
  ])("%j", (source, expected) => expect(formulas(source)).toEqual(expected));
});

it("reads Markdown's escapes as GitHub does", () => {
  expect(toTex("$a\\_b \\\\{c\\\\}$")).toEqual({ tex: "a_b \\{c\\}", isDisplay: false });
  expect(toTex("$$a \\\\\nb$$")).toEqual({ tex: "a \\\\\nb", isDisplay: true });
  expect(toTex("```math\n\\{a\\_b\\}\n```")).toEqual({ tex: "\\{a\\_b\\}", isDisplay: true });
});

it("draws MathML, and keeps the source of what it can't draw", () => {
  const { content } = render("$\\frac{a}{\\mbox{b}}$ and $\\bad{$ and $\\href{javascript:x}{y}$");
  expect(content.querySelectorAll("math")).toHaveLength(1);
  expect(content.querySelector("math mfrac")).not.toBeNull();
  expect([...content.querySelectorAll(".math > code")].map((code) => code.textContent)).toEqual([
    "$\\bad{$",
    "$\\href{javascript:x}{y}$",
  ]);
});

it("draws formulas with what looks like the end of a comment", () => {
  expect(render("$a --> b$").content.querySelectorAll("math")).toHaveLength(1);
});

it("does not let documents bring their own MathML", () => {
  const { content } = render('<math><mtext><img src="x"></mtext></math>\n\nx <math><mi>y</mi></math>');
  expect(content.querySelector("math")).toBeNull();
});

it("maps formulas to their lines", () => {
  const { blocks } = render("$$\na\n$$\n\n```math\nb\n```");
  expect(blocks.map(({ kind, start, end }) => [kind, start, end])).toEqual([["p", 1, 3], ["math", 5, 7]]);
});

it("marks a changed formula as a whole", () => {
  const head = render("The sum $a + c$ is $n$.");
  const olds: OldVersions = new Map();
  showChanges(head, render("The sum $a + b$ is $n$.", "base"), olds);
  const [old] = [...olds.values()].flat();
  for (const [element, source] of [[old!, "$a + b$"], [head.content, "$a + c$"]] as const) {
    const marked = [...element.querySelectorAll("ins, del")];
    expect(marked.map((e) => e.querySelector("[data-math]")?.getAttribute("data-math"))).toEqual([source]);
    expect(element.querySelectorAll("math ins, math del")).toHaveLength(0);
  }
});

it("marks a changed math block as a whole", () => {
  const head = render("```math\na + b + c + d\n```");
  showChanges(head, render("```math\na + b + c + e\n```", "base"));
  expect(head.content.querySelectorAll(".edited")).toHaveLength(1);
  expect(head.content.querySelectorAll("ins math")).toHaveLength(1);
});

it("quotes formulas by their source", () => {
  const { content, blocks } = render("Let $a < b$ hold.\n\n```math\nx\n```");
  const host = document.createElement("div");
  host.append(content);
  const parts = blocks.map((block) => ({ block, element: host.querySelector(`[data-mdma="${block.id}"]`)! }));
  const range = document.createRange();
  range.selectNodeContents(host);
  expect(quote(range, parts)).toBe("> Let $a < b$ hold.\n>\n> ```math\n> x\n> ```");
  // From the middle of a formula.
  range.setStart(host.querySelector("math mi")!.firstChild!, 0);
  range.setEnd(host.querySelector("p")!.lastChild!, 5);
  expect(quote(range, parts.slice(0, 1))).toBe("> $a < b$ hold");
});

it("loads math only for files that may have it", () => {
  expect(mayHaveMath("a $x$ b")).toBe(true);
  expect(mayHaveMath("- a\n\n  ``` math\n  x\n  ```")).toBe(true);
  expect(mayHaveMath("```js\nMath.max()\n```")).toBe(false);
});
