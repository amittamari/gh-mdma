import type { Page } from "@playwright/test";
import { buildSync } from "esbuild";
import type * as diagrams from "../src/diagrams";
import type * as github from "../src/github";
import type * as native from "../src/native";

// What the extension takes for granted about GitHub's "Files changed" page. The checks run the
// extension's own code in the page, so they can't drift from it. The built extension has to be
// loaded for the last one. They open a comment form, but never submit it.

type Source = typeof diagrams & typeof github & typeof native;
declare const mdma: Source;

export interface Result {
  assumption: string;
  /** Why the page has nothing to check this on. */
  skipped?: string;
}

const bundle = () =>
  buildSync({
    stdin: {
      contents: `export * from "./src/diagrams"; export * from "./src/github"; export * from "./src/native";`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: "iife",
    globalName: "mdma",
  }).outputFiles[0]!.text;

/** Stops at the first assumption that does not hold, since the later ones build on it. */
export async function checkAssumptions(page: Page, report: (result: Result) => void) {
  async function check(assumption: string, action: () => Promise<string | void>) {
    try {
      const skipped = await action();
      report(skipped ? { assumption, skipped } : { assumption });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`No longer true: ${assumption}\n  ${reason}`, { cause: error });
    }
  }

  await page.evaluate(`${bundle()}; globalThis.mdma = mdma;`);
  const { TABLE, HEADER, MARKERS } = await page.evaluate(() => ({
    TABLE: mdma.TABLE,
    HEADER: mdma.HEADER,
    MARKERS: mdma.MARKERS,
  }));

  let comparison!: github.Comparison;
  await check("The page's address answers with the changed files as JSON", async () => {
    comparison = await page.evaluate(() => {
      const pr = mdma.parseFilesTab(location.href);
      if (!pr) throw new Error(`Not the address of a "Files changed" tab: ${location.href}`);
      return mdma.loadComparison(pr);
    });
  });
  const file = comparison.files.find(({ change }) => change === "MODIFIED");
  if (!file) throw new Error("Use a pull request that edits a Markdown file.");

  let base!: string[];
  let head!: string[];
  await check("The _styled route answers with a file's lines", async () => {
    [base, head] = await page.evaluate(
      async ({ comparison, file }) => {
        const pr = mdma.parseFilesTab(location.href)!;
        const texts = await Promise.all([
          mdma.loadSource(pr, comparison.baseOid, file.basePath),
          mdma.loadSource(pr, comparison.headOid, file.path),
        ]);
        return texts.map((text) => text.split("\n")) as [string[], string[]];
      },
      { comparison, file },
    );
    if (base.join("\n") === head.join("\n")) throw new Error("Both versions have the same text.");
  });

  await check("The blob route answers with the rendered file and its proxied images", async () => {
    // Found without the extension's code, so that finding none there is noticed.
    const [, original] =
      /!\[[^\]]*\]\((https?:\/\/(?!github\.com|[\w.-]*githubusercontent\.com)[^\s)]+)/.exec(
        head.join("\n"),
      ) ?? [];
    const isFound = await page.evaluate(
      async ({ oid, path, original }) => {
        const images = await mdma.loadProxiedImages(mdma.parseFilesTab(location.href)!, oid, path);
        return !original || images.has(new URL(original).href);
      },
      { oid: comparison.headOid, path: file.path, original },
    );
    if (!isFound) throw new Error(`There is no proxied address for ${original}.`);
    if (!original) return "no images from other sites in this file";
  });

  await check("GitHub's viewer draws diagrams, and says what is wrong with others", async () => {
    const answers = await page.evaluate(() =>
      Promise.all(
        ["flowchart LR\nA --> B", "not a diagram"].map(async (source) => {
          const { frame, done, dispose } = mdma.drawDiagram(source);
          frame.style.cssText = "position: fixed; top: 0; left: 0; width: 600px";
          document.body.append(frame);
          const answer = await done.then(() => frame.offsetHeight, (error: Error) => error.message);
          dispose();
          frame.remove();
          return answer;
        }),
      ),
    );
    const [height, reason] = answers;
    if (typeof height !== "number") throw new Error(height);
    if (height < 50) throw new Error(`The height of a diagram is ${height}.`);
    if (typeof reason !== "string" || /did not answer/.test(reason)) {
      throw new Error("A broken diagram is not reported.");
    }
  });

  await check("Every file has a header", () => page.locator(HEADER).first().waitFor({ timeout: 15_000 }));

  const id = await page.evaluate(async (path) => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
    return `diff-${[...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }, file.path);
  const box = page.locator(`[id="${id}"]`);
  const table = box.locator(TABLE);

  await check("The header's parent is the file's box, named after the hash of its path", async () => {
    const header = page.locator(`[id="${id}"] > ${HEADER}`);
    await header.waitFor({ timeout: 5000 });
    await header.scrollIntoViewIfNeeded();
  });
  await check("The header names the file in an h3", async () => {
    const name = (await box.locator(`${HEADER} h3`).textContent({ timeout: 2000 })) ?? "";
    if (!name.includes(file.path)) throw new Error(`Found "${name}".`);
  });
  await check("The diff is a table with an anchor", () => table.waitFor({ state: "attached", timeout: 15_000 }));

  await check("The header has a button that goes from the rich diff to the source", async () => {
    await box.getByRole("button", { name: "Display the rich diff" }).click({ timeout: 2000 });
    await table.waitFor({ state: "detached", timeout: 10_000 });
    await box.evaluate((box) => {
      const button = mdma.findButton(box, "Display the source diff");
      if (!button) throw new Error("There is no such button.");
      button.click();
    });
    await table.waitFor({ state: "attached", timeout: 10_000 });
  });

  const textCells = table.locator('td[data-diff-cell="text"][data-line-number]');
  await check("Lines have a text cell and a number cell with their side and number", async () => {
    await textCells.first().waitFor({ state: "attached", timeout: 5000 });
    const missing = await textCells.evaluateAll((cells) =>
      cells.filter((cell) => {
        const side = cell.getAttribute("data-diff-side");
        const line = cell.getAttribute("data-line-number");
        return !cell
          .closest("table")!
          .querySelector(
            `td[data-diff-cell="line-number"][data-diff-side="${side}"][data-line-number="${line}"]`,
          );
      }).length,
    );
    if (missing > 0) throw new Error(`${missing} text cells have no matching number cell.`);
  });
  await check("A text cell holds exactly its source line", async () => {
    const shown = await textCells.evaluateAll((cells) =>
      cells.map((cell) => ({
        ...mdma.positionOf(cell)!,
        text: cell.querySelector("[data-diff-text-inner]")?.textContent ?? null,
      })),
    );
    for (const { side, line, text } of shown) {
      const source = (side === "base" ? base : head)[line - 1];
      if (text === null || text.trim() !== (source ?? "").trim()) {
        throw new Error(`Line ${line} (${side}) shows ${JSON.stringify(text)}, not ${JSON.stringify(source)}.`);
      }
    }
  });

  await check("Collapsed threads open from a button on their line", async () => {
    const [before, after] = await table.evaluate(async (table) => {
      const before = mdma.collapsedCells(table);
      for (const cell of before) await mdma.expandThreads(cell);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return [before.length, mdma.collapsedCells(table).length];
    });
    if (after > 0) throw new Error(`${after} of ${before} did not open.`);
    if (before === 0) return "no collapsed threads in this file";
  });
  await check("Threads are in the marker box of their line", async () => {
    const threads = table.locator('[data-marker-id]:not([data-marker-id="new-comment"])');
    const count = await threads.count();
    if (count === 0) return "no threads in this file";
    const inside = await table.locator(`td ${MARKERS} [data-marker-id]:not([data-marker-id="new-comment"])`).count();
    if (inside !== count) throw new Error(`${count - inside} of ${count} are somewhere else.`);
  });

  // The line with text furthest from the ones shown, which takes expanding the diff to reach.
  const linesWithText = head.flatMap((text, i) => (text.trim() ? [i + 1] : []));
  const far = await textCells.evaluateAll((cells, lines) => {
    const shown = cells.flatMap((cell) => {
      const { side, line } = mdma.positionOf(cell)!;
      return side === "head" ? [line] : [];
    });
    const distance = (line: number) => Math.min(...shown.map((other) => Math.abs(other - line)));
    const far = lines.reduce((best, line) => (distance(line) > distance(best) ? line : best));
    return distance(far) > 0 ? far : null;
  }, linesWithText);
  await check("The header has a button that shows every line", async () => {
    if (far === null) return "the diff already shows every line";
    await box.locator(".js-expand-all-difflines-button").first().click({ timeout: 2000 });
    await table
      .locator(`td[data-diff-cell="text"][data-diff-side="right"][data-line-number="${far}"]`)
      .waitFor({ state: "attached", timeout: 10_000 });
  });

  const line = far ?? linesWithText[0]!;
  const form = table.locator('[data-marker-id="new-comment"]');
  await check("Selecting a line and pressing its button opens a comment form", async () => {
    await box.evaluate(
      async (box, { line, head, TABLE }) => {
        const table = box.querySelector(TABLE)!;
        await mdma.openCommentForm(box, table, "head", { start: line, end: line }, head, () => {});
      },
      { line, head, TABLE },
    );
  });
  await check("The comment form is in the marker box of its line", async () => {
    const own = table.locator(
      `td[data-diff-side="right"][data-line-number="${line}"] ${MARKERS} [data-marker-id="new-comment"]`,
    );
    if ((await own.count()) !== 1) throw new Error("The form is somewhere else.");
  });

  await check("The reader takes the table's place and shows the form in the document", async () => {
    const view = box.locator("gh-mdma-view");
    const reader = box.getByRole("button", { name: "Reader" });
    await reader.waitFor({ timeout: 5000 });
    if ((await reader.getAttribute("aria-pressed")) === "false") await reader.click();
    await view.locator("article").waitFor({ timeout: 15_000 });
    if (await textCells.first().isVisible()) throw new Error("GitHub's diff is still visible.");
    await form.waitFor({ timeout: 5000 });
    const [column, shown] = [await view.locator("article").boundingBox(), await form.boundingBox()];
    if (!column || !shown) throw new Error("The form has no size.");
    const isInside =
      shown.x >= column.x - 2 &&
      shown.x + shown.width <= column.x + column.width + 2 &&
      shown.y >= column.y - 2 &&
      shown.y + shown.height <= column.y + column.height + 40;
    if (!isInside) throw new Error("The form is outside the text column.");
  });
  await form.getByRole("button", { name: "Cancel" }).click({ timeout: 2000 }).catch(() => {});
}
