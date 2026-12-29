import { type BrowserContext, chromium, expect, test } from "@playwright/test";
import { checkAssumptions, type Result } from "./assumptions";
import { serve } from "./fixture";

// Runs the live check on the stand-in, which has to meet the same assumptions as GitHub.

const BEFORE = `# Plan\n\n![Build](https://img.example/build.svg)\n\n${Array.from({ length: 12 }, (_, i) => `Line ${i}.`).join("\n\n")}\n`;
const AFTER = BEFORE.replace("Line 3.", "Line three.");

let context: BrowserContext;

async function check(isCollapsed: boolean, breakPage?: () => void) {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: ["--disable-extensions-except=dist", "--load-extension=dist"],
  });
  await serve(context, {
    isCollapsed,
    files: [
      {
        path: "docs/plan.md",
        before: BEFORE,
        after: AFTER,
        isFar: (line) => line > 15,
        threads: { R9: ["Why?"] },
      },
    ],
  });
  const page = await context.newPage();
  await page.goto("https://github.com/o/r/pull/7/changes");
  await page.locator("table").waitFor();
  if (breakPage) await page.evaluate(breakPage);
  const results: Result[] = [];
  await checkAssumptions(page, (result) => results.push(result));
  expect(await page.evaluate(() => (window as any).posted)).toBeUndefined();
  return results.filter(({ skipped }) => skipped).map(({ assumption }) => assumption);
}

test.afterEach(() => context?.close());

test("finds every assumption met", async () => {
  expect(await check(true)).toEqual([]);
});

test("says what it could not check", async () => {
  expect(await check(false)).toEqual(["Collapsed threads open from a button on their line"]);
});

test("names the assumption that broke", async () => {
  const broken = check(false, () => {
    const name = [...document.querySelectorAll("span")].find(
      (element) => element.textContent === "Display the source diff",
    )!;
    name.textContent = "Source";
  });
  await expect(broken).rejects.toThrow(
    "No longer true: The header has a button that goes from the rich diff to the source",
  );
});
