import { diffArrays, diffLines, diffWordsWithSpace } from "diff";
import { DIAGRAM } from "./diagrams";
import { ADDRESS, type Block, BLOCK_ATTRIBUTE, type RenderedDocument } from "./markdown";
import { MATH, mathSource } from "./math";
import { ownTextNodes } from "./text";

const MAX_WORD_DIFF_LENGTH = 20_000;
const MAX_PAIR_DISTANCE = 100;
const MIN_SIMILARITY = 0.4;

export type BlockChange =
  | { type: "same"; head: Block; base: Block }
  | { type: "added"; head: Block }
  | { type: "edited"; head: Block; base: Block }
  | { type: "removed"; base: Block };

/** How much of two texts is the same words in the same order, from 0 to 1. */
function similarity(a: string, b: string): number {
  if (a.length + b.length > MAX_WORD_DIFF_LENGTH) return 0;
  const shared = diffWordsWithSpace(a, b)
    .filter((part) => !part.added && !part.removed)
    .reduce((sum, part) => sum + part.value.trim().length, 0);
  return (2 * shared) / Math.max(1, a.trim().length + b.trim().length);
}

interface WordCounts {
  words: Map<string, number>;
  size: number;
}

/** Words, or characters in scripts that put no spaces between words. */
const WORD =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{M}\p{N}_]+|\S/gu;

function countWords(text: string): WordCounts {
  const words = new Map<string, number>();
  let size = 0;
  for (const [word] of text.matchAll(WORD)) {
    words.set(word, (words.get(word) ?? 0) + 1);
    size += word.length;
  }
  return { words, size };
}

/** Like `similarity`, but in any order, which is quick enough to try many pairs. */
function overlap(a: WordCounts, b: WordCounts): number {
  let shared = 0;
  for (const [word, count] of a.words) shared += word.length * Math.min(count, b.words.get(word) ?? 0);
  return (2 * shared) / Math.max(1, a.size + b.size);
}

/** Pairs removed blocks with the added blocks that replaced them, keeping their order. */
function pairEdits(removed: Block[], added: Block[]): Map<Block, Block> {
  const pairs = new Map<Block, Block>();
  if (removed.length === 0 || added.length === 0) return pairs;
  const [olds, news] = [removed, added].map((blocks) => blocks.map((block) => countWords(block.source)));
  const scoreOf = (i: number, j: number) => {
    if (Math.abs(i - j) > MAX_PAIR_DISTANCE || removed[i]!.kind !== added[j]!.kind) return 0;
    const score = overlap(olds![i]!, news![j]!);
    // Squared, so that one good pair wins from two poor ones.
    return score < MIN_SIMILARITY ? 0 : score ** 2;
  };
  // The best total for the blocks from `i` and `j` on.
  const best = Array.from({ length: removed.length + 1 }, () => new Float64Array(added.length + 1));
  for (let i = removed.length - 1; i >= 0; i--) {
    for (let j = added.length - 1; j >= 0; j--) {
      const score = scoreOf(i, j);
      const pair = score && score + best[i + 1]![j + 1]!;
      best[i]![j] = Math.max(pair, best[i + 1]![j]!, best[i]![j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < removed.length && j < added.length; ) {
    const score = scoreOf(i, j);
    if (score && best[i]![j] === score + best[i + 1]![j + 1]!) {
      const [base, head] = [removed[i++]!, added[j++]!];
      if (similarity(base.source, head.source) >= MIN_SIMILARITY) pairs.set(head, base);
    } else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  }
  return pairs;
}

/** The changes in order, with removed blocks before the added ones that came in their place. */
export function compareBlocks(base: Block[], head: Block[]): BlockChange[] {
  const parts = diffArrays(base, head, {
    comparator: (a, b) => a.kind === b.kind && a.look === b.look,
  });
  const changes: BlockChange[] = [];
  let removed: Block[] = [];
  let baseIndex = 0;
  let headIndex = 0;
  const flush = (added: Block[]) => {
    const pairs = pairEdits(removed, added);
    let next = 0;
    let waiting: Block[] = [];
    const release = (end: number) => {
      for (; next < end; next++) changes.push({ type: "removed", base: removed[next]! });
      changes.push(...waiting.map((block) => ({ type: "added" as const, head: block })));
      waiting = [];
    };
    for (const block of added) {
      const old = pairs.get(block);
      if (!old) {
        waiting.push(block);
        continue;
      }
      release(removed.indexOf(old));
      next++;
      changes.push({ type: "edited", head: block, base: old });
    }
    release(removed.length);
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
    }
  }
  flush([]);
  return changes;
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
    for (const { start, end, kind, source } of blocks) {
      const text = source.split("\n");
      const isSource = ["code", "html"].includes(kind);
      // Comments inside text are not shown.
      for (let n = start; n <= end; n++) if (isSource || !text[n - start]?.includes("<!--")) lines.add(n);
    }
    return lines;
  };
  const sides = [
    { lines: baseSource.split("\n"), visible: covered(base), changed: new Set<number>() },
    { lines: headSource.split("\n"), visible: covered(head), changed: new Set<number>() },
  ] as const;
  let baseLine = 1;
  let headLine = 1;
  // A last line without a line break would differ from the same line further up.
  for (const part of diffLines(`${baseSource}\n`, `${headSource}\n`)) {
    for (let i = 0; i < part.count; i++) {
      if (part.removed) sides[0].changed.add(baseLine);
      if (part.added) sides[1].changed.add(headLine);
      if (!part.added) baseLine++;
      if (!part.removed) headLine++;
    }
  }
  let hidden = 0;
  for (const { lines, visible, changed } of sides) {
    const isShown = (n: number) => changed.has(n) && visible.has(n);
    const shownTags = new Set(
      [...changed].filter(isShown).flatMap((n) => [...lines[n - 1]!.matchAll(/<([a-z][\w-]*)/gi)].map((tag) => tag[1])),
    );
    for (const n of changed) {
      const line = lines[n - 1] ?? "";
      // Blank lines and table delimiter rows carry no content worth a warning.
      if (visible.has(n) || /^[\s|:>-]*$/.test(line)) continue;
      // The end of a section that is marked itself.
      const closing = /^\s*<\/([\w-]+)>\s*$/.exec(line)?.[1];
      if (closing && shownTags.has(closing)) continue;
      // The fence of code that is marked itself.
      if (/^[\s>]*(`{3,}|~{3,})/.test(line) && (isShown(n - 1) || isShown(n + 1))) continue;
      hidden++;
    }
  }
  return hidden;
}

/** Unchanged text, or what was removed and what came in its place. */
type Piece = { same: string } | { del: string; ins: string };

const MAX_ABSORBED = 40;
const FORMULA = /[\ue000-\uf8ff]/;
/** The parts of a number, date or name on either side of a change inside it. */
const WORD_BEFORE = /[\p{L}\p{N}](?:[\p{L}\p{N}]|[.:/-](?=[\p{L}\p{N}]|$))*$/u;
const WORD_AFTER = /^(?:[.:/-]?[\p{L}\p{N}])+%?|^%/u;

/**
 * Compares words, and then joins what a reader sees as one change: words that a rewritten
 * phrase shares with the old one by chance, and the parts of a number or date.
 */
export function compareWords(before: string, now: string): Piece[] {
  const pieces: Piece[] = [];
  for (const { value, added, removed } of diffWordsWithSpace(before, now)) {
    const last = pieces.at(-1);
    if (!added && !removed) pieces.push({ same: value });
    else if (last && "del" in last) last[added ? "ins" : "del"] += value;
    else pieces.push({ del: removed ? value : "", ins: added ? value : "" });
  }
  // Whole numbers, dates and names.
  for (const [i, piece] of pieces.entries()) {
    if (!("del" in piece)) continue;
    const [left, right] = [pieces[i - 1], pieces[i + 1]];
    const sides = [piece.del, piece.ins].filter(Boolean);
    if (left && "same" in left && sides.some((text) => /^[.:/-]?[\p{L}\p{N}]/u.test(text))) {
      const part = WORD_BEFORE.exec(left.same)?.[0] ?? "";
      left.same = left.same.slice(0, left.same.length - part.length);
      piece.del = part + piece.del;
      piece.ins = part + piece.ins;
    }
    if (right && "same" in right && sides.some((text) => /[\p{L}\p{N}]$/u.test(text))) {
      const part = WORD_AFTER.exec(right.same)?.[0] ?? "";
      right.same = right.same.slice(part.length);
      piece.del += part;
      piece.ins += part;
    }
  }
  const size = (piece?: Piece) => (piece && "del" in piece ? Math.max(piece.del.length, piece.ins.length) : 0);
  for (let i = 1; i < pieces.length - 1; ) {
    const [left, middle, right] = [pieces[i - 1]!, pieces[i]!, pieces[i + 1]!];
    const isChance =
      "same" in middle &&
      !FORMULA.test(middle.same) &&
      middle.same.length <= Math.min(MAX_ABSORBED, size(left), size(right));
    if (!isChance || !("del" in left) || !("del" in right)) {
      i++;
      continue;
    }
    pieces.splice(i - 1, 3, {
      del: left.del + middle.same + right.del,
      ins: left.ins + middle.same + right.ins,
    });
    // The larger change may now reach over the text before it.
    i = Math.max(1, i - 2);
  }
  return pieces.filter((piece) => "del" in piece || piece.same);
}

const SELECTOR = `[${BLOCK_ATTRIBUTE}]`;

/** Something that can be marked as changed. */
type Mark = Text | Element;

/** The block's own text, with each formula and image as one piece. */
function piecesOf(element: Element): Mark[] {
  const texts = ownTextNodes(element)
    // Between the cells of a row there is nothing to mark.
    .filter((node) => !node.parentElement!.matches("tr"))
    .map((node) => node.parentElement!.closest(MATH) ?? node);
  const images = [...element.querySelectorAll("img")].filter((image) => image.closest(SELECTOR) === element);
  const pieces = [...new Set<Mark>([...texts, ...images])];
  if (images.length === 0) return pieces;
  return pieces.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

const lengthOf = (piece: Mark) => (piece instanceof Text ? piece.length : 1);

/** What a reader sees of a text besides its words: bold, a link's address, and so on. */
function formatOf(piece: Mark, block: Element): string {
  const format: string[] = [];
  for (let e = piece.parentElement; e && e !== block; e = e.parentElement) {
    if (e.matches("td, th")) format.push(e.getAttribute("align") ?? "");
    // Spans color code, and are the reader's own.
    else if (!e.matches("span, .word-added, .word-old")) format.push(e.tagName + (e.getAttribute(ADDRESS) ?? ""));
  }
  return format.join(" ");
}

const cellsOf = (row: Element) => [...row.children].filter((cell) => cell.matches("td, th"));

/** The cell of the other row that each cell of `row` is compared with. */
function matchCells(row: Element, other: Element): Map<Element, Element> {
  const [cells, others] = [cellsOf(row), cellsOf(other)];
  if (cells.length === others.length) return new Map(cells.map((cell, i) => [cell, others[i]!]));
  const pairs = new Map<Element, Element>();
  let [i, j] = [0, 0];
  let gone = 0;
  const parts = diffArrays(others, cells, {
    comparator: (a, b) => a.textContent!.trim() === b.textContent!.trim(),
  });
  for (const { added, removed, count } of parts) {
    if (removed) {
      gone = count;
      j += count;
      continue;
    }
    for (let n = 0; n < count; n++, i++) {
      if (!added) pairs.set(cells[i]!, others[j++]!);
      else if (n < gone) pairs.set(cells[i]!, others[j - gone + n]!);
    }
    gone = 0;
  }
  return pairs;
}

/** Marks what is in a block and not in its other version. */
function markWords(block: Element, other: Element, name: "word-added" | "word-old") {
  const [pieces, otherPieces] = [piecesOf(block), piecesOf(other)];
  if (!block.matches("tr")) {
    markPieces(block, pieces, other, otherPieces, name);
    return;
  }
  // Text never moves from one cell to another.
  const pairs = matchCells(block, other);
  for (const cell of cellsOf(block)) {
    const otherCell = pairs.get(cell);
    markPieces(
      block,
      pieces.filter((piece) => cell.contains(piece)),
      other,
      otherPieces.filter((piece) => otherCell?.contains(piece)),
      name,
    );
  }
}

function markPieces(
  block: Element,
  nodes: Mark[],
  other: Element,
  otherNodes: Mark[],
  name: "word-added" | "word-old",
) {
  // A formula or image takes part as one character, the same one wherever it is the same.
  const symbols = new Map<string, string>();
  const textOf = (pieces: Mark[]) =>
    pieces
      .map((piece) => {
        // A line break in the source is a space to the reader, except in code.
        if (piece instanceof Text) return piece.data.replace(/\n/g, " ");
        const source = piece.matches("img")
          ? `${piece.getAttribute(ADDRESS)} ${piece.getAttribute("alt")}`
          : mathSource(piece);
        // From the end of a private range, away from the icon fonts that documents may use.
        const symbol = symbols.get(source) ?? String.fromCharCode(0xf8ff - symbols.size);
        symbols.set(source, symbol);
        return symbol;
      })
      .join("");
  const formatsOf = (pieces: Mark[], element: Element) =>
    pieces.flatMap((piece) => Array<string>(lengthOf(piece)).fill(formatOf(piece, element)));
  const [before, now] = [textOf(otherNodes), textOf(nodes)];
  if (before.length + now.length > MAX_WORD_DIFF_LENGTH) return;
  const [oldFormats, formats] = [formatsOf(otherNodes, other), formatsOf(nodes, block)];
  const addresses = new Set([...other.querySelectorAll(`a[${ADDRESS}]`)].map((a) => a.getAttribute(ADDRESS)));

  let node = nodes.shift();
  const skip = (length: number, isMarked: boolean, isSameText = false) => {
    let left = length;
    while (node && left > 0) {
      const isPart: boolean = node instanceof Text && node.length > left;
      const rest: Mark | undefined = isPart ? (node as Text).splitText(left) : nodes.shift();
      left -= lengthOf(node);
      if (isMarked && (!(node instanceof Text) || node.data.trim())) {
        const link = node.parentElement!.closest(`a[${ADDRESS}]`);
        if (isSameText && link && !addresses.has(link.getAttribute(ADDRESS))) link.classList.add("moved");
        const mark = document.createElement(name === "word-old" ? "del" : "ins");
        mark.className = name;
        node.replaceWith(mark);
        mark.append(node);
      }
      node = rest;
    }
  };
  let [oldAt, at] = [0, 0];
  for (const piece of compareWords(before, now)) {
    if ("same" in piece) {
      const end = at + piece.same.length;
      while (at < end) {
        const isOther = (offset: number) => formats[at + offset] !== oldFormats[oldAt + offset];
        let length = 1;
        while (at + length < end && isOther(length) === isOther(0)) length++;
        skip(length, isOther(0), true);
        at += length;
        oldAt += length;
      }
      continue;
    }
    // Spaces around new words are not worth a mark.
    const words = piece.ins.trim();
    const start = words ? piece.ins.indexOf(words) : 0;
    skip(start, false);
    skip(words.length || piece.ins.length, words !== "");
    if (words) skip(piece.ins.length - start - words.length, false);
    at += piece.ins.length;
    oldAt += piece.del.length;
  }
}

/** HTML is shown as its source, because its tags can reach around other blocks. */
function showSource({ source }: Block, className: string): HTMLElement {
  const pre = document.createElement("pre");
  pre.textContent = source;
  pre.className = className;
  return pre;
}

/** A copy of a block's element, without the blocks nested in it. */
function copyBlock(element: Element, block: Block, className: string): HTMLElement {
  if (block.kind === "html") {
    const pre = showSource(block, className);
    pre.setAttribute(BLOCK_ATTRIBUTE, block.id);
    return pre;
  }
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(DIAGRAM).forEach((diagram) => diagram.remove());
  for (const nested of copy.querySelectorAll(SELECTOR)) {
    let gone: Element = nested;
    // With the list, table or code box around it, once that is empty.
    for (let box = gone.parentElement; box && box !== copy; box = box.parentElement) {
      const isEmpty = box.children.length === 1 && box.textContent!.trim() === gone.textContent!.trim();
      if (!isEmpty) break;
      gone = box;
    }
    gone.remove();
  }
  copy.removeAttribute("id");
  copy.classList.add(...className.split(" "));
  copy.setAttribute("aria-description", "Old version");
  return copy;
}

/** Whether a reader sees the two as the same kind of box: a list with numbers is not one with dots. */
const isAlike = (a: Element, b: Element) =>
  a.tagName === b.tagName && a.getAttribute("data-title") === b.getAttribute("data-title");

function isInAlikeBoxes(a: Element, b: Element): boolean {
  const [one, other] = [a.parentElement, b.parentElement];
  if (!one || !other) return one === other;
  return isAlike(one, other) && isInAlikeBoxes(one, other);
}

/** Fixes the numbers of list items, so that old items shown between them do not count. */
function numberItems(content: ParentNode) {
  for (const list of content.querySelectorAll<HTMLOListElement>("ol:not([reversed])")) {
    let number = list.start;
    for (const item of list.children) {
      if (!(item instanceof HTMLLIElement)) continue;
      if (item.hasAttribute("value")) number = item.value;
      item.value = number++;
    }
  }
}

/** Puts removed blocks in the new document, where the boxes they were in are now. */
class Placer {
  /** The new element for each old box that blocks can be put in. */
  private boxes = new Map<Node, ParentNode & Node>();
  /** The new element for each old block. */
  private twins = new Map<Element, Element>();
  /** The old boxes that became one new box, in order. */
  private joined = new Map<Node, Element[]>();

  constructor(base: DocumentFragment, head: DocumentFragment) {
    this.boxes.set(base, head);
  }

  private linkBox(base: Element, head: Element) {
    this.boxes.set(base, head);
    this.joined.set(head, [...(this.joined.get(head) ?? []), base]);
  }

  link(base: Element, head: Element) {
    this.twins.set(base, head);
    this.linkBox(base, head);
    let [one, other] = [base.parentElement, head.parentElement];
    while (one && other && !this.boxes.has(one) && isAlike(one, other)) {
      this.linkBox(one, other);
      [one, other] = [one.parentElement, other.parentElement];
    }
  }

  /** The new element for the last block in an old element. */
  private lastIn(old: Element): Element | undefined {
    const blocks = [...old.querySelectorAll(SELECTOR)];
    return this.twins.get(blocks.findLast((block) => this.twins.has(block)) ?? old);
  }

  /** The new element for an old one, or for the last thing in it. */
  private endOf(old: Element): Element | undefined {
    return (this.boxes.get(old) as Element | undefined) ?? this.lastIn(old);
  }

  /** What came before an old box in the new one, when that was made from several. */
  private endBefore(old: Node, box: Node): Element | undefined {
    const earlier = this.joined
      .get(box)
      ?.findLast((other) => other !== old && other.compareDocumentPosition(old) & Node.DOCUMENT_POSITION_FOLLOWING);
    return earlier && this.lastIn(earlier);
  }

  place(original: Element, copy: HTMLElement) {
    this.twins.set(original, copy);
    const isSource = (box: Element) => box.hasAttribute(BLOCK_ATTRIBUTE) && this.twins.has(box);
    let outer = copy;
    let previous: Element | undefined;
    let old: Element = original;
    for (;;) {
      let isNear = false;
      for (let e = old.previousElementSibling; e && !previous; e = e.previousElementSibling) {
        previous = this.endOf(e);
        isNear = previous !== undefined && [this.boxes.get(e), this.twins.get(e)].includes(previous);
      }
      const parent: Node = old.parentNode!;
      const box = this.boxes.get(parent);
      if (box) {
        if (!previous) previous = this.endBefore(parent, box);
        if (!isNear) while (previous && previous.parentNode !== box) previous = previous.parentElement ?? undefined;
        if (previous) previous.after(outer);
        else this.putFirst(box, outer);
        break;
      }
      old = parent as Element;
      if (isSource(old)) {
        previous ??= this.twins.get(old);
      } else if (!old.matches(`${DIAGRAM}, ${DIAGRAM} > details`)) {
        const shell = old.cloneNode(false) as HTMLElement;
        shell.removeAttribute(BLOCK_ATTRIBUTE);
        shell.removeAttribute("id");
        shell.classList.add("shell");
        shell.append(outer);
        this.boxes.set(old, shell);
        outer = shell;
      }
    }
    if (copy.tagName === original.tagName && copy.matches("li")) this.boxes.set(original, copy);
  }

  private putFirst(box: ParentNode & Node, element: Element) {
    const summary = box.querySelector(":scope > summary");
    if (summary) summary.after(element);
    else if (box instanceof HTMLLIElement) {
      // Below the item's own text.
      const next = [...box.children].find((child) =>
        child.matches(`p${SELECTOR}, ul, ol, pre, table, blockquote, div, details, hr, h1, h2, h3, h4, h5, h6`),
      );
      box.insertBefore(element, next ?? null);
    } else box.prepend(element);
  }
}

/** Shown above a changed block while its change is open. */
export type OldVersions = Map<Element, HTMLElement[]>;

/**
 * Marks the changes in the rendered head document and adds the removed blocks to it.
 * Returns the element that stands for each block of either side, by block id.
 */
export function showChanges(
  head: RenderedDocument,
  base: RenderedDocument,
  /** Gets the old version of each edited block. */
  olds: OldVersions = new Map(),
): Map<string, Element> {
  const elements = new Map<string, Element>();
  for (const { content } of [base, head]) {
    numberItems(content);
    for (const element of content.querySelectorAll(SELECTOR)) {
      elements.set(element.getAttribute(BLOCK_ATTRIBUTE)!, element);
    }
  }
  const find = (block: Block) => elements.get(block.id)!;
  const placer = new Placer(base.content, head.content);
  const removed: { block: Block; element: Element }[] = [];

  for (const change of compareBlocks(base.blocks, head.blocks)) {
    if (change.type === "removed") {
      removed.push({ block: change.base, element: find(change.base) });
      continue;
    }
    const element = find(change.head);
    if (change.type === "same") {
      placer.link(find(change.base), element);
      elements.set(change.base.id, element);
      continue;
    }
    const isHtml = change.head.kind === "html";
    if (change.type === "added") {
      element.classList.add("added");
      if (isHtml && element.querySelector(SELECTOR)) {
        element.classList.add("markup");
        olds.set(element, [showSource(change.head, "source open")]);
      }
      continue;
    }
    const old = find(change.base);
    if (isHtml) {
      const before = copyBlock(old, change.base, "old open");
      const now = showSource(change.head, "source open");
      const [oldText, text] = [before, now].map((pre) => [pre.firstChild as Text]) as [Mark[], Mark[]];
      const untouched = [new Text(change.base.source)];
      markPieces(before, oldText, now, text, "word-old");
      markPieces(now, text, before, untouched, "word-added");
      element.classList.add("markup");
      olds.set(element, [before, now]);
    } else {
      markWords(old, element, "word-old");
      markWords(element, old, "word-added");
      // The box is what changed, such as a note that is now a warning. So the old one is shown too.
      if (!isInAlikeBoxes(old, element)) {
        element.classList.add("added");
        removed.push({ block: change.base, element: old });
        continue;
      }
      olds.set(element, [copyBlock(old, change.base, "old open")]);
    }
    element.classList.add("edited");
    placer.link(old, element);
    elements.set(change.base.id, element);
  }
  for (const { block, element } of removed) {
    const copy = copyBlock(element, block, "removed");
    placer.place(element, copy);
    elements.set(block.id, copy);
  }
  return elements;
}
