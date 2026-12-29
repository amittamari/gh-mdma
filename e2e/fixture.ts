import { createHash } from "node:crypto";
import type { BrowserContext } from "@playwright/test";
import { diffLines } from "diff";
import { buildSync } from "esbuild";

// Serves a stand-in for GitHub's page (see github-page.jsx) and the data the extension reads.

export interface FixtureFile {
  path: string;
  before: string;
  after: string;
  /** What the diff shows, when that is not the latest version. */
  onPage?: string;
  /** Lines GitHub leaves out of the diff at first. */
  isFar?: (line: number) => boolean;
  /** Comments by line, such as `R10`. */
  threads?: Record<string, string[]>;
}

export interface Fixture {
  files: FixtureFile[];
  split?: boolean;
  isCollapsed?: boolean;
  /** GitHub fails to answer with rendered files. */
  hasNoRendered?: boolean;
  css?: string;
}

/** Stands in for GitHub's diagram viewer. It draws nothing, but tells its size. */
const VIEWER = `<!doctype html><body><script>
  const say = (body, payload = {}) => parent.postMessage({ type: "render", body, payload, identity: name }, "*");
  addEventListener("message", ({ data }) => {
    const { body } = JSON.parse(data);
    if (body.cmd === "ack") say("code_rendering_service:markdown:get_data");
    if (body.cmd !== "code_rendering_service:data:ready") return;
    const { data: diagram } = body[body.cmd];
    document.body.append(diagram);
    if (diagram.startsWith("flowchart")) say("ready", { height: 150, ack: true });
    else say("error", { error: "Parse error on line 1\\n   \\n  For more information, see https://docs.github.com" });
  });
  onload = () => say("hello");
</script>`;

const PROXY = "https://camo.githubusercontent.com/";
const IMAGE = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><rect width="80" height="20" fill="teal"/></svg>`;

/** The images of a file the way GitHub renders them. */
const richText = (source: string) =>
  [...source.matchAll(/!\[[^\]]*\]\((https:[^)]+)\)/g)]
    .map(([, url]) => `<img src="${PROXY}${Buffer.from(url!).toString("hex")}" data-canonical-src="${url}">`)
    .join("");

export const boxId = (path: string) => `diff-${createHash("sha256").update(path).digest("hex")}`;

function rowsOf({ before, after, onPage = after, isFar = () => false }: FixtureFile) {
  let left = 0;
  let right = 0;
  return diffLines(before, onPage).flatMap((part) =>
    part.value
      .replace(/\n$/, "")
      .split("\n")
      .map((text) => {
        if (!part.added) left++;
        if (!part.removed) right++;
        return {
          key: `${left}-${right}-${part.added ? "a" : part.removed ? "d" : "c"}`,
          text,
          mark: part.added ? "+" : part.removed ? "-" : "",
          left: part.added ? null : left,
          right: part.removed ? null : right,
          isFar: !part.added && !part.removed && isFar(right),
        };
      }),
  );
}

export async function serve(context: BrowserContext, fixture: Fixture) {
  const { files, split = false, isCollapsed = false, hasNoRendered = false, css = "" } = fixture;
  const script = buildSync({
    entryPoints: ["e2e/github-page.jsx"],
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  }).outputFiles[0]!.text;
  const data = {
    split,
    isCollapsed,
    files: files.map((file) => ({
      path: file.path,
      digest: boxId(file.path).slice("diff-".length),
      rows: rowsOf(file),
      threads: file.threads,
    })),
  };
  const changes = {
    payload: {
      pullRequestsChangesRoute: {
        comparison: { fullDiff: { baseOid: "base1", headOid: "head1" } },
        diffSummaries: files.map(({ path, before }) => ({
          path,
          changeType: before ? "MODIFIED" : "ADDED",
        })),
      },
    },
  };
  await context.route("https://**/*", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const [, version, path] = /\/_styled\/(base1|head1)\/(.+)$/.exec(pathname) ?? [];
    const file = files.find((file) => file.path === path);
    if (file) {
      const rawLines = (version === "base1" ? file.before : file.after).split("\n");
      return route.fulfill({ json: { payload: { x: { StyledBlob: { rawLines } } } } });
    }
    const [, shown, name] = /\/blob\/(base1|head1)\/(.+)$/.exec(pathname) ?? [];
    const rendered = files.find((file) => file.path === name);
    if (rendered) {
      if (hasNoRendered) return route.fulfill({ status: 500 });
      return route.fulfill({ json: { payload: { x: { richText: richText(shown === "base1" ? rendered.before : rendered.after) } } } });
    }
    if (request.url().startsWith("https://viewscreen.githubusercontent.com/markdown/mermaid")) {
      return route.fulfill({ contentType: "text/html", body: VIEWER });
    }
    if (request.url().startsWith(PROXY)) {
      return route.fulfill({ contentType: "image/svg+xml", body: IMAGE });
    }
    if (pathname === "/page.js") return route.fulfill({ contentType: "text/javascript", body: script });
    if (request.headers().accept === "application/json") return route.fulfill({ json: changes });
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><meta charset="utf-8"><style>${css}</style><body><div id="root"></div>
        <script>window.fixture = ${JSON.stringify(data)}</script><script src="/page.js"></script>`,
    });
  });
}
