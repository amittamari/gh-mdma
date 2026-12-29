import { diffArrays, diffLines, diffWordsWithSpace } from "diff";
import { type Block, BLOCK_ATTRIBUTE, type RenderedDocument } from "./markdown";
import { MATH, mathSource } from "./math";
import { ownTextNodes } from "./text";

const MAX_WORD_DIFF_LENGTH = 20_000;
const PAIR_LOOKAHEAD = 10;
const MIN_SIMILARITY = 0.4;

export type BlockChange =
  | { type: "same"; head: Block; base: Block }
  | { type: "added"; head: Block }
  | { type: "edited"; head: Block; base: Block }
  /** `after` is the head block that precedes the removed one, if any. */
  | { type: "removed"; base: Block; after: Block | null };

function similarity(a: string, b: string): number {
  if (a.length + b.length > MAX_WORD_DIFF_LENGTH) return 0;
  const shared = diffWordsWithSpace(a, b)
    .filter((part) => !part.added && !part.removed)
    .reduce((sum, part) => sum + part.value.trim().length, 0);
  return (2 * shared) / Math.max(1, a.trim().length + b.trim().length);
}

/** Pairs removed blocks with the added blocks that replaced them, keeping their order. */
function pairEdits(removed: Block[], added: Block[]): Map<Block, Block> {
  const pairs = new Map<Block, Block>();
  let next = 0;
  for (const head of added) {
    const index = removed
      .slice(next, next + PAIR_LOOKAHEAD)
      .findIndex(
        (base) =>
          base.kind === head.kind && similarity(base.source, head.source) >= MIN_SIMILARITY,
      );
    if (index < 0) continue;
    pairs.set(head, removed[next + index]!);
    next += index + 1;
  }
  return pairs;
}

export function compareBlocks(base: Block[], head: Block[]): BlockChange[] {
  const parts = diffArrays(base, head, {
    comparator: (a, b) => a.kind === b.kind && a.source === b.source,
  });
  const changes: BlockChange[] = [];
  let after: Block | null = null;
  let removed: Block[] = [];
  let baseIndex = 0;
  let headIndex = 0;
  const flush = (added: Block[]) => {
    const pairs = pairEdits(removed, added);
    let next = 0;
    const removeUntil = (end: number) => {
      for (; next < end; next++) changes.push({ type: "removed", base: removed[next]!, after });
    };
    for (const block of added) {
      const old = pairs.get(block);
      if (old) {
        removeUntil(removed.indexOf(old));
        next++;
        changes.push({ type: "edited", head: block, base: old });
      } else {
        changes.push({ type: "added", head: block });
      }
      after = block;
    }
    removeUntil(removed.length);
    removed = [];
  };
  for (const { removed: isRemoved, added: isAdded, count } of parts) {
    const baseBlocks = isAdded ? [] : base.slice(baseIndex, baseIndex + count);
    const headBlocks = isRemoved ? [] : head.slice(headIndex, headIndex + count);
    baseIndex += baseBlocks.length;
    headIndex += headBlocks.length;
    if (isRemoved) {
      removed.push(...baseBlocks);
    } else if (isAdded) {
      flush(headBlocks);
    } else {
      flush([]);
      headBlocks.forEach((block, i) =>
        changes.push({ type: "same", head: block, base: baseBlocks[i]! }),
      );
      after = headBlocks.at(-1) ?? after;
    }
  }
  flush([]);
  return changes;
}

/** How much of a file changed, from 0 to 1, by its lines with text. */
export function changedShare(base: string | null, head: string | null): number {
  if (base === null || head === null) return 1;
  const [before, after] = [base, head].map((source) =>
    source.split("\n").filter((line) => line.trim()),
  ) as [string[], string[]];
  let removed = 0;
  let added = 0;
  for (const part of diffArrays(before, after)) {
    if (part.removed) removed += part.count;
    if (part.added) added += part.count;
  }
  // An edited line is both removed and added, and counts once.
  return Math.max(removed, added) / Math.max(1, before.length, after.length);
}

/** Changed source lines with nothing to show for them, such as link definitions. */
export function countHiddenChanges(
  baseSource: string,
  headSource: string,
  base: Block[],
  head: Block[],
): number {
  const covered = (blocks: Block[]) => {
    const lines = new Set<number>();
    for (const { start, end } of blocks) for (let n = start; n <= end; n++) lines.add(n);
    return lines;
  };
  const visible = { base: covered(base), head: covered(head) };
  // Blank lines and table delimiter rows carry no content worth a warning.
  const isContent = (line: string) => !/^[\s|:>-]*$/.test(line);
  let baseLine = 1;
  let headLine = 1;
  let hidden = 0;
  // A last line without a line break would differ from the same line further up.
  for (const part of diffLines(`${baseSource}\n`, `${headSource}\n`)) {
    for (const line of part.value.replace(/\n$/, "").split("\n")) {
      if (part.removed && isContent(line) && !visible.base.has(baseLine)) hidden++;
      if (part.added && isContent(line) && !visible.head.has(headLine)) hidden++;
      if (!part.added) baseLine++;
      if (!part.removed) headLine++;
    }
  }
  return hidden;
}

const selector = `[${BLOCK_ATTRIBUTE}]`;

/** The block's own text, with each formula as one piece. */
function piecesOf(element: Element): (Text | Element)[] {
  return [...new Set(ownTextNodes(element).map((node) => node.parentElement!.closest(MATH) ?? node))];
}

function markWords(headElement: Element, baseElement: Element) {
  const nodes = piecesOf(headElement);
  // A formula takes part as one character, the same one wherever it has the same source.
  const symbols = new Map<string, string>();
  const formulas = new Map<string, Element>();
  const textOf = (pieces: (Text | Element)[]) =>
    pieces
      .map((piece) => {
        if (piece instanceof Text) return piece.data;
        const source = mathSource(piece);
        // From the end of a private range, away from the icon fonts that documents may use.
        const symbol = symbols.get(source) ?? String.fromCharCode(0xf8ff - symbols.size);
        symbols.set(source, symbol);
        formulas.set(symbol, piece);
        return symbol;
      })
      .join("");
  const before = textOf(piecesOf(baseElement));
  const now = textOf(nodes);
  if (before.length + now.length > MAX_WORD_DIFF_LENGTH) return;
  let node = nodes.shift();
  for (const part of diffWordsWithSpace(before, now)) {
    if (part.removed) {
      const del = document.createElement("del");
      del.className = "word-removed";
      for (const text of part.value.split(/([\ue000-\uf8ff])/)) {
        del.append(formulas.get(text)?.cloneNode(true) ?? text);
      }
      node?.before(del);
      if (!node) headElement.append(del);
      continue;
    }
    let left = part.value.length;
    while (node && left > 0) {
      const isPart: boolean = node instanceof Text && node.length > left;
      const rest: Text | Element | undefined = isPart
        ? (node as Text).splitText(left)
        : nodes.shift();
      left -= node instanceof Text ? node.length : 1;
      if (part.added) {
        const ins = document.createElement("ins");
        ins.className = "word-added";
        node.replaceWith(ins);
        ins.append(node);
      }
      node = rest;
    }
  }
}

/** A copy of a removed block's element, without the blocks nested in it. */
function cloneRemoved(element: Element, block: Block): HTMLElement {
  if (block.kind === "html") {
    const pre = document.createElement("pre");
    pre.textContent = block.source;
    pre.setAttribute(BLOCK_ATTRIBUTE, block.id);
    pre.className = "removed";
    return pre;
  }
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(selector).forEach((nested) => nested.remove());
  clone.querySelectorAll("ul:empty, ol:empty").forEach((list) => list.remove());
  clone.removeAttribute("id");
  clone.classList.add("removed");
  return clone;
}

const WRAPPERS: Record<string, string> = { li: "ul", tr: "table", code: "pre" };

/**
 * Marks the changes in the rendered head document and adds the removed blocks to it.
 * Returns the element that stands for each block of either side, by block id.
 */
export function showChanges(head: RenderedDocument, base: RenderedDocument): Map<string, Element> {
  const changes = compareBlocks(base.blocks, head.blocks);
  const root = head.content;
  const elements = new Map<string, Element>();
  for (const { content } of [base, head]) {
    for (const element of content.querySelectorAll(selector)) {
      elements.set(element.getAttribute(BLOCK_ATTRIBUTE)!, element);
    }
  }
  const find = (block: Block) => elements.get(block.id)!;
  // The element that the next removed block with the same anchor goes after.
  const tails = new Map<Block | null, { element: Element; kind: string }>();

  for (const change of changes) {
    if (change.type === "same") {
      elements.set(change.base.id, find(change.head));
      continue;
    }
    if (change.type !== "removed") {
      const element = find(change.head);
      element.classList.add(change.type);
      if (change.type === "edited" && change.head.kind !== "html") {
        markWords(element, find(change.base));
      }
      if (change.type === "edited") elements.set(change.base.id, element);
      continue;
    }
    const { base: block, after } = change;
    const original = find(block);
    const clone = cloneRemoved(original, block);
    const tail =
      tails.get(after) ?? (after && { element: find(after), kind: after.kind });
    elements.set(block.id, clone);
    tails.set(after, { element: clone, kind: block.kind });
    // Next to a block of its own kind, unless that one is in a quote and this one was not.
    const isSibling =
      tail?.kind === block.kind &&
      (block.kind in WRAPPERS ||
        tail.element.parentElement?.tagName === original.parentElement?.tagName);
    if (tail && isSibling) {
      tail.element.after(clone);
      continue;
    }
    let outer: Element = clone;
    const wrapper = WRAPPERS[block.kind];
    if (wrapper) {
      outer = document.createElement(wrapper);
      outer.append(clone);
    }
    let top = tail?.element;
    while (top?.parentElement) top = top.parentElement;
    if (top) top.after(outer);
    else root.prepend(outer);
  }
  return elements;
}
