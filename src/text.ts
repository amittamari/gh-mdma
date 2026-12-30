import type { LineRange } from "./github";
import { type Block, BLOCK_ATTRIBUTE } from "./markdown";
import { MATH, mathSource } from "./math";

const SELECTOR = `[${BLOCK_ATTRIBUTE}]`;
/** Things in a block that are not part of its current text. */
const EXTRAS = ".source, .slot, .slot-row, .error";

/** The block's own text nodes, without those of blocks nested in it. */
export function ownTextNodes(element: Element): Text[] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement!;
    // The space around the paragraphs of an item.
    const isSpace = parent.matches("li") && !node.data.trim() && parent.querySelector(":scope > p");
    if (parent.closest(SELECTOR) === element && !parent.closest(EXTRAS) && !isSpace) nodes.push(node);
  }
  return nodes;
}

const countBreaks = (text: string) => text.split("\n").length - 1;

/**
 * The text of each source line of a block. Rendering keeps the line breaks of a paragraph
 * in its text. When their number does not add up, the block is one unit: a single range.
 */
export function lineRanges(element: Element, block: Block): (LineRange & { range: Range })[] {
  const nodes = ownTextNodes(element);
  const text = nodes.map((node) => node.data).join("");
  const whole = document.createRange();
  whole.selectNodeContents(element);
  const isExact =
    block.end > block.start &&
    !["html", "math"].includes(block.kind) &&
    countBreaks(text.trimEnd()) === block.end - block.start;
  if (!isExact) return [{ start: block.start, end: block.end, range: whole }];

  const ranges: Range[] = [];
  let current: Range | null = null;
  const breaks = block.end - block.start;
  for (const node of nodes) {
    let from = 0;
    while (from <= node.length) {
      if (!current) {
        current = document.createRange();
        current.setStart(node, from);
      }
      const at = node.data.indexOf("\n", from);
      const isBreak = at >= 0 && ranges.length < breaks;
      current.setEnd(node, isBreak ? at : node.length);
      if (!isBreak) break;
      ranges.push(current);
      current = null;
      from = at + 1;
    }
  }
  if (current) ranges.push(current);
  return ranges.map((range, i) => ({ start: block.start + i, end: block.start + i, range }));
}

/** The source lines of a block that a selection covers. */
export function selectedLines(selection: Range, element: Element, block: Block): LineRange {
  const touched = lineRanges(element, block).filter(
    ({ range }) =>
      selection.compareBoundaryPoints(Range.END_TO_START, range) < 0 &&
      selection.compareBoundaryPoints(Range.START_TO_END, range) > 0,
  );
  return {
    start: touched[0]?.start ?? block.start,
    end: touched.at(-1)?.end ?? block.end,
  };
}

/** The selected part of a block, as Markdown on one line. */
function selectedText(selection: Range, element: Element, kind: string): string {
  const range = document.createRange();
  range.selectNodeContents(element);
  if (selection.compareBoundaryPoints(Range.START_TO_START, range) > 0) {
    range.setStart(selection.startContainer, selection.startOffset);
  }
  if (selection.compareBoundaryPoints(Range.END_TO_END, range) < 0) {
    range.setEnd(selection.endContainer, selection.endOffset);
  }
  // A formula is quoted whole.
  const mathAt = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest(MATH);
  const [first, last] = [mathAt(range.startContainer), mathAt(range.endContainer)];
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  const content = document.createElement("div");
  content.append(range.cloneContents());
  content.querySelectorAll(`${EXTRAS}, ${SELECTOR}`).forEach((extra) => extra.remove());
  if (kind === "code") return content.textContent!.replace(/\n$/, "");

  // Text that looks like a tag would vanish from the comment.
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.parentElement!.closest(`code, ${MATH}`)) node.data = node.data.replace(/<(?=[a-z/!])/gi, "\\<");
  }
  content.querySelectorAll(MATH).forEach((math) => math.replaceWith(mathSource(math)));
  content.querySelectorAll("code").forEach((code) => code.replaceWith(`\`${code.textContent}\``));
  const cells = [...content.querySelectorAll("td, th")];
  const parts = cells.length > 0 ? cells.map((cell) => cell.textContent!) : [content.textContent!];
  const text = parts.map((part) => part.replace(/\s+/g, " ").trim()).join(" | ");
  const start = selection.commonAncestorContainer;
  const isInCode = (start instanceof Element ? start : start.parentElement)?.closest("code");
  return isInCode && text ? `\`${text}\`` : text;
}

/** The selection as a Markdown quote. */
export function quote(selection: Range, picked: { element: Element; block: Block }[]): string {
  const lines: string[] = [];
  let previous = "";
  for (const { element, block } of picked) {
    const { kind } = block;
    const text = kind === "math" ? block.source : selectedText(selection, element, kind);
    if (!text.trim() && kind !== "code") continue;
    if (previous === "code" && kind !== "code") lines.push("```");
    // Items, rows and code lines stay together; other blocks are separate paragraphs.
    const isTogether = kind === previous && ["li", "tr", "code"].includes(kind);
    if (previous && !isTogether) lines.push("");
    if (kind === "code" && previous !== "code") lines.push("```");
    if (kind === "tr" && previous === "tr") lines[lines.length - 1] += "\\";
    lines.push(kind === "li" && picked.length > 1 ? `- ${text}` : text);
    previous = kind;
  }
  if (previous === "code") lines.push("```");
  const quoted = lines.join("\n").split("\n");
  return quoted.map((line) => `> ${line}`.trimEnd()).join("\n");
}

/** Text for GitHub's comment form, and where in it to start typing. */
export interface Insertion {
  text: string;
  caret: number;
}

/** Whole source lines as a GitHub suggestion, to be edited in the comment form. */
export function suggestion(lines: string[]): Insertion {
  const source = lines.join("\n");
  const runs = source.match(/`{3,}/g) ?? [];
  const fence = "`".repeat(Math.max(2, ...runs.map((run) => run.length)) + 1);
  const upToCaret = `${fence}suggestion\n${source}`;
  return { text: `${upToCaret}\n${fence}\n`, caret: upToCaret.length };
}
