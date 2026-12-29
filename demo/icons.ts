// Draws the extension's icons from docs/icon.svg: `pnpm icons`.
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const svg = Buffer.from(readFileSync("docs/icon.svg")).toString("base64");
const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>body{margin:0}img{display:block}</style><img width="${size}" src="data:image/svg+xml;base64,${svg}">`,
  );
  await page.screenshot({ path: `static/icons/${size}.png`, omitBackground: true });
}
await browser.close();
