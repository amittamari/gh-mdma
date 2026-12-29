// Records the demo video: runs the built extension on the stand-in page from e2e, captures
// the page at a high resolution, then draws the frames with a moving camera (stage.html).
//
//   pnpm demo            writes docs/gh-mdma.mp4, docs/gh-mdma.gif and docs/images
//   pnpm demo --preview  writes a few still frames to demo/out instead
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium, type Locator } from "@playwright/test";
import { boxId, serve } from "../e2e/fixture.ts";

const FPS = 60;
const SIZE = { width: 1440, height: 900 };
const OUT = "demo/out";
const PATH = "docs/offline-mode.md";
const isPreview = process.argv.includes("--preview");

const BEFORE = `# Offline mode

Offline mode keeps the last ten projects on the device.
Edits are sent when the connection is back.

## Goals

- Open a project without a connection
- Never lose an edit
- Support every file type

| Metric | Today | Target |
|---|---|---|
| Time to open | 4.2 s | 2 s |
| Lost edits | 0.3% | 0.1% |

## Rollout

We start with internal teams in March.

\`\`\`js
const rollout = { stage: "internal", percent: 100 };
enable("offline-mode", rollout);
\`\`\`
`;

const AFTER = `# Offline mode

Offline mode keeps the last **fifty** projects on the device.
Edits are sent when the connection is back.
If two people changed the same line, the latest edit wins.

## Goals

- Open a project without a connection
- Never lose an edit

| Metric | Today | Target |
|---|---|---|
| Time to open | 4.2 s | 1 s |
| Lost edits | 0.3% | 0% |

## Rollout

We start with paying customers in April.

\`\`\`js
const rollout = { stage: "customers", percent: 5 };
enable("offline-mode", rollout);
\`\`\`

> [!TIP]
> Turn the flag off to go back. Nothing has to be deployed.
`;

interface Camera { x: number; y: number; width: number }
interface Frame { shot: number; x: number; y: number }

rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/shots`, { recursive: true });

const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  viewport: SIZE,
  deviceScaleFactor: 3,
  args: ["--disable-extensions-except=dist", "--load-extension=dist"],
});
await serve(context, {
  author: "you",
  css: readFileSync("demo/page.css", "utf8"),
  header: `<div class="pr"><h1>Offline mode: plan the customer rollout <span>#42</span></h1>
    <p><b>Open</b> wants to merge 3 commits into <code>main</code> from <code>offline-rollout</code></p>
    <nav><span>Conversation</span><span>Commits</span><span>Files changed</span></nav></div>`,
  files: [{ path: PATH, before: BEFORE, after: AFTER }],
});
const page = await context.newPage();
await page.goto("https://github.com/acme/app/pull/42/changes");
const file = page.locator(`[id="${boxId(PATH)}"]`);
const reader = file.getByRole("button", { name: "Reader" });
await file.locator("article h1").waitFor();
await reader.click();
await file.locator("gh-mdma-view").waitFor({ state: "detached" });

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
  await page.screenshot({ path: `${OUT}/shots/${shot}.jpg`, quality: 95, type: "jpeg", caret: "initial" });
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

async function click(settle: () => Promise<unknown>) {
  clicks.push(frames.length + 4);
  hold(0.12);
  await page.mouse.down();
  await page.mouse.up();
  await settle();
  await page.waitForTimeout(250);
  await capture();
  hold(0.1);
}

/** The camera moves on its own track, while other things go on. */
const camera = (to: Camera, seconds: number) =>
  cameras.push({ at: frames.length, length: seconds * FPS, to });
const say = (text: string) => {
  const last = captions.at(-1);
  if (last && last.to === Infinity) last.to = frames.length;
  captions.push({ from: frames.length + (last ? 14 : 0), to: Infinity, text });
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

const WIDE: Camera = { x: 720, y: 438, width: 1830 };
const stills: Record<string, number> = {};

// 1. The raw diff.
cameras.push({ at: 0, length: 0, to: WIDE });
await page.mouse.move(pointer.x, pointer.y);
await capture();
say("Reviewing docs as raw Markdown is hard work");
hold(1.2);
camera({ x: 640, y: 420, width: 1250 }, 2);
hold(2.3);

// 2. The reader.
camera({ x: 1000, y: 330, width: 1150 }, 1.5);
await moveTo(await pointOf(reader), 1.4);
hold(0.15);
await click(() => file.locator("article h1").waitFor());
say("Read the real document, right in the diff");
hold(0.2);
camera(WIDE, 1.6);
hold(2.4);
stills["1-reader"] = shot;

// 3. The changes.
const paragraph = file.locator("article p").first();
const top = await pointOf(paragraph);
say("See exactly which words changed");
camera({ x: 740, y: top.y + 45, width: 940 }, 1.6);
hold(3.4);

// 4. Quote and comment.
say("Select text to quote it in a comment");
const text = await textBox(paragraph, "the latest edit wins");
await moveTo({ x: text.left + 0.5, y: text.y }, 1);
await page.mouse.down();
await moveTo({ x: text.right - 0.5, y: text.y }, 0.9);
await page.mouse.up();
await page.waitForTimeout(100);
await capture();
hold(0.4);
const quoteButton = file.getByRole("button", { name: /^Quote and comment/ });
await moveTo(await pointOf(quoteButton), 0.7);
hold(0.1);
const input = file.locator('[data-marker-id="new-comment"] textarea');
await click(() => input.waitFor());
camera({ x: 740, y: top.y + 125, width: 940 }, 1.2);
hold(0.8);
say("It's GitHub's own comment form");
for (const letter of "Should we warn people before we drop their edit?") {
  await page.keyboard.type(letter);
  await capture();
  hold(letter === " " ? 0.067 : 0.05);
}
stills["2-quote"] = shot;
hold(0.5);
await moveTo(await pointOf(file.getByRole("button", { name: "Start a review" })), 0.8);
await click(() => input.waitFor({ state: "detached" }));
say("Threads stay next to the text they are about");
hold(2.2);
stills["3-thread"] = shot;

// 5. Comment on a line, further down.
say("The outline shows where changes and comments are");
const outline = file.locator("nav button", { hasText: "Rollout" });
camera({ x: 470, y: 400, width: 1000 }, 1.5);
await moveTo(await pointOf(outline, 0.4), 1.4);
hold(0.6);
clicks.push(frames.length);
const from = await page.evaluate(() => scrollY);
await page.mouse.down();
await page.mouse.up();
const to = await page.evaluate(() => scrollY);
camera({ x: 700, y: 330, width: 1080 }, 1.5);
for (let i = 1; i <= 1.1 * FPS; i++) {
  await page.evaluate((y) => scrollTo(0, y), mix(from, to, ease(i / (1.1 * FPS))));
  await capture();
  push();
}
hold(0.5);
say("Or press + to comment on any line");
const code = file.locator(".line").first();
await moveTo(await pointOf(code, 0.3), 1);
const add = file.getByRole("button", { name: "+", exact: true });
await moveTo(await pointOf(add), 0.8);
hold(0.3);
await click(() => input.waitFor());
hold(0.5);
await page.keyboard.type("5% sounds right.");
await capture();
stills["4-line"] = shot;
hold(0.9);
camera(WIDE, 1.8);
hold(1.6);

// 6. The end card.
const end = frames.length;
captions.at(-1)!.to = end - 0.5 * FPS;
hold(3.6);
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
  const found = captions.find(({ from, to }) => from <= frame && frame < to + 14);
  if (!found) return { text: "", opacity: 0 };
  return {
    text: found.text,
    opacity: Math.min(ease((frame - found.from) / 20), 1 - ease((frame - found.to) / 14)),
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
    address: "github.com/acme/app/pull/42/changes",
    cursor: {
      x,
      y,
      ripple: sinceClick / 28,
      press: sinceClick < 12 ? Math.sin((sinceClick / 12) * Math.PI) : 0,
    },
    camera: cameraAt(i),
    caption: captionAt(i),
    end: ease((i - end) / 45),
  };
  const data = await stage.evaluate((frame) => (window as any).draw(frame), frame);
  return Buffer.from(data, "base64");
}

if (isPreview) {
  for (let i = 0; i < frames.length; i += FPS * 2) {
    writeFileSync(`${OUT}/${String(i).padStart(5, "0")}.jpg`, await draw(i));
  }
} else {
  const video = "docs/gh-mdma.mp4";
  const ffmpeg = spawn("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
    "-vf", "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "18",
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
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-i", video, "-vf",
    "fps=12,scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
    "docs/gh-mdma.gif",
  ]);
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
