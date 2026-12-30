import { describe, expect, it } from "vitest";
import { renderMarkdown, splitHighlightedLines } from "../src/markdown";

const options = {
  side: "head" as const,
  linkBase: "https://github.com/o/r/blob/sha/docs/a.md",
  imageBase: "https://github.com/o/r/raw/sha/docs/a.md",
  repoRoot: { link: "https://github.com/o/r/blob/sha", image: "https://github.com/o/r/raw/sha" },
  proxiedImages: new Map([["https://img.example/a.png?x=1&y=2", "https://camo.githubusercontent.com/1/2"]]),
};

function render(source: string) {
  const { content, blocks } = renderMarkdown(source, options);
  const host = document.createElement("div");
  host.append(content);
  const lines = blocks.map(({ kind, start, end }) => `${kind} ${start}-${end}`);
  return { host, blocks, lines };
}

describe("source lines", () => {
  it("maps every kind of block to its exact lines", () => {
    const source = [
      "---", "title: x", "---", "# Title", "", "Two line", "paragraph.", "",
      "- one", "- two", "  - nested", "", "| a | b |", "|---|---|", "| 1 | 2 |", "",
      "```js", "let a;", "let b;", "```", "", "> quoted",
    ].join("\n");
    expect(render(source).lines).toEqual([
      "code 2-2", "h1 4-4", "p 6-7", "li 9-9", "li 10-10", "li 11-11",
      "tr 13-13", "tr 15-15", "code 18-18", "code 19-19", "p 22-22",
    ]);
  });

  it("tracks an item by its first paragraph, and the others apart", () => {
    expect(render("- one\n\n- two\n\n  more").lines).toEqual(["li 1-1", "li 3-3", "p 5-5"]);
  });

  it("keeps Markdown inside details nested and mapped", () => {
    const { host, lines } = render("<details>\n<summary>S</summary>\n\ninner\n\n</details>\n\nouter");
    expect(lines).toEqual(["html 1-2", "p 4-4", "p 8-8"]);
    expect(host.querySelector("details")!.textContent).toContain("inner");
    expect(host.querySelector("details")!.textContent).not.toContain("outer");
  });

  it("ignores tracking attributes written in the document", () => {
    const { host } = render('real\n\ntext <b data-mdma="head-0">fake</b>');
    expect(host.querySelectorAll('[data-mdma="head-0"]')).toHaveLength(1);
    expect(host.querySelector("b")!.hasAttribute("data-mdma")).toBe(false);
  });
});

describe("safety", () => {
  it("drops scripts, handlers, styles and form controls", () => {
    const { host } = render(
      '<script>x</script><img src="a.png" onerror="x"><p style="position:fixed">t</p><button>b</button>\n\n[x](javascript:alert(1))',
    );
    expect(host.innerHTML).not.toMatch(/<script|onerror|style=|<button|href="javascript/);
  });

  it("loads images from other sites through GitHub's proxy", () => {
    const { host } = render("[![A](https://img.example/a.png?x=1&y=2)](b.md) ![B](https://img.example/b.png)");
    expect(host.querySelectorAll("img")).toHaveLength(1);
    expect(host.querySelector("a img")!.getAttribute("src")).toBe("https://camo.githubusercontent.com/1/2");
    expect(host.querySelector("a:last-child")!.textContent).toContain("B");
  });

  it("replaces images from other sites with links", () => {
    const { host } = render("![pixel](https://tracker.example/x.png)");
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("a")!.href).toBe("https://tracker.example/x.png");
  });
});

describe("GitHub flavour", () => {
  it("resolves relative and root-relative URLs", () => {
    const { host } = render("![i](../i.png) [l](b.md) [r](/README.md) [h](#x)");
    expect(host.querySelector("img")!.src).toBe("https://github.com/o/r/raw/sha/i.png");
    expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "https://github.com/o/r/blob/sha/docs/b.md",
      "https://github.com/o/r/blob/sha/README.md",
      "#x",
    ]);
  });

  it("renders alerts, tasks and unique heading ids", () => {
    const { host } = render("> [!WARNING]\n> careful\n\n- [x] done\n- [ ] todo\n\n## A b!\n## A b");
    expect(host.querySelector(".alert-warning")!.textContent!.trim()).toBe("careful");
    expect(host.querySelectorAll(".task-item")).toHaveLength(2);
    expect([...host.querySelectorAll("h2")].map((h) => h.id)).toEqual(["a-b", "a-b-1"]);
  });

  it("keeps the source lines of diagrams", () => {
    const { host, lines } = render("```mermaid\nflowchart LR\nA --> \"B\"\n```");
    expect(lines).toEqual(["code 2-2", "code 3-3"]);
    expect(host.querySelector("[data-diagram]")!.getAttribute("data-diagram")).toBe('flowchart LR\nA --> "B"\n');
    expect(host.querySelectorAll(".diagram details .line")).toHaveLength(2);
  });

  it("does not turn file names into links", () => {
    expect(render("see README.md").host.querySelector("a")).toBeNull();
  });
});

it("reopens highlight spans across lines", () => {
  expect(splitHighlightedLines('<span class="c">a\nb</span>c')).toEqual([
    '<span class="c">a</span>',
    '<span class="c">b</span>c',
  ]);
});
