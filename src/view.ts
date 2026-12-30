import { type Change, showComparisons } from "./compare";
import { countHiddenChanges, type OldVersions, showChanges } from "./changes";
import { drawDiagrams } from "./diagrams";
import { h } from "./dom";
import {
  type Comparison,
  fileUrl,
  type LineRange,
  type MarkdownFile,
  type ProxiedImages,
  type PullRequest,
  type Side,
} from "./github";
import { icon } from "./icons";
import { type Block, BLOCK_ATTRIBUTE, type RenderedDocument, renderMarkdown } from "./markdown";
import {
  collapsedCells,
  expandThreads,
  insertText,
  MARKERS,
  openCommentForm,
  positionOf,
} from "./native";
import { type Insertion, lineRanges, ownTextNodes, quote, selectedLines, suggestion } from "./text";
import { mathCss } from "./math";
import css from "./view.css";

const SELECTOR = `[${BLOCK_ATTRIBUTE}]`;
const READING = "data-mdma-reading";
const HIGHLIGHT = "gh-mdma-target";

export interface FileSources {
  file: MarkdownFile;
  base: string | null;
  head: string | null;
  proxiedImages: Record<Side, ProxiedImages>;
}

interface Target extends LineRange {
  side: Side;
  /** The comment form goes below this element. */
  element: Element;
  quote?: string;
}

export interface View {
  table: Element;
  dispose(): void;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function iconButton(name: Parameters<typeof icon>[0], label: string) {
  return h("button", { type: "button", className: "icon", title: label, ariaLabel: label }, icon(name));
}

/** Adds an element below a block, in the form its parent allows. */
function insertBelow(element: Element, slot: HTMLElement): HTMLElement {
  if (element.matches("tr")) {
    const row = h("tr", { className: "slot-row" }, h("td", { colSpan: 100 }, slot));
    element.after(row);
    return row;
  }
  if (element.matches("li")) {
    const nested = [...element.children].find((child) => child.matches(SELECTOR) || child.querySelector(SELECTOR));
    if (nested) nested.before(slot);
    else element.append(slot);
    return slot;
  }
  element.after(slot);
  return slot;
}

function render(pr: PullRequest, comparison: Comparison, { file, base, head, proxiedImages }: FileSources) {
  const renderSide = (source: string, side: Side, path: string): RenderedDocument => {
    const oid = side === "base" ? comparison.baseOid : comparison.headOid;
    const root = (route: "blob" | "raw") => fileUrl(pr, route, oid, "").replace(/\/$/, "");
    return renderMarkdown(source, {
      side,
      linkBase: fileUrl(pr, "blob", oid, path),
      imageBase: fileUrl(pr, "raw", oid, path),
      repoRoot: { link: root("blob"), image: root("raw") },
      proxiedImages: proxiedImages[side],
    });
  };
  const baseDocument = base === null ? null : renderSide(base, "base", file.basePath);
  const headDocument = head === null ? null : renderSide(head, "head", file.path);
  const shown = (headDocument ?? baseDocument)!;
  const blocks = [...(baseDocument?.blocks ?? []), ...(headDocument?.blocks ?? [])];
  if (!baseDocument || !headDocument) {
    const elements = [...shown.content.querySelectorAll(SELECTOR)];
    const byId = new Map(elements.map((e) => [e.getAttribute(BLOCK_ATTRIBUTE)!, e]));
    return { content: shown.content, blocks, elements: byId, hidden: 0, olds: new Map() as OldVersions };
  }
  const hidden = countHiddenChanges(base!, head!, baseDocument.blocks, headDocument.blocks);
  const olds: OldVersions = new Map();
  const elements = showChanges(headDocument, baseDocument, olds);
  return { content: shown.content, blocks, elements, hidden, olds };
}

/** Shows the rendered file in place of GitHub's diff table, inside the same box. */
export function mountView(
  pr: PullRequest,
  comparison: Comparison,
  sources: FileSources,
  container: HTMLElement,
  table: HTMLElement,
): View {
  const { content, blocks, elements, hidden, olds } = render(pr, comparison, sources);
  const blocksById = new Map(blocks.map((block) => [block.id, block]));
  const lines = {
    base: sources.base?.split("\n") ?? [],
    head: sources.head?.split("\n") ?? [],
  };

  // Focusable, because the reader's keys work while the focus is in it.
  const article = h("article", { tabIndex: 0, ariaLabel: sources.file.path }, content);
  const outline = h("nav", { ariaLabel: "Outline" });
  const previous = iconButton("chevronUp", "Previous change");
  const next = iconButton("chevronDown", "Next change");
  const toggle = iconButton("eyeClosed", "Show all changes");
  const tools = h("div", { className: "tools" });
  const add = h("button", { type: "button", className: "add", hidden: true }, icon("plus"));
  const quotedLines = h("span", { className: "lines" });
  const addQuote = h("button", { type: "button" }, icon("quote"), "Quote");
  const addSuggestion = h("button", { type: "button" }, icon("suggest"), "Suggest");
  const addSelection = h(
    "div",
    { className: "add-selection", hidden: true },
    addQuote,
    addSuggestion,
    quotedLines,
  );
  const aside = h("aside", {}, tools, outline);
  const notice =
    hidden > 0 &&
    h(
      "p",
      { className: "notice" },
      icon("info"),
      h("span", {
        textContent: `${plural(hidden, "changed line")} can't be seen here, such as HTML comments or link definitions. Check the source diff.`,
      }),
    );
  const root = h(
    "div",
    { className: "view" },
    // Before the outline, which can take many presses of Tab to pass.
    h("div", { className: "document" }, notice, article),
    aside,
    add,
    addSelection,
  );
  const host = h("gh-mdma-view" as "div");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(h("style", { textContent: mathCss() + css }), root);

  const changes = showComparisons(
    root,
    article,
    olds,
    () => {
      placeBoxes();
      updateToggle();
    },
    (change) => holdChange(change),
  );

  // --- GitHub's threads and comment forms ---

  /** Space in the document that a box from GitHub's table is shown over, by table cell. */
  const slots = new Map<HTMLElement, { slot: HTMLElement; inserted: HTMLElement; element: Element }>();
  const pending = new Set<HTMLElement>();
  const resizes = new ResizeObserver(() => {
    placeBoxes();
    // Images that load late move the selected text.
    if (!addSelection.hidden) offerSelection();
  });

  /** The element for a line, or for the closest text above it. */
  function elementAt(side: Side, line: number): Element | null {
    let best: Block | null = null;
    for (const block of blocks) {
      if (block.side !== side || block.start > line || !elements.has(block.id)) continue;
      if (!best || block.start >= best.start) best = block;
    }
    const element = best && elements.get(best.id)!;
    if (!element) return null;
    // A thread on the old text stays with it.
    const old = olds.get(element)?.find((version) => version.getAttribute(BLOCK_ATTRIBUTE) === best!.id);
    return old ?? element;
  }

  function addSlot(cell: HTMLElement, element: Element) {
    slots.get(cell)?.inserted.remove();
    const change = changes.of(element);
    if (change && (element.matches(".removed") || !element.isConnected)) changes.setOpen([change], true);
    for (let box = element.closest("details"); box; box = box.parentElement!.closest("details")) {
      box.open = true;
    }
    const slot = h("div", { className: "slot" });
    slots.set(cell, { slot, inserted: insertBelow(element, slot), element });
  }

  function removeSlot(cell: HTMLElement) {
    const { inserted, element } = slots.get(cell) ?? {};
    slots.delete(cell);
    inserted?.remove();
    const change = element && changes.of(element);
    if (change) changes.tidy(change);
  }

  function placeBoxes() {
    changes.place();
    for (const [cell, { slot }] of slots) {
      const box = cell.querySelector<HTMLElement>(MARKERS);
      slot.style.height = `${box?.offsetHeight ?? 0}px`;
    }
    const origin = table.getBoundingClientRect();
    const column = article.getBoundingClientRect();
    for (const [cell, { slot, element }] of slots) {
      const rect = slot.getBoundingClientRect();
      // Tables and code blocks can be narrower or wider than the text column.
      const { left, width } = element.matches("tr, .line") ? column : rect;
      cell.style.setProperty("--mdma-top", `${rect.top - origin.top}px`);
      cell.style.setProperty("--mdma-left", `${left - origin.left}px`);
      cell.style.setProperty("--mdma-width", `${width}px`);
      // In a section that the viewer has collapsed.
      const isShown = slot.checkVisibility();
      cell.style.setProperty("--mdma-visibility", isShown ? "visible" : "hidden");
    }
  }

  function syncBoxes() {
    const found = new Set<HTMLElement>();
    for (const box of table.querySelectorAll<HTMLElement>(MARKERS)) {
      const cell = box.closest("td");
      const position = cell && positionOf(cell);
      if (!position) continue;
      found.add(cell);
      pending.delete(cell);
      resizes.observe(box);
      if (slots.has(cell)) continue;
      const element = elementAt(position.side, position.line) ?? article.firstElementChild;
      if (element) addSlot(cell, element);
    }
    for (const cell of [...slots.keys()]) {
      if (!found.has(cell) && !pending.has(cell)) removeSlot(cell);
    }
    placeBoxes();
    countThreads();
    expandCollapsed();
    if (returnTo && !table.querySelector('[data-marker-id="new-comment"]')) {
      // The form took the focus with it, unless the viewer has moved on.
      if (document.activeElement === document.body) focusNear(returnTo);
      returnTo = null;
    }
  }

  // GitHub shows its buttons on one line at a time, so its table is used for one thing at a time.
  let tableIsFree: Promise<unknown> = Promise.resolve();
  function useTable<T>(action: () => Promise<T>): Promise<T> {
    const result = tableIsFree.then(action);
    tableIsFree = result.catch(() => {});
    return result;
  }

  /** The reader has no room for avatars on a line, so threads are always shown in full. */
  const expanding = new Set<HTMLElement>();
  function expandCollapsed() {
    const collapsed = new Set(collapsedCells(table));
    // One that opened may be collapsed again later; one that would not open is left alone.
    for (const cell of expanding) if (!collapsed.has(cell)) expanding.delete(cell);
    for (const cell of collapsed) {
      if (expanding.has(cell)) continue;
      expanding.add(cell);
      useTable(() => expandThreads(cell));
    }
  }

  const boxChanges = new MutationObserver(syncBoxes);

  // --- Choosing what to comment on ---

  let hovered: Target | null = null;
  let hoveredText: Range | null = null;
  let selected: Target | null = null;
  let isOpening = false;
  /** The block to go back to when a form that was opened with a key closes. */
  let returnTo: Element | null = null;

  const blockOf = (element: Element | null | undefined) =>
    blocksById.get(element?.getAttribute(BLOCK_ATTRIBUTE) ?? "") ?? null;

  async function comment({ side, start, end, element }: Target, insertion?: Insertion) {
    if (isOpening) return;
    const block = focusedBlock();
    isOpening = true;
    hideAdd();
    addSelection.hidden = true;
    root.classList.add("busy");
    shadow.querySelector(".error")?.remove();
    let cell: HTMLElement | null = null;
    try {
      const input = await useTable(() =>
        openCommentForm(container, table, side, { start, end }, lines[side], (target) => {
          cell = target;
          pending.add(target);
          // With the slot in place first, GitHub's focus does not scroll the page away.
          addSlot(target, element);
          placeBoxes();
        }),
      );
      if (insertion) insertText(input, insertion.text, insertion.caret);
      returnTo = block;
    } catch (error) {
      if (cell) pending.delete(cell);
      const text = error instanceof Error ? error.message : String(error);
      const message = h("p", { className: "error", textContent: text });
      message.setAttribute("role", "alert");
      insertBelow(element, message);
      syncBoxes();
    } finally {
      isOpening = false;
      root.classList.remove("busy");
    }
  }

  function hideAdd() {
    add.hidden = true;
    CSS.highlights.delete(HIGHLIGHT);
  }

  const nameLines = ({ start, end }: LineRange) =>
    start === end ? `line ${start}` : `lines ${start}–${end}`;

  // The button belongs to the row of text under the pointer, and to the source line that
  // row starts with: a paragraph can be written over several lines.
  article.addEventListener("mousemove", (event) => {
    const element = (event.target as Element).closest(SELECTOR);
    const block = blockOf(element);
    if (!element || !block || isOpening) return;
    const rows = lineRanges(element, block).flatMap((line) =>
      [...line.range.getClientRects()].map((rect) => ({ line, rect })),
    );
    const row = rows
      .filter(({ rect }) => rect.top <= event.clientY && event.clientY <= rect.bottom)
      .sort((a, b) => a.rect.left - b.rect.left)[0];
    const { line, rect } = row ?? rows[0] ?? {};
    const { start, end } = line ?? block;
    hovered = { side: block.side, start, end, element };
    hoveredText = line?.range ?? null;
    const area = root.getBoundingClientRect();
    add.hidden = false;
    // Centered on the row of text.
    const top = rect ? rect.top + (rect.height - add.offsetHeight) / 2 : element.getBoundingClientRect().top;
    add.style.top = `${top - area.top}px`;
    add.style.left = `${article.getBoundingClientRect().left - area.left - 40}px`;
    add.title = add.ariaLabel = `Comment on ${nameLines(hovered)}`;
  });
  root.addEventListener("mouseleave", hideAdd);
  add.onmouseenter = () => {
    if (hoveredText) CSS.highlights.set(HIGHLIGHT, new Highlight(hoveredText));
  };
  add.onmouseleave = () => CSS.highlights.delete(HIGHLIGHT);
  add.onclick = () => hovered && comment(hovered);

  // Chrome exposes selections inside a shadow tree on the shadow root.
  const getSelection = () =>
    (shadow as unknown as { getSelection(): Selection | null }).getSelection();

  function targetFromSelection(): { target: Target; rect: DOMRect } | null {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (!article.contains(range.commonAncestorContainer)) return null;
    const touched = [...article.querySelectorAll(SELECTOR)].filter((element) => {
      // Ignore blocks the selection only touches at their edge.
      const own = document.createRange();
      own.selectNodeContents(element);
      return (
        range.compareBoundaryPoints(Range.END_TO_START, own) < 0 &&
        range.compareBoundaryPoints(Range.START_TO_END, own) > 0
      );
    });
    // An item that merely contains the selected nested item is not itself selected.
    const startsIn = range.startContainer.parentElement?.closest(SELECTOR);
    const picked = touched.filter(
      (element) =>
        element === startsIn ||
        !touched.some((other) => other !== element && element.contains(other)),
    );
    const side = blockOf(picked.at(-1))?.side;
    // A comment is on one version of the file: the one the selection ends in.
    const parts = picked.flatMap((element) => {
      const block = blockOf(element);
      return block && block.side === side ? [{ element, block }] : [];
    });
    if (!side || parts.length === 0) return null;
    const ranges = parts.map(({ element, block }) => selectedLines(range, element, block));
    return {
      target: {
        side,
        start: Math.min(...ranges.map((lines) => lines.start)),
        end: Math.max(...ranges.map((lines) => lines.end)),
        element: picked.at(-1)!,
        quote: quote(range, parts),
      },
      // The selection's last row of text.
      rect: [...range.getClientRects()].at(-1) ?? range.getBoundingClientRect(),
    };
  }

  function offerSelection() {
    const found = targetFromSelection();
    selected = found?.target ?? null;
    addSelection.hidden = !found;
    if (!found) return;
    const area = root.getBoundingClientRect();
    const names = nameLines(found.target);
    quotedLines.textContent = names;
    addQuote.ariaLabel = `Quote and comment on ${names}`;
    addQuote.title = `${addQuote.ariaLabel} (r)`;
    addSuggestion.ariaLabel = `Suggest an edit to ${names}`;
    addSuggestion.title = `${addSuggestion.ariaLabel} (e)`;
    // Text that is gone can't be edited.
    addSuggestion.hidden = found.target.side === "base";
    // Ends where the selection does, but stays within the text column.
    const left = Math.max(
      article.getBoundingClientRect().left,
      found.rect.right - addSelection.offsetWidth,
    );
    addSelection.style.top = `${found.rect.bottom - area.top + 8}px`;
    addSelection.style.left = `${left - area.left}px`;
  }

  root.addEventListener("mouseup", (event) => {
    // The browser updates the selection after this event.
    if (!addSelection.contains(event.target as Node)) setTimeout(offerSelection);
  });
  // Keeps the selection visible until a button is pressed.
  addSelection.onmousedown = (event) => event.preventDefault();
  function quoteSelected() {
    if (!selected) return;
    const text = `${selected.quote}\n\n`;
    comment(selected, { text, caret: text.length });
  }
  function suggestSelected() {
    if (!selected || selected.side === "base") return;
    const { side, start, end } = selected;
    comment(selected, suggestion(lines[side].slice(start - 1, end)));
  }
  addQuote.onclick = quoteSelected;
  addSuggestion.onclick = suggestSelected;

  // --- Keys ---

  /** Where a selection made block by block started. */
  let anchor: Element | null = null;

  const focusedBlock = () => shadow.activeElement?.closest(SELECTOR) ?? null;
  const focusedBar = () => changes.list.find(({ bar }) => bar === shadow.activeElement);

  function focusBlock(element: Element) {
    const block = element as HTMLElement;
    block.tabIndex = -1;
    block.focus({ preventScroll: true });
    block.scrollIntoView({ block: "nearest" });
  }

  /** Focuses a block, or its change when it is old text that is not shown any more. */
  function focusNear(block: Element) {
    const change = changes.of(block);
    const isShown = (element: Element) => element.isConnected && element.checkVisibility();
    const shown = [block, ...(change?.blocks ?? [])].find(isShown);
    if (shown) focusBlock(shown);
    else change?.bar.focus({ preventScroll: true });
  }

  /** The next one from the focused block, or else from the top of the window. */
  function step(list: Element[], direction: 1 | -1): Element | undefined {
    const from = focusedBlock() ?? focusedBar()?.blocks[0];
    const shown = list.filter((element) => element.checkVisibility());
    const isAfter = (element: Element) =>
      from
        ? Boolean(from.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
        : element.getBoundingClientRect().top >= parseFloat(getComputedStyle(element).scrollMarginTop);
    if (direction === 1) return shown.find(isAfter);
    return shown.findLast((element) => element !== from && !isAfter(element));
  }

  /** Selects from the text of one block to that of another, in either order. */
  function selectBlocks(one: Element, other: Element) {
    const ranges = [one, other].map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      // An item does not include the items nested in it.
      const nodes = ownTextNodes(element);
      if (nodes.length > 0) {
        range.setStart(nodes[0]!, 0);
        range.setEnd(nodes.at(-1)!, nodes.at(-1)!.length);
      }
      return range;
    });
    ranges.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b));
    const [first, last] = [ranges[0]!, ranges[1]!];
    getSelection()?.setBaseAndExtent(
      first.startContainer, first.startOffset, last.endContainer, last.endOffset,
    );
    offerSelection();
  }

  function clearSelection() {
    anchor = null;
    getSelection()?.removeAllRanges();
    offerSelection();
  }

  /** The selection, or else the focused block. */
  function selectForKey(): boolean {
    offerSelection();
    const block = focusedBlock();
    if (!selected && block) selectBlocks(block, block);
    return selected !== null;
  }

  /** Whether the key was one of the reader's. */
  function pressKey(key: string, isShifted: boolean): boolean {
    const direction = key === "j" || key === "n" ? 1 : -1;
    switch (key) {
      case "j":
      case "k": {
        const from = focusedBlock();
        const target = step([...article.querySelectorAll(SELECTOR)], direction);
        if (!target) return true;
        if (isShifted && from) anchor ??= from;
        else clearSelection();
        focusBlock(target);
        if (anchor) selectBlocks(anchor, target);
        return true;
      }
      case "n":
      case "p": {
        const change = goToChange(direction);
        if (!change) return true;
        clearSelection();
        const block = change.blocks.find((e) => !e.matches(".removed")) ?? change.blocks[0]!;
        (block as HTMLElement).tabIndex = -1;
        (block as HTMLElement).focus({ preventScroll: true });
        return true;
      }
      case "o": {
        const block = focusedBlock();
        const change = block ? changes.of(block) : focusedBar();
        if (!change) return true;
        changes.setOpen([change], !change.isOpen);
        holdChange(change);
        // The old text may have had the focus, which the keys need.
        if (block) focusNear(block);
        return true;
      }
      case "r":
        if (selectForKey()) quoteSelected();
        return true;
      case "e":
        if (selectForKey()) suggestSelected();
        return true;
      case "enter": {
        offerSelection();
        const element = focusedBlock();
        const block = blockOf(element);
        if (selected) comment(selected);
        else if (element && block) comment({ side: block.side, start: block.start, end: block.end, element });
        return true;
      }
      case "escape":
        if (!selected) return false;
        clearSelection();
        return true;
      default:
        return false;
    }
  }

  // GitHub's forms are not in here, so nothing is taken from someone who types.
  root.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    // Links and buttons have their own use for Enter.
    if (event.key === "Enter" && (event.target as Element).closest("a, button, summary")) return;
    if (!pressKey(event.key.toLowerCase(), event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // The browser's own ways to select with keys, such as Shift and an arrow.
  root.addEventListener("keyup", (event) => {
    if (event.shiftKey && /^(Arrow|Home|End|Page)/.test(event.key)) offerSelection();
  });

  // --- Outline and changes ---

  const headings = [...article.querySelectorAll("h1, h2, h3, h4")].filter(
    (heading) => !heading.matches(".removed"),
  );
  const sectionOf = (element: Element) =>
    headings.findLastIndex(
      (heading) =>
        heading === element ||
        heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  const threadCounts = headings.map(() => {
    const number = h("span");
    return { number, label: h("span", { className: "threads", hidden: true }, icon("comment"), number) };
  });

  function buildOutline() {
    const top = Math.min(...headings.map((heading) => Number(heading.tagName[1])));
    const changeCounts = headings.map(() => 0);
    for (const { blocks } of changes.list) {
      for (const section of new Set(blocks.map(sectionOf))) {
        if (section >= 0) changeCounts[section]!++;
      }
    }
    outline.append(
      ...headings.map((heading, i) => {
        const count = changeCounts[i]!;
        const name = heading.textContent!;
        const link = h(
          "button",
          { type: "button", onclick: () => heading.scrollIntoView({ block: "start" }) },
          h("span", { className: "name", textContent: name }),
          threadCounts[i]!.label,
        );
        link.title = [name, count > 0 && plural(count, "change")].filter(Boolean).join(", ");
        link.classList.toggle("changed", count > 0);
        link.style.paddingLeft = `${12 + (Number(heading.tagName[1]) - top) * 12}px`;
        return link;
      }),
    );
  }

  /**
   * Changes the counts in place: GitHub updates its table when the mouse is pressed, and
   * a link that is replaced during a click never gets it.
   */
  function countThreads() {
    const counts = headings.map(() => 0);
    for (const [cell, { element }] of slots) {
      const section = sectionOf(element);
      if (section < 0) continue;
      counts[section]! += cell.querySelectorAll(
        '[data-marker-id]:not([data-marker-id="new-comment"])',
      ).length;
    }
    counts.forEach((count, i) => {
      const { label, number } = threadCounts[i]!;
      label.hidden = count === 0;
      number.textContent = String(count);
      label.title = plural(count, "comment thread");
    });
  }

  /** The change that was last gone to, or opened or closed by hand. */
  let current: Change | null = null;
  /** The change that opened by going to it, and closes when going on. */
  let visited: Change | null = null;

  /** Leaves a change as the viewer set it. */
  function holdChange(change: Change) {
    current = change;
    if (visited === change) visited = null;
  }

  function goToChange(direction: 1 | -1): Change | undefined {
    const from = focusedBlock();
    const isInView = (change: Change) => {
      const top = changes.topOf(change);
      return top > 0 && top < innerHeight;
    };
    const { list } = changes;
    const start =
      (from ? changes.of(from) : focusedBar()) ?? (!from && current && isInView(current) ? current : null);
    // Below GitHub's headers.
    const covered = parseFloat(getComputedStyle(list[0]?.blocks[0] ?? article).scrollMarginTop) || 0;
    const isAfter = (change: Change) =>
      from
        ? Boolean(from.compareDocumentPosition(change.blocks[0]!) & Node.DOCUMENT_POSITION_FOLLOWING)
        : changes.topOf(change) >= covered;
    const target = start
      ? list[list.indexOf(start) + direction]
      : direction === 1
        ? list.find(isAfter)
        : list.findLast((change) => !isAfter(change));
    if (!target) return;
    current = target;
    if (visited && visited !== target) changes.setOpen([visited], false);
    if (visited !== target) visited = target.isOpen ? null : target;
    changes.setOpen([target], true);
    window.scrollBy({ top: changes.topOf(target) - innerHeight / 3 });
    return target;
  }

  const isShowingAll = () => changes.list.every((change) => change.isOpen);
  function updateToggle() {
    const label = isShowingAll() ? "Hide changes" : "Show all changes";
    if (toggle.title === label) return;
    toggle.replaceChildren(icon(isShowingAll() ? "eye" : "eyeClosed"));
    toggle.title = toggle.ariaLabel = label;
  }
  previous.title += " (p)";
  next.title += " (n)";
  previous.onclick = () => goToChange(-1);
  next.onclick = () => goToChange(1);
  toggle.onclick = () => {
    visited = null;
    changes.setOpen(changes.list, !isShowingAll());
  };
  if (changes.list.length > 0) {
    tools.append(
      h("span", { className: "count", textContent: plural(changes.list.length, "change") }),
      previous,
      next,
      toggle,
    );
  }
  tools.hidden = changes.list.length === 0;
  buildOutline();
  outline.hidden = headings.length < 2;
  aside.hidden = tools.hidden && outline.hidden;

  shadow.addEventListener("click", (event) => {
    const link = (event.target as Element).closest?.('a[href^="#"]');
    if (!link) return;
    event.preventDefault();
    const id = decodeURIComponent(link.getAttribute("href")!.slice(1));
    article.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start" });
  });

  // --- Mounting ---

  const box = table.parentElement!;
  table.before(host);
  box.setAttribute(READING, "");
  const stopDiagrams = drawDiagrams(article);
  resizes.observe(article);
  // The article can move without a change of its own size.
  resizes.observe(root);
  boxChanges.observe(table, { childList: true, subtree: true });
  syncBoxes();

  return {
    table,
    dispose() {
      stopDiagrams();
      boxChanges.disconnect();
      resizes.disconnect();
      hideAdd();
      host.remove();
      box.removeAttribute(READING);
    },
  };
}
