import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import MarkdownIt, { type StateBlock, type StateCore, type Token } from "markdown-it";
import { full as emoji } from "markdown-it-emoji";
import footnote from "markdown-it-footnote";
import { drawMath, mathInline } from "./math";
import type { LineRange, ProxiedImages, Side } from "./github";

/** A rendered element that comes from known source lines (1-based, inclusive). */
export interface Block extends LineRange {
  id: string;
  side: Side;
  kind: string;
  source: string;
  /** What a reader sees of it, so not where its lines break or how a list is indented. */
  look: string;
}

export interface RenderedDocument {
  content: DocumentFragment;
  /** In document order. Each id is on the block's element as `data-mdma`. */
  blocks: Block[];
}

export interface RenderOptions {
  side: Side;
  /** URLs that relative links and images resolve against. */
  linkBase: string;
  imageBase: string;
  repoRoot: { link: string; image: string };
  /** For images from other sites. Those without one become links. */
  proxiedImages: ProxiedImages;
}

export const BLOCK_ATTRIBUTE = "data-mdma";
/** The address of a link or image as it was written. */
export const ADDRESS = "data-address";

interface RenderEnv {
  [key: string | symbol]: unknown;
  addBlock(kind: string, map: [number, number]): string | null;
  /** Keeps a text out of the HTML while that is sanitized, and returns its number. */
  keep(text: string): number;
}

/** Attributes with a kept text. */
const KEPT = ["data-math", "data-diagram"];

/** YAML front matter at the top of the file, shown as a YAML code block. */
function frontMatter(state: StateBlock, startLine: number, endLine: number, silent: boolean) {
  const line = (n: number) => state.src.slice(state.bMarks[n]!, state.eMarks[n]!).trimEnd();
  if (startLine !== 0 || state.level !== 0 || line(0) !== "---") return false;
  let close = 1;
  while (close < endLine && line(close) !== "---") close++;
  if (close >= endLine || close === 1) return false;
  if (silent) return true;
  const token = state.push("fence", "code", 0);
  token.info = "yaml";
  token.content = state.getLines(1, close, 0, true);
  token.map = [0, close + 1];
  state.line = close + 1;
  return true;
}

/** `[ ]` and `[x]` list items, and `> [!NOTE]` style alerts. */
function githubSyntax(state: StateCore) {
  state.tokens.forEach((token, i) => {
    const children = token.children;
    const first = children?.[0];
    if (token.type !== "inline" || !first || first.type !== "text") return;
    const container = state.tokens[i - 2];

    const task = /^\[([ xX])\]\s+/.exec(first.content);
    if (container?.type === "list_item_open" && task) {
      first.content = first.content.slice(task[0].length);
      const box = new state.Token("html_inline", "", 0);
      const done = task[1] !== " ";
      box.content = `<span class="task" role="img" aria-label="${done ? "Done" : "To do"}">${done ? "☑" : "☐"}</span> `;
      children!.unshift(box);
      container.attrJoin("class", "task-item");
    }

    const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(first.content);
    if (container?.type === "blockquote_open" && alert) {
      const name = alert[1]!.toLowerCase();
      container.attrJoin("class", `alert alert-${name}`);
      container.attrSet("data-title", name[0]!.toUpperCase() + name.slice(1));
      children!.splice(0, children![1]?.type === "softbreak" ? 2 : 1);
    }
  });
}

const TAGS = /<(?:"[^"]*"|'[^']*'|[^'">])*>/g;

/** Documents may contain HTML that imitates the reader's own. GitHub drops classes too. */
function scrubHtml(state: StateCore) {
  const scrub = (token: Token) => {
    token.content = token.content.replace(TAGS, (tag) =>
      tag.replace(/data-(?=mdma|address|title|diagram|math)/gi, "data-x-").replace(/(?<=[\s/"'])class(?=\s*=)/gi, "data-x"),
    );
  };
  for (const token of state.tokens) {
    if (token.type === "html_block") scrub(token);
    token.children?.filter((child) => child.type === "html_inline").forEach(scrub);
  }
}

/** Records which source lines each rendered element comes from. */
function trackLines(state: StateCore) {
  const { addBlock } = state.env as RenderEnv;
  for (const token of state.tokens) {
    // Styles do not pass the sanitizer.
    const align = token.type === "th_open" || token.type === "td_open"
      ? /text-align:(\w+)/.exec(String(token.attrGet("style") ?? ""))?.[1]
      : undefined;
    if (align) token.attrSet("align", align);
  }
  state.tokens.forEach((token, i) => {
    if (!token.map) return;
    if (token.type === "html_block") {
      // Only the opening tag can carry the attribute: `<details>` and `</details>`
      // are separate blocks with Markdown in between.
      // Closing tags and comments can come first.
      token.content = token.content.replace(/^((?:\s*(?:<\/[^>]*>|<!--[^]*?-->))*\s*<)([a-z][\w-]*)/i, (_, open, tag) => {
        return `${open}${tag} ${BLOCK_ATTRIBUTE}="${addBlock("html", token.map!)}"`;
      });
      return;
    }
    let map: [number, number] = token.map;
    if (token.type === "list_item_open") {
      const child = state.tokens[i + 1];
      // An item owns only its first text; blocks nested in it are tracked separately.
      if (child?.type === "paragraph_open") map = child.map!;
      else if (child?.type !== "list_item_close") return;
    } else if (
      !["paragraph_open", "heading_open", "tr_open", "hr"].includes(token.type) ||
      token.hidden ||
      state.tokens[i - 1]?.type === "list_item_open"
    ) {
      return;
    }
    const id = addBlock(token.tag, map);
    if (id) token.attrSet(BLOCK_ATTRIBUTE, id);
  });
}

/** Splits highlighted HTML into lines, reopening the spans that cross a line break. */
export function splitHighlightedLines(html: string): string[] {
  const open: string[] = [];
  return html.split("\n").map((line) => {
    const prefix = open.join("");
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) {
      if (tag === "</span>") open.pop();
      else open.push(tag);
    }
    return prefix + line + "</span>".repeat(open.length);
  });
}

const md = new MarkdownIt({ html: true, linkify: true });
md.linkify.set({ fuzzyLink: false }); // otherwise `README.md` becomes a link to a .md domain
md.use(footnote).use(emoji);
md.block.ruler.before("fence", "front_matter", frontMatter);
md.inline.ruler.before("escape", "math", mathInline);
md.core.ruler.push("scrub_html", scrubHtml);
md.core.ruler.push("github_syntax", githubSyntax);
md.core.ruler.push("track_lines", trackLines);

function renderCode(token: Token, firstLine: number, env: RenderEnv): string {
  const language = token.info.trim().split(/\s+/)[0]!.toLowerCase();
  const code = token.content.replace(/\n$/, "");
  const html = hljs.getLanguage(language)
    ? hljs.highlight(code, { language }).value
    : md.utils.escapeHtml(code);
  const lines = splitHighlightedLines(html).map((line, i) => {
    const id = env.addBlock("code", [firstLine + i, firstLine + i + 1]);
    return `<span class="line"${id ? ` ${BLOCK_ATTRIBUTE}="${id}"` : ""}>${line}\n</span>`;
  });
  return `<pre><code>${lines.join("")}</code></pre>\n`;
}

/** A placeholder, since the document is sanitized before formulas are drawn. */
function renderMath(source: string, env: RenderEnv): string {
  return `<span class="math" data-math="${env.keep(source)}">${md.utils.escapeHtml(source)}</span>`;
}

md.renderer.rules.math = (tokens, i, _options, env) =>
  renderMath(tokens[i]!.content, env as RenderEnv);
md.renderer.rules.fence = (tokens, i, _options, env) => {
  const { info, markup, content, map } = tokens[i]!;
  const language = info.trim().toLowerCase();
  if (language !== "math") {
    const code = renderCode(tokens[i]!, map![0] + 1, env as RenderEnv);
    if (language !== "mermaid") return code;
    // The lines stay, to be commented on and compared. The drawing is added to the page.
    const source = (env as RenderEnv).keep(content);
    return `<div class="diagram" data-diagram="${source}"><details><summary>Source</summary>${code}</details></div>\n`;
  }
  const id = (env as RenderEnv).addBlock("math", map!);
  const math = renderMath(`${markup}math\n${content}${markup}`, env as RenderEnv);
  return `<div${id ? ` ${BLOCK_ATTRIBUTE}="${id}"` : ""}>${math}</div>\n`;
};
md.renderer.rules.code_block = (tokens, i, _options, env) =>
  renderCode(tokens[i]!, tokens[i]!.map![0], env as RenderEnv);

function resolveUrl(url: string, base: string, root: string): string | null {
  try {
    return new URL(url.startsWith("/") && !url.startsWith("//") ? root + url : url, base).href;
  } catch {
    return null;
  }
}

/** Hosts GitHub's content security policy lets the page load images from. */
const isGitHubImage = (url: URL) =>
  url.hostname === "github.com" || url.hostname.endsWith(".githubusercontent.com");

function fixImage(image: HTMLImageElement, options: RenderOptions) {
  const src = image.getAttribute("src") ?? "";
  image.setAttribute(ADDRESS, src);
  const resolved = resolveUrl(src, options.imageBase, options.repoRoot.image);
  const url = resolved ? new URL(options.proxiedImages.get(resolved) ?? resolved) : null;
  if (url && isGitHubImage(url)) {
    if (url.hostname === "github.com") {
      url.pathname = url.pathname.replace(/^(\/[^/]+\/[^/]+)\/blob\//, "$1/raw/");
    }
    image.src = url.href;
    image.loading = "lazy";
    return;
  }
  const label = `🖼 ${image.alt || "External image"}`;
  if (image.closest("a")) {
    image.replaceWith(label);
    return;
  }
  const link = image.ownerDocument.createElement("a");
  link.textContent = label;
  link.setAttribute(ADDRESS, src);
  if (url?.protocol === "https:" || url?.protocol === "http:") link.href = url.href;
  image.replaceWith(link);
}

function fixLink(link: HTMLAnchorElement, options: RenderOptions) {
  const href = link.getAttribute("href") ?? "";
  if (!link.hasAttribute(ADDRESS)) link.setAttribute(ADDRESS, href);
  if (href.startsWith("#")) return;
  const url = resolveUrl(href, options.linkBase, options.repoRoot.link);
  if (url) link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
}

/** Sanitizes HTML into a detached fragment; nothing in it loads until it is inserted. */
export function sanitize(html: string): HTMLTemplateElement {
  const template = document.createElement("template");
  template.innerHTML = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button", "select", "textarea", "video", "audio", "source", "dialog"],
    FORBID_ATTR: ["style", "srcset", "popover", "background"],
  });
  return template;
}

function addHeadingIds(content: DocumentFragment) {
  const seen = new Map<string, number>();
  for (const heading of content.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const slug = heading
      .textContent!.trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
      .replace(/\s/g, "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    heading.id = count ? `${slug}-${count}` : slug;
  }
}

/** What a reader sees of a block, without the blocks nested in it. */
function lookOf(element: Element, { kind, source }: Block): string {
  if (kind === "html") return source;
  if (kind === "code") return element.textContent!;
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll(`[${BLOCK_ATTRIBUTE}]`).forEach((nested) => nested.remove());
  // Only what was around those.
  copy.querySelectorAll("pre, .diagram, table, blockquote, :scope > ul, :scope > ol").forEach((box) => box.remove());
  copy.querySelectorAll("[data-math]").forEach((math) => math.replaceChildren());
  // The header shows it for the whole column.
  copy.querySelectorAll("td").forEach((cell) => cell.removeAttribute("align"));
  // These have the version of the file in them. The address as it was written stays.
  copy.querySelectorAll("a, img").forEach((e) => ["href", "src"].forEach((name) => e.removeAttribute(name)));
  // The paragraph of an item in a list with space between its items.
  copy.querySelectorAll(":scope > p").forEach((text) => text.replaceWith(...text.childNodes));
  const look = [copy.innerHTML.replace(/\s+/g, " ").replace(/ ?(<\/?t[dh][^>]*>|<br>) ?/g, "$1").trim()];
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (box.matches("ul, ol, blockquote")) look.push(box.getAttribute("data-title") ?? "in");
  }
  const list = element.parentElement;
  if (kind === "li" && list?.matches("ol")) {
    // Lists count by themselves, whatever the numbers in the source are.
    look.push("ol", element === list.firstElementChild ? (list.getAttribute("start") ?? "") : "");
  }
  return look.join("\n");
}

export function renderMarkdown(source: string, options: RenderOptions): RenderedDocument {
  const lines = source.split("\n");
  const blocks: Block[] = [];
  const kept: string[] = [];
  const env: RenderEnv = {
    keep: (text) => kept.push(text) - 1,
    addBlock(kind, [from, to]) {
      while (to > from + 1 && !lines[to - 1]?.trim()) to--;
      const id = `${options.side}-${blocks.length}`;
      const text = lines.slice(from, to).join("\n");
      blocks.push({ id, side: options.side, kind, start: from + 1, end: to, source: text, look: text });
      return id;
    },
  };
  const { content } = sanitize(md.render(source, env));
  for (const name of KEPT) {
    for (const element of content.querySelectorAll(`[${name}]`)) {
      const text = kept[Number(element.getAttribute(name))];
      if (text === undefined) element.removeAttribute(name);
      else element.setAttribute(name, text);
    }
  }
  content.querySelectorAll("img").forEach((image) => fixImage(image, options));
  content.querySelectorAll("a").forEach((link) => fixLink(link, options));
  addHeadingIds(content);
  drawMath(content);

  // Code lines are numbered while rendering, after the other blocks. Sanitizing may
  // also have dropped elements. The document itself has the final say on both.
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const elements = [...content.querySelectorAll(`[${BLOCK_ATTRIBUTE}]`)];
  return {
    content,
    blocks: elements.flatMap((element) => {
      const block = byId.get(element.getAttribute(BLOCK_ATTRIBUTE)!);
      return block ? [{ ...block, look: lookOf(element, block) }] : [];
    }),
  };
}
