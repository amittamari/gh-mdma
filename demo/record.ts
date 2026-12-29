// Records the demo video: runs the built extension on a real pull request, captures the page
// at a high resolution, then draws the frames with a moving camera (stage.html).
//
//   DEMO_PR=<url> DEMO_PROFILE=<folder> pnpm demo
//
// The pull request changes docs/offline-mode.md from demo/before.md to demo/after.md. The
// folder is a Chromium profile that is signed in to GitHub. Recording leaves a pending review
// comment on the pull request, to be deleted before the next take. Add --preview to write a
// few still frames to demo/out instead of the video.
//
// GitHub only plays videos uploaded as attachments, so the README links to an uploaded copy.
// To replace it, upload the new file and change the link:
//
//   gh api -X POST --input docs/gh-mdma.mp4 -H 'Content-Type: application/octet-stream' --jq .url \
//     'https://uploads.github.com/user-attachments/assets?name=gh-mdma.mp4&content_type=video/mp4&repository_id=<id>'
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium, type Locator } from "@playwright/test";

const FPS = 60;
const SIZE = { width: 1440, height: 900 };
const OUT = "demo/out";
const isPreview = process.argv.includes("--preview");
const { DEMO_PR, DEMO_PROFILE } = process.env;
if (!DEMO_PR || !DEMO_PROFILE) throw new Error("Set DEMO_PR and DEMO_PROFILE.");

interface Camera { x: number; y: number; width: number }
interface Frame { shot: number; x: number; y: number }

rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/shots`, { recursive: true });

const context = await chromium.launchPersistentContext(DEMO_PROFILE, {
  channel: "chromium",
  viewport: SIZE,
  deviceScaleFactor: 3,
  args: ["--disable-extensions-except=dist", "--load-extension=dist"],
});
const page = await context.newPage();
await page.goto(`${DEMO_PR}/changes`);
const file = page.locator('[id^="diff-"]:has(> [data-diff-header-wrapper])').first();
const reader = file.getByRole("button", { name: "Reader" });
await file.locator("article h1").waitFor();
await reader.click();
await file.locator("gh-mdma-view").waitFor({ state: "detached" });
await page.waitForTimeout(1500);

// --- Timeline ---

/** Starts and ends with no speed and no acceleration, so nothing jerks. */
const ease = (t: number) => {
  const p = Math.min(1, Math.max(0, t));
  return p * p * p * (p * (p * 6 - 15) + 10);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const frames: Frame[] = [];
const clicks: number[] = [];
const cameras: { at: number; length: number; to: Camera }[] = [];
const captions: { from: number; to: number; text: string }[] = [];
let shot = -1;
let pointer = { x: 1130, y: 620 };

async function capture() {
  shot++;
  await page.screenshot({ path: `${OUT}/shots/${shot}.jpg`, quality: 100, type: "jpeg", caret: "initial" });
}
const push = () => frames.push({ shot, ...pointer });
const hold = (seconds: number) => {
  for (let i = 0; i < seconds * FPS; i++) push();
};

/** Moves the pointer for real, so the page reacts to it. */
async function moveTo(to: { x: number; y: number }, seconds: number) {
  const from = pointer;
  const count = Math.round(seconds * FPS);
  for (let i = 1; i <= count; i++) {
    const t = ease(i / count);
    pointer = { x: mix(from.x, to.x, t), y: mix(from.y, to.y, t) };
    await page.mouse.move(pointer.x, pointer.y);
    if (i % 3 === 0 || i === count) await capture();
    push();
  }
}

async function pointOf(target: Locator, dx = 0.5, dy = 0.5) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width * dx, y: box.y + box.height * dy };
}

/** Waiting for GitHub takes no time in the video. */
async function click(settle: () => Promise<unknown>) {
  const scroll = await page.evaluate(() => scrollY);
  clicks.push(frames.length + 2);
  hold(0.07);
  await page.mouse.down();
  await page.mouse.up();
  await settle();
  await page.waitForTimeout(500);
  await page.evaluate((y) => scrollTo(0, y), scroll);
  await page.waitForTimeout(100);
  await capture();
}

async function scrollPage(from: number, to: number, seconds: number) {
  const count = Math.round(seconds * FPS);
  for (let i = 1; i <= count; i++) {
    await page.evaluate((y) => scrollTo(0, y), mix(from, to, ease(i / count)));
    if (i % 2 === 0 || i === count) await capture();
    push();
  }
}

/** The camera moves on its own track, while other things go on. */
const camera = (to: Camera, seconds: number) =>
  cameras.push({ at: frames.length, length: seconds * FPS, to });
const say = (text: string) => {
  const last = captions.at(-1);
  if (last && last.to === Infinity) last.to = frames.length;
  captions.push({ from: frames.length + (last ? 6 : 0), to: Infinity, text });
};

/** Where a stretch of text is on the page. */
const textBox = (target: Locator, text: string) =>
  target.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const at = walker.currentNode.textContent!.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(walker.currentNode, at);
      range.setEnd(walker.currentNode, at + text.length);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      return { left, right, y: (top + bottom) / 2 };
    }
    throw new Error(`Not on the page: ${text}`);
  }, text);

const WIDE: Camera = { x: 720, y: 428, width: 1700 };
const stills: Record<string, number> = {};
const article = file.locator("article");
const center = async () => (await pointOf(article)).x;

// The raw diff.
cameras.push({ at: 0, length: 0, to: WIDE });
pointer = { x: 900, y: 640 };
await page.mouse.move(pointer.x, pointer.y);
await capture();
say("Reviewing Markdown on GitHub");
hold(0.5);
await moveTo(await pointOf(reader), 0.6);
await click(() => article.locator("h1").waitFor());
say("Now it's a document");
hold(1.1);
stills["1-reader"] = shot;

// The changes.
const paragraph = article.locator("p").first();
const x = await center();
say("See the exact words that changed");
camera({ x, y: 400, width: 960 }, 0.9);
await scrollPage(0, (await pointOf(paragraph)).y - 290, 0.9);
hold(0.7);

// Quote and comment.
say("Select text to quote it");
const text = await textBox(paragraph, "the latest edit wins");
await moveTo({ x: text.left + 0.5, y: text.y }, 0.4);
await page.mouse.down();
await moveTo({ x: text.right - 0.5, y: text.y }, 0.4);
await page.mouse.up();
await page.waitForTimeout(100);
await capture();
hold(0.4);
await moveTo(await pointOf(file.getByRole("button", { name: /^Quote and comment/ })), 0.3);
const form = file.locator('[data-marker-id="new-comment"]');
await click(() => form.locator("textarea").waitFor());
say("GitHub's own comment form");
camera({ x, y: 480, width: 960 }, 0.7);
hold(0.4);
for (const letter of "Should we warn people first?") {
  await page.keyboard.type(letter);
  await capture();
  hold(0.034);
}
stills["2-quote"] = shot;
hold(0.15);
await moveTo(await pointOf(form.getByRole("button", { name: "Start a review" })), 0.4);
await click(async () => {
  await form.waitFor({ state: "detached" });
  await file.locator("[data-marker-id]", { hasText: "Should we warn" }).first().waitFor();
  await page.waitForTimeout(1500);
});
say("Threads stay next to the text");
hold(1.1);
stills["3-thread"] = shot;

// Another section.
say("Jump to what changed");
camera({ x: 800, y: 400, width: 1180 }, 0.7);
await moveTo(await pointOf(file.locator("nav button", { hasText: "Rollout" }), 0.3), 0.6);
hold(0.1);
clicks.push(frames.length);
const from = await page.evaluate(() => scrollY);
await page.mouse.down();
await page.mouse.up();
await page.waitForTimeout(1000); // GitHub scrolls smoothly.
const to = await page.evaluate(() => scrollY);
await scrollPage(from, to, 0.7);
say("Comment on any line");
const line = await pointOf(article.locator(".line").first(), 0.3);
camera({ x, y: line.y - 60, width: 1020 }, 0.8);
await moveTo(line, 0.5);
await moveTo(await pointOf(file.locator("gh-mdma-view .add")), 0.35);
await click(() => form.locator("textarea").waitFor());
camera({ x, y: 450, width: 1020 }, 0.7);
await scrollPage(to, to + line.y - 300, 0.7);
hold(0.8);
stills["4-line"] = shot;

// The end card.
const end = frames.length;
captions.at(-1)!.to = end;
hold(2);
await context.close();
console.log(`${frames.length} frames, ${(frames.length / FPS).toFixed(1)} s, ${shot + 1} captures`);

// --- Drawing ---

function cameraAt(frame: number): Camera {
  let now = cameras[0]!.to;
  for (const { at, length, to } of cameras) {
    if (at > frame) break;
    const t = length ? ease((frame - at) / length) : 1;
    now = { x: mix(now.x, to.x, t), y: mix(now.y, to.y, t), width: mix(now.width, to.width, t) };
  }
  return now;
}

function captionAt(frame: number) {
  const found = captions.find(({ from, to }) => from <= frame && frame < to + 6);
  if (!found) return { text: "", opacity: 0 };
  return {
    text: found.text,
    opacity: Math.min(ease((frame - found.from) / 12), 1 - ease((frame - found.to) / 6)),
  };
}

const browser = await chromium.launch({ channel: "chromium" });
const stage = await browser.newPage();
await stage.route("http://stage.test/**", (route) => {
  const { pathname } = new URL(route.request().url());
  if (pathname === "/icon.svg") return route.fulfill({ path: "docs/icon.svg" });
  if (pathname.startsWith("/shots/")) return route.fulfill({ path: OUT + pathname });
  return route.fulfill({ path: "demo/stage.html" });
});
await stage.goto("http://stage.test/");

async function draw(i: number): Promise<Buffer> {
  const { shot, x, y } = frames[i]!;
  const sinceClick = i - (clicks.findLast((at) => at <= i) ?? -Infinity);
  const frame = {
    shot,
    size: SIZE,
    address: `${DEMO_PR!.replace("https://", "")}/changes`,
    cursor: {
      x,
      y,
      ripple: sinceClick / 22,
      press: sinceClick < 12 ? Math.sin((sinceClick / 12) * Math.PI) : 0,
    },
    camera: cameraAt(i),
    caption: captionAt(i),
    end: ease((i - end) / 28),
  };
  const data = await stage.evaluate((frame) => (window as any).draw(frame), frame);
  return Buffer.from(data, "base64");
}

if (isPreview) {
  for (let i = 0; i < frames.length; i += FPS * 0.75) {
    writeFileSync(`${OUT}/${String(i).padStart(5, "0")}.png`, await draw(i));
  }
} else {
  const video = "docs/gh-mdma.mp4";
  const ffmpeg = spawn("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-",
    "-vf", "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "15", "-tune", "animation",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", video,
  ], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise<void>((resolve, reject) => {
    ffmpeg.on("exit", (code) => (code ? reject(new Error(`ffmpeg failed: ${code}`)) : resolve()));
  });
  for (let i = 0; i < frames.length; i++) {
    if (!ffmpeg.stdin.write(await draw(i))) await new Promise((next) => ffmpeg.stdin.once("drain", next));
  }
  ffmpeg.stdin.end();
  await done;
  // The size the Chrome Web Store asks for.
  mkdirSync("docs/images", { recursive: true });
  for (const [name, shot] of Object.entries(stills)) {
    execFileSync("ffmpeg", [
      "-y", "-loglevel", "error", "-i", `${OUT}/shots/${shot}.jpg`, "-vf", "scale=1280:800:flags=lanczos",
      `docs/images/${name}.png`,
    ]);
  }
}
await browser.close();
