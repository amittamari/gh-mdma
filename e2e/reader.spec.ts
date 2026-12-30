import { type BrowserContext, chromium, expect, type Page, test } from "@playwright/test";
import { boxId, serve } from "./fixture";

// Runs the built extension on a stand-in for GitHub's page.

const BASE = `# Launch plan

We ship the **first version** in March.

## Goals

- Fast to load
- Works offline
- Pretty

| Metric | Target |
|---|---|
| Load | 2s |
| Size | 1MB |

## Rollout

\`\`\`js
const stage = "alpha";
start(stage);
\`\`\`

This section is going away.

[ref]: https://example.com/1
`;

const HEAD = `# Launch plan

We ship the **second version** in April.
It has a line of its own
and then one more.

## Goals

- Fast to load
- Pretty

| Metric | Target |
|---|---|
| Load | 1s |
| Size | 1MB |

## Rollout

\`\`\`js
const stage = "beta";
start(stage);
\`\`\`

> [!TIP]
> Roll back with one click.

[ref]: https://example.com/2
`;

const NEW = "# New file\n\nHello there.\n\n## Next\n\nMore text.";

const LONG = `# Long file\n\n${Array.from({ length: 20 }, (_, i) => `Line ${i}.`).join("\n\n")}\n`;

const DIAGRAMS = `# Diagrams

\`\`\`mermaid
flowchart LR
A --> B
\`\`\`

\`\`\`mermaid
flowchart TB
C --> D
D --> E
\`\`\`

\`\`\`mermaid
broken
\`\`\`
`;

const MATH = `# Math

The mean is $\\bar{x} = \\frac{1}{n} \\sum_i x_i$ and costs $5 or $10.

$$
\\begin{aligned}
a &= b + c \\\\
d &= \\sqrt{e}
\\end{aligned}
$$

\`\`\`math
E = mc^2
\`\`\`
`;

const BADGES = "# Badges\n\n![Build](https://img.example/build.svg) ![Icon](icon.png)";

const CSS = `
:root { --fontStack-sansSerif: "Mona Sans VF", sans-serif; --fontStack-monospace: Menlo, monospace; }
body { margin: 16px; font-family: sans-serif; }
`;

let context: BrowserContext;
let page: Page;

async function open({ split = false, isCollapsed = false, planOnPage = HEAD, width = 1500, hasNoRendered = false, extra = null as { before: string; after: string } | null } = {}) {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width, height: 900 },
    args: ["--disable-extensions-except=dist", "--load-extension=dist"],
  });
  await serve(context, {
    split,
    isCollapsed,
    hasNoRendered,
    css: CSS,
    files: [
      { path: "docs/new.md", before: "", after: NEW },
      {
        path: "docs/plan.md",
        before: BASE,
        after: HEAD,
        onPage: planOnPage,
        // Line 15 is far from any change, so GitHub leaves it out at first.
        isFar: (line) => line === 15,
        threads: { R10: ["Nice list"] },
      },
      { path: "docs/long.md", before: LONG, after: LONG.replace("Line 7.", "Line seven.") },
      { path: "docs/badges.md", before: "", after: BADGES },
      {
        path: "docs/diagrams.md",
        before: DIAGRAMS,
        after: DIAGRAMS.replace("D --> E", "D --> F").replace("# Diagrams", "# Pictures\n\nMore.\n"),
        threads: { R7: ["Which B?"] },
      },
      {
        path: "docs/math.md",
        before: MATH,
        after: MATH.replace("x_i$", "x_i^2$").replace("mc^2", "mc^3").replace("Math", "Mathematics"),
      },
      { path: "src/a.ts", before: "a", after: "b" },
      ...(extra ? [{ path: "docs/extra.md", ...extra }] : []),
    ],
  });
  page = await context.newPage();
  await page.goto("https://github.com/o/r/pull/7/changes");
  await expect(plan().locator("article h1")).toHaveText("Launch plan");
}

const box = (path: string) => page.locator(`[id="${boxId(path)}"]`);
const plan = () => box("docs/plan.md");
const form = () => plan().locator("[data-marker-id=new-comment]");
const posted = () => page.evaluate(() => (window as any).posted);

const showAll = () => plan().getByRole("button", { name: "Show all changes" }).click();
const bars = () => plan().locator(".bar");

async function commentOn(selector: string) {
  await plan().locator(selector).hover();
  await plan().getByRole("button", { name: /^Comment on line/ }).click();
  await expect(form().locator("textarea")).toBeFocused();
}

/** Checks that GitHub's box is shown right under the block and fits the text column. */
async function expectBelow(target: string, shownBox = form()) {
  await expect(async () => {
    const block = (await plan().locator(target).boundingBox())!;
    const column = (await plan().locator("article").boundingBox())!;
    const shown = (await shownBox.boundingBox())!;
    // The box is part of a list item, but comes after any other block.
    const isInside = target.startsWith("li");
    const top = isInside ? block.y + 24 : block.y + block.height;
    expect(shown.y).toBeGreaterThanOrEqual(top - 1);
    expect(shown.y).toBeLessThan(top + 24);
    if (isInside) expect(shown.y + shown.height).toBeLessThan(block.y + block.height + 24);
    expect(shown.x).toBeGreaterThanOrEqual(column.x - 1);
    expect(shown.x + shown.width).toBeLessThanOrEqual(column.x + column.width + 1);
  }).toPass({ timeout: 5000 });
}

test.afterEach(() => context?.close());

for (const split of [false, true]) {
  test.describe(split ? "split layout" : "unified layout", () => {
    test("shows files in the page, centered", async () => {
      await open({ split });
      const area = (await box("docs/new.md").boundingBox())!;
      const article = (await box("docs/new.md").locator("article").boundingBox())!;
      expect(article.x + article.width / 2).toBeCloseTo(area.x + area.width / 2, 0);
      await expect(box("docs/new.md").locator(".added")).toHaveCount(0);
      await expect(plan().locator("article p").first()).toHaveCSS("font-family", '"Mona Sans VF", sans-serif');
      await expect(plan().locator(".line").first()).toHaveCSS("font-family", "Menlo, monospace");
      await expect(box("src/a.ts").locator("gh-mdma-view")).toHaveCount(0);
      await expect(plan().locator(".word-added")).toContainText(["second", "April"]);
      await expect(plan().locator("nav button").nth(1).locator(".threads")).toHaveText("1");
      await expectBelow("li:has-text('Pretty')", plan().locator("[data-marker-id='0']"));
      await page.screenshot({ path: `test-results/${split ? "split" : "unified"}.png`, fullPage: true });
    });

    test("opens GitHub's form under a block", async () => {
      await open({ split });
      await commentOn("tr.edited");
      await expect(form()).toContainText("line R14");
      await expectBelow("tr.edited");
      await form().locator("textarea").fill("Is 1s realistic?");
      await page.screenshot({ path: `test-results/form-${split ? "split" : "unified"}.png`, fullPage: true });
      await form().getByRole("button", { name: "Start a review" }).click();
      await expect(form()).toHaveCount(0);
      expect(await posted()).toEqual({ path: "docs/plan.md", title: "line R14", text: "Is 1s realistic?" });
      await expectBelow("tr.edited", plan().getByText("Is 1s realistic?"));
    });

    test("comments on removed text on the old side", async () => {
      await open({ split });
      await showAll();
      await commentOn("p.removed");
      await expect(form()).toContainText("line L23");
    });
  });
}

async function select(fromText: string, toText: string) {
  const from = (await plan().locator(fromText).boundingBox())!;
  const to = (await plan().locator(toText).boundingBox())!;
  await page.mouse.move(from.x + 1, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + 12, { steps: 5 });
  await page.mouse.up();
}

test("comments on a selection, also after another one", async () => {
  await open();
  await commentOn("li:has-text('Fast to load')");
  await expect(form()).toContainText("line R9");
  await form().getByRole("button", { name: "Cancel" }).click();
  await select("li:has-text('Fast to load')", "li:has-text('Pretty')");
  await plan().getByRole("button", { name: "Quote and comment on lines 9–10" }).click();
  await expect(form()).toContainText("lines R9 to R10");
  await expect(form().locator("textarea")).toHaveValue("> - Fast to load\n> - Pretty\n\n");
});

test("suggests an edit to the selected lines", async () => {
  await open();
  await select("li:has-text('Fast to load')", "li:has-text('Pretty')");
  await page.screenshot({ path: "test-results/suggest.png" });
  await plan().getByRole("button", { name: "Suggest an edit to lines 9–10" }).click();
  await expect(form()).toContainText("lines R9 to R10");
  // GitHub focuses its form before the reader has filled it in.
  await expect(form().locator("textarea")).toHaveValue(/^```suggestion/);
  await page.keyboard.type("!");
  const text = "```suggestion\n- Fast to load\n- Pretty!\n```\n";
  await expect(form().locator("textarea")).toHaveValue(text);

  // A draft in the form stays.
  await select("li:has-text('Pretty')", "li:has-text('Pretty')");
  await plan().getByRole("button", { name: "Suggest an edit to line 10" }).click();
  await expect(form().locator("textarea")).toHaveValue(
    `${text.trimEnd()}\n\n\`\`\`suggestion\n- Pretty\n\`\`\`\n`,
  );
});

test("offers no edit to removed text", async () => {
  await open();
  await showAll();
  await select("li.removed", "li.removed");
  await expect(plan().getByRole("button", { name: /^Quote and comment/ })).toBeVisible();
  await expect(plan().getByRole("button", { name: /^Suggest an edit/ })).toBeHidden();
});

test("expands the diff to comment on a line GitHub left out", async () => {
  await open();
  await commentOn("tr:has-text('1MB')");
  await expect(form()).toContainText("line R15");
});

test("refuses to comment when the page shows another version", async () => {
  await open({ planOnPage: HEAD.replace("# Launch plan", "# Older title") });
  await plan().locator("article h1").hover();
  await plan().getByRole("button", { name: /^Comment on line/ }).click();
  await expect(plan().getByRole("alert")).toContainText("Reload to comment");
  await expect(form()).toHaveCount(0);
});

test("switches to the source and back, also from GitHub's rich diff", async () => {
  await open();
  const toggle = plan().getByRole("button", { name: "Reader" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(plan().locator("table[data-diff-anchor]")).toHaveCSS("visibility", "hidden");
  await toggle.click();
  await expect(plan().locator("gh-mdma-view")).toHaveCount(0);
  await expect(plan().locator("table[data-diff-anchor]")).toHaveCSS("visibility", "visible");
  await plan().getByRole("button", { name: "Display the rich diff" }).click();
  await expect(plan().getByText("GitHub's rich diff")).toBeVisible();
  await toggle.click();
  await expect(plan().locator("article h1")).toHaveText("Launch plan");
});

test("keeps GitHub's diff for a small change until asked", async () => {
  await open();
  const long = box("docs/long.md");
  const toggle = long.getByRole("button", { name: "Reader" });
  await expect(toggle).toHaveAttribute("title", /^Small change/);
  await expect(long.locator("gh-mdma-view")).toHaveCount(0);
  await toggle.click();
  await expect(long.locator("article h1")).toHaveText("Long file");
});

test("remembers the choice when GitHub replaces a file's box", async () => {
  await open();
  const long = box("docs/long.md");
  const reader = long.getByRole("button", { name: "Reader" });
  // Pressed and replaced at once, before the file has loaded.
  await reader.evaluate((button: HTMLElement) => {
    button.click();
    (window as any).replaceBoxes();
  });
  await expect(long.locator("article h1")).toHaveText("Long file");
  await reader.click();
  await expect(long.locator("article")).toHaveCount(0);
  await page.evaluate(() => (window as any).replaceBoxes());
  await expect(reader).toHaveAttribute("aria-pressed", "false");
  // The other file opens again by itself, so the reader has seen the new boxes.
  await expect(plan().locator("article h1")).toBeVisible();
  await expect(long.locator("article")).toHaveCount(0);
});

test("opens the reader when the press makes GitHub replace the box", async () => {
  await open();
  const long = box("docs/long.md");
  const reader = long.getByRole("button", { name: "Reader" });
  await expect(reader).toHaveAttribute("title", /^Small change/);
  // Letting go somewhere else is not a press.
  await reader.hover();
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await page.evaluate(() => (window as any).replaceBoxes());
  await expect(reader).toHaveAttribute("title", /^Small change/);
  await expect(long.locator("article")).toHaveCount(0);

  await reader.hover();
  const replaceAt = (type: string) =>
    page.evaluate((type) => {
      window.addEventListener(type, () => (window as any).replaceBoxes(), { once: true });
    }, type);
  await replaceAt("pointerdown");
  await page.mouse.down();
  await page.mouse.up();
  await expect(long.locator("article h1")).toHaveText("Long file");
  await replaceAt("keydown");
  await reader.press("Enter");
  await expect(long.locator("article")).toHaveCount(0);
});

async function extensionId(): Promise<string> {
  const manager = await context.newPage();
  await manager.goto("chrome://extensions");
  const id = await manager.evaluate(
    async () => (await (window as any).chrome.developerPrivate.getExtensionsInfo())[0].id,
  );
  await manager.close();
  return id;
}

test("opens files as the settings say", async () => {
  await open();
  const id = await extensionId();
  const settings = await context.newPage();
  await settings.setViewportSize({ width: 332, height: 340 });
  await settings.goto(`chrome-extension://${id}/popup.html`);
  await expect(settings.getByRole("radio", { name: "For big changes" })).toBeChecked();
  await expect(settings.locator("output")).toHaveText("20%");
  await settings.screenshot({ path: "test-results/settings.png" });
  const saved = settings.locator("p[role=status]");

  await settings.getByRole("slider").fill("5");
  await expect(saved).toContainText("Saved");
  await page.reload();
  // One of its 21 lines changed, which is just below 5%.
  await expect(box("docs/long.md").getByRole("button", { name: "Reader" })).toHaveAttribute("title", /^Small change/);

  await settings.getByRole("radio", { name: "Always" }).check();
  await expect.poll(() => settings.evaluate(() => (window as any).chrome.storage.sync.get())).toEqual({ autoOpen: "always", minPercent: 5 });
  await page.reload();
  await expect(box("docs/long.md").locator("article h1")).toHaveText("Long file");

  await settings.getByRole("radio", { name: "Never" }).check();
  await expect.poll(() => settings.evaluate(() => (window as any).chrome.storage.sync.get())).toEqual({ autoOpen: "never", minPercent: 5 });
  await page.reload();
  await expect(plan().getByRole("button", { name: "Reader" })).toHaveAttribute("title", /not to open by itself/);
  await expect(page.locator("gh-mdma-view")).toHaveCount(0);
  await settings.reload();
  await expect(settings.getByRole("radio", { name: "Never" })).toBeChecked();
});

test("leaves when GitHub navigates away", async () => {
  await open();
  await page.evaluate(() => {
    history.pushState({}, "", "/o/r/pull/7");
    document.body.append(document.createElement("i"));
  });
  await expect(page.locator("gh-mdma-view, .gh-mdma-toggle")).toHaveCount(0);
});

test("shows collapsed threads, and new ones after submitting", async () => {
  await open({ isCollapsed: true });
  await expect(plan().getByText("Nice list")).toBeVisible();
  await commentOn("tr.edited");
  await form().locator("textarea").fill("Is 1s realistic?");
  await form().getByRole("button", { name: "Start a review" }).click();
  await expectBelow("tr.edited", plan().getByText("Is 1s realistic?"));
  await expect(plan().locator("nav button").nth(1).locator(".threads")).toHaveText("2");
});

test("comments on one line of a paragraph", async () => {
  await open();
  // Selects a few words in the paragraph's second line.
  await plan().locator("article p").first().evaluate((p) => {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    while (!walker.nextNode()!.textContent!.includes("line of its own"));
    const text = walker.currentNode;
    const from = text.textContent!.indexOf("line of its own");
    (p.getRootNode() as any).getSelection().setBaseAndExtent(text, from, text, from + 15);
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, composed: true }));
  });
  await plan().getByRole("button", { name: "Quote and comment on line 4" }).click();
  await expect(form()).toContainText("line R4");
  await expect(form().locator("textarea")).toHaveValue("> line of its own\n\n");
  await page.keyboard.type("Which one?");
  await page.screenshot({ path: "test-results/quote.png" });
  await form().getByRole("button", { name: "Start a review" }).click();
  expect(await posted()).toMatchObject({ text: "> line of its own\n\nWhich one?" });
});

test("reads and comments with the keyboard only", async () => {
  await open();
  const focused = plan().locator("article [data-mdma]:focus");
  // The text comes right after the file's header.
  await plan().getByRole("button", { name: "Display the rich diff" }).focus();
  await page.keyboard.press("Tab");
  await expect(plan().locator("article")).toBeFocused();
  await page.keyboard.press("n");
  await expect(focused).toContainText("second version");
  await page.keyboard.press("n");
  await expect(focused).toHaveText("Works offline");
  await page.keyboard.press("p");
  await expect(focused).toContainText("second version");
  await page.keyboard.press("j");
  await expect(focused).toHaveText("Goals");

  // Comments on the block, and comes back to it.
  await page.keyboard.press("Enter");
  await expect(form()).toContainText("line R7");
  await expect(form().locator("textarea")).toBeFocused();
  await page.keyboard.type("jner");
  await expect(form().locator("textarea")).toHaveValue("jner");
  await form().getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(focused).toHaveText("Goals");

  // Suggests an edit to several blocks.
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+J");
  await expect(focused).toHaveText("Pretty");
  await expect(plan().getByRole("button", { name: "Quote and comment on lines 9–10" })).toBeVisible();
  await page.keyboard.press("e");
  await expect(form().locator("textarea")).toHaveValue("```suggestion\n- Fast to load\n- Pretty\n```\n");
  await form().getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(form()).toHaveCount(0);

  // Quotes a block, and leaves the selection.
  await page.keyboard.press("Escape");
  await expect(plan().getByRole("button", { name: /^Quote and comment/ })).toBeHidden();
  await page.keyboard.press("r");
  await expect(form().locator("textarea")).toHaveValue("> Pretty\n\n");
});

test("shows a change's old text above the new one, and puts all back", async () => {
  await open();
  const { height } = (await plan().locator("article").boundingBox())!;
  await expect(plan().locator(".removed").first()).toBeHidden();
  await bars().first().click();
  const old = plan().locator("p.old");
  await expect(old.locator(".word-old").first()).toHaveText("first");
  expect((await old.boundingBox())!.y).toBeLessThan((await plan().locator("p.edited").boundingBox())!.y);
  await showAll();
  await page.screenshot({ path: "test-results/changes.png", fullPage: true });
  // Closing each by hand also changes what the button does.
  for (const bar of await bars().all()) await bar.click();
  await expect(plan().getByRole("button", { name: "Show all changes" })).toBeVisible();
  await expect(plan().locator(".old, .open")).toHaveCount(0);
  expect((await plan().locator("article").boundingBox())!.height).toBeCloseTo(height, 0);
});

test("keeps the bars beside the text when the width changes", async () => {
  await open();
  for (const width of [1500, 1250, 1700, 900, 700]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(async () => {
      const bar = (await bars().first().boundingBox())!;
      const text = (await plan().locator("p.edited").boundingBox())!;
      expect(text.x - bar.x).toBeCloseTo(16, 0);
      expect(Math.abs(text.y - bar.y)).toBeLessThan(2);
    }).toPass({ timeout: 3000 });
  }
});

test("keeps the keys working when a key closes a change", async () => {
  await open();
  await plan().locator("article").focus();
  await page.keyboard.press("n");
  await page.keyboard.press("n");
  const removed = plan().locator("li.removed");
  await expect(removed).toBeFocused();
  await page.keyboard.press("o");
  await expect(removed).toBeHidden();
  // The browser takes the focus from hidden text a moment later.
  await page.waitForTimeout(300);
  await page.keyboard.press("o");
  await expect(removed).toBeVisible();
  await page.keyboard.press("o");
  await page.waitForTimeout(300);
  await page.keyboard.press("n");
  await expect(plan().locator("tr.edited")).toBeFocused();
  // From the old text of a change.
  await page.keyboard.press("k");
  await expect(plan().locator("tr.old")).toBeFocused();
  await page.keyboard.press("o");
  await expect(plan().locator("tr.edited")).toBeFocused();
});

test("goes on from a change that was opened by hand, and leaves it open", async () => {
  await open();
  const isOpen = async () =>
    Promise.all((await bars().all()).map((bar) => bar.getAttribute("aria-expanded").then((value) => value === "true")));
  await bars().nth(1).click();
  await plan().getByRole("button", { name: "Next change" }).click();
  expect(await isOpen()).toEqual([false, true, true, false, false]);
  await plan().getByRole("button", { name: "Next change" }).click();
  expect(await isOpen()).toEqual([false, true, false, true, false]);
});

test("opens a section again that was closed by hand", async () => {
  const before = "# Notes\n\n<details>\n<summary>More</summary>\n\nkept\n\nold words here\n\n</details>\n\nkept too\n\nlast old words\n";
  await open({ extra: { before, after: before.replaceAll("old", "new") } });
  const file = box("docs/extra.md");
  const section = file.locator("article details");
  const focused = file.locator("article [data-mdma]:focus");
  await file.locator("article").focus();
  await page.keyboard.press("n");
  await expect(focused).toHaveText("new words here");
  await section.locator("summary").click();
  await expect(focused).toHaveCount(0);
  await page.keyboard.press("n");
  await expect(focused).toHaveText("new words here");
  await page.keyboard.press("n");
  await expect(focused).toHaveText("last new words");
  // The section was closed at first.
  await expect(section).not.toHaveAttribute("open");
});

test("keeps the buttons for changes in reach in a narrow window", async () => {
  await open({ width: 700 });
  await page.setViewportSize({ width: 700, height: 300 });
  const next = plan().getByRole("button", { name: "Next change" });
  for (let i = 0; i < 5; i++) {
    await next.click();
    await expect(bars().nth(i)).toHaveAttribute("aria-expanded", "true");
    await expect(next).toBeInViewport();
  }
});

test("takes away old text when the comment on it is cancelled", async () => {
  await open();
  await bars().first().click();
  await commentOn("p.old");
  await expect(form()).toContainText("line L3");
  await bars().first().click();
  await expect(plan().locator("p.old")).toBeVisible();
  await form().getByRole("button", { name: "Cancel" }).click();
  await expect(plan().locator("p.old")).toHaveCount(0);
});

test("keeps a comment on old text with that text", async () => {
  await open();
  await bars().first().click();
  await commentOn("p.old");
  await form().locator("textarea").fill("Why not?");
  await form().getByRole("button", { name: "Start a review" }).click();
  await expectBelow("p.old", plan().getByText("Why not?"));
  const reader = plan().getByRole("button", { name: "Reader" });
  await reader.click();
  await reader.click();
  await expectBelow("p.old", plan().getByText("Why not?"));
});

test("marks every section of a change in the outline", async () => {
  const before = "# Notes\n\nkept\n\n## One\n\nold words here\n\n## Two old words\n\nkept too\n";
  await open({ extra: { before, after: before.replaceAll("old", "new") } });
  await expect(box("docs/extra.md").locator(".bar")).toHaveCount(1);
  await expect(box("docs/extra.md").locator("nav .changed .name")).toHaveText(["One", "Two new words"]);
});

test("shows all changes of a big file at once", async () => {
  const lines = Array.from({ length: 1500 }, (_, i) => `- Item ${i} says something`);
  const after = lines.map((line, i) => (i % 2 ? `${line} else` : line)).join("\n");
  await open({ extra: { before: lines.join("\n"), after } });
  const big = box("docs/extra.md");
  const time = await big.getByRole("button", { name: "Show all changes" }).evaluate((button: HTMLElement) => {
    const start = performance.now();
    button.click();
    return performance.now() - start;
  });
  await expect(big.locator("li.old")).toHaveCount(750);
  expect(time).toBeLessThan(1500);
});

test("offers a selection extended with the browser's keys", async () => {
  await open();
  await select("li:has-text('Fast to load')", "li:has-text('Fast to load')");
  await expect(plan().getByRole("button", { name: "Quote and comment on line 9" })).toBeVisible();
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowDown");
  await expect(plan().getByRole("button", { name: /^Quote and comment on lines 9–1\d/ })).toBeVisible();
});

test("keeps the buttons at the selection when the text above grows", async () => {
  await open();
  await select("li:has-text('Fast to load')", "li:has-text('Pretty')");
  const button = plan().getByRole("button", { name: /^Quote and comment/ });
  const distance = async () =>
    (await button.boundingBox())!.y - (await plan().locator("li:has-text('Pretty')").boundingBox())!.y;
  const before = await distance();
  await plan().locator("article h1").evaluate((heading: HTMLElement) => (heading.style.height = "200px"));
  await expect(async () => expect(Math.abs((await distance()) - before)).toBeLessThan(2)).toPass({ timeout: 3000 });
});

test("leaves keys to GitHub outside the reader, and with modifiers", async () => {
  await open();
  await page.evaluate(() => {
    (window as any).keys = [];
    document.addEventListener("keydown", (event) => (window as any).keys.push(event.key));
  });
  await page.keyboard.press("n");
  await plan().locator("article").focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Control+e");
  await page.keyboard.press("t");
  expect(await page.evaluate(() => (window as any).keys)).toEqual(["n", "Control", "e", "t"]);
});

test("draws diagrams, and keeps their source", async () => {
  await open();
  const file = box("docs/diagrams.md");
  await expect(file.locator("article h1.added")).toBeVisible();
  const [withThread, changed, broken] = [0, 1, 2].map((i) => file.locator(".diagram").nth(i));
  await withThread!.scrollIntoViewIfNeeded();
  await expect(withThread!.locator("iframe")).toHaveCSS("height", "150px");
  await expect(withThread!.frameLocator("iframe").locator("body")).toContainText("A --> B");

  // A thread or an open change opens the source. Closing it hides the thread.
  const thread = file.locator("[data-marker-id]", { hasText: "Which B?" });
  await expect(thread).toBeVisible();
  await withThread!.getByText("Source").click();
  await expect(thread).toBeHidden();
  await expect(changed!.locator(".line.edited .word-added")).toHaveText("F");
  await expect(changed!.locator(".line.edited")).toBeHidden();
  const bar = file.locator(".bar").last();
  await bar.click();
  await expect(changed!.locator(".line.edited")).toBeVisible();
  await expect(changed!.locator(".line.old .word-old")).toHaveText("E");
  await bar.click();
  await expect(changed!.locator(".line.edited")).toBeHidden();

  // One that can't be drawn says why, and shows its source.
  await broken!.scrollIntoViewIfNeeded();
  await expect(broken!.locator(".failure")).toHaveText("This diagram can't be drawn. Parse error on line 1");
  await expect(broken!.locator("iframe")).toHaveCount(0);
  await broken!.locator(".line").hover();
  await file.getByRole("button", { name: /^Comment on line/ }).click();
  await expect(file.locator("[data-marker-id=new-comment] textarea")).toBeFocused();
});

test("loads its parts only when they are needed", async () => {
  await open();
  // Its own page, as the first one may still be loading.
  page = await context.newPage();
  const loaded: string[] = [];
  page.on("request", (request) => {
    const file = /^chrome-extension:\/\/[^/]+\/(.+)$/.exec(request.url())?.[1];
    if (file && !loaded.includes(file)) loaded.push(file);
  });
  const visit = async (url: string, wait: () => Promise<unknown>) => {
    loaded.length = 0;
    await page.goto(url);
    await wait();
    await page.waitForTimeout(300);
    return [...loaded].sort();
  };
  const header = () => page.locator("table").first().waitFor();
  expect(await visit("https://github.com/o/r/pulls", header)).toEqual([]);
  expect(await visit("https://github.com/o/r/pull/7/changes", () => plan().locator("article").waitFor()))
    .toEqual(["reader.js", "temml.js"]);
  // A page can't look for the extension by its public address.
  const isFound = (url: string) => page.evaluate((url) => fetch(url).then(() => true, () => false), url);
  expect(await isFound(`chrome-extension://${await extensionId()}/reader.js`)).toBe(false);
});

test("can be tried again when a part does not load", async () => {
  await open();
  page = await context.newPage();
  let isBroken = true;
  let blocked = 0;
  await page.route(/^chrome-extension:.*reader\.js$/, (route) => {
    if (!isBroken) return route.continue();
    blocked++;
    return route.abort();
  });
  await page.goto("https://github.com/o/r/pull/7/changes");
  const button = plan().getByRole("button", { name: "Reader" });
  await expect(button).toHaveAttribute("title", /^Could not open/);
  expect(blocked).toBeGreaterThan(0);
  await expect(plan().locator("article")).toHaveCount(0);
  isBroken = false;
  await button.click();
  await expect(plan().locator("article")).toBeVisible();
});

test("draws math, and comments on and quotes it", async () => {
  await open();
  const file = box("docs/math.md");
  await expect(file.getByRole("button", { name: "Reader" })).toHaveAttribute("title", /./);
  if ((await file.locator("article").count()) === 0) await file.getByRole("button", { name: "Reader" }).click();
  await expect(file.locator("article math")).toHaveCount(3);
  await expect(file.locator("ins math")).toHaveCount(2);
  await file.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/math.png" });

  await file.locator("ins .math.display").hover();
  await file.getByRole("button", { name: "Comment on lines 12–14" }).click();
  await expect(file.locator("[data-marker-id=new-comment]")).toContainText("lines R12 to R14");
  await file.getByRole("button", { name: "Cancel" }).click();

  const formula = (await file.locator("p > .math.display math").boundingBox())!;
  await page.mouse.move(formula.x + formula.width / 2 - 20, formula.y + 12);
  await page.mouse.down();
  await page.mouse.move(formula.x + formula.width / 2 + 25, formula.y + 14, { steps: 5 });
  await page.mouse.up();
  await file.getByRole("button", { name: "Quote and comment on lines 5–10" }).click();
  await expect(file.locator("textarea")).toHaveValue(/^> \$\$ \\begin\{aligned\}/);
});

test("shows images from other sites through GitHub's proxy", async () => {
  await open();
  const image = box("docs/badges.md").locator('article img[alt="Build"]');
  await expect(image).toHaveAttribute("src", /^https:\/\/camo\.githubusercontent\.com\//);
  await image.scrollIntoViewIfNeeded();
  await expect(async () => {
    expect(await image.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(80);
  }).toPass({ timeout: 5000 });
});

test("shows images as links when GitHub does not give their proxy", async () => {
  await open({ hasNoRendered: true });
  const badges = box("docs/badges.md").locator("article");
  await expect(badges.getByRole("link", { name: "Build" })).toHaveAttribute("href", "https://img.example/build.svg");
  await expect(badges.locator("img")).toHaveCount(1);
});

test("offers the line that a row of text starts with", async () => {
  await open();
  await plan().locator("article p").first().hover({ position: { x: 300, y: 10 } });
  const button = plan().getByTitle("Comment on line 3", { exact: true });
  await button.hover();
  await page.screenshot({ path: "test-results/line.png" });
});

test("follows the outline when GitHub updates its table during the click", async () => {
  await open();
  await page.setViewportSize({ width: 1500, height: 400 });
  await page.evaluate(() => {
    document.addEventListener("mousedown", () => {
      document.querySelector('[id^="diff-"] [data-inline-markers]')!.append("");
    });
  });
  const heading = plan().locator("article h2", { hasText: "Rollout" });
  const link = plan().locator("nav button", { hasText: "Rollout" });
  await link.hover();
  await expect(heading).not.toBeInViewport();
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.up();
  await expect(heading).toBeInViewport();
});
