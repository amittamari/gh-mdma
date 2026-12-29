import { countHiddenChanges, showChanges } from "./changes";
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
import { type Insertion, lineRanges, quote, selectedLines, suggestion } from "./text";
import mathCss from "temml/dist/Temml-Local.css";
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
    const nested = element.querySelector(":scope > ul, :scope > ol");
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
    return { content: shown.content, blocks, elements: byId, hidden: 0 };
  }
  const hidden = countHiddenChanges(base!, head!, baseDocument.blocks, headDocument.blocks);
  const elements = showChanges(headDocument, baseDocument);
  return { content: shown.content, blocks, elements, hidden };
}

/** Shows the rendered file in place of GitHub's diff table, inside the same box. */
export function mountView(
  pr: PullRequest,
  comparison: Comparison,
  sources: FileSources,
  container: HTMLElement,
  table: HTMLElement,
): View {
  const { content, blocks, elements, hidden } = render(pr, comparison, sources);
  const blocksById = new Map(blocks.map((block) => [block.id, block]));
  const lines = {
    base: sources.base?.split("\n") ?? [],
    head: sources.head?.split("\n") ?? [],
  };

  const article = h("article", {}, content);
  const outline = h("nav", { ariaLabel: "Outline" });
  const previous = iconButton("chevronUp", "Previous change");
  const next = iconButton("chevronDown", "Next change");
  const toggle = iconButton("eye", "Hide changes");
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
    aside,
    h("div", { className: "document" }, notice, article),
    add,
    addSelection,
  );
  const host = h("gh-mdma-view" as "div");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(h("style", { textContent: mathCss + css }), root);

  // --- GitHub's threads and comment forms ---

  /** Space in the document that a box from GitHub's table is shown over, by table cell. */
  const slots = new Map<HTMLElement, { slot: HTMLElement; inserted: HTMLElement; element: Element }>();
  const pending = new Set<HTMLElement>();
  const resizes = new ResizeObserver(() => placeBoxes());

  /** The element for a line, or for the closest text above it. */
  function elementAt(side: Side, line: number): Element | null {
    let best: Block | null = null;
    for (const block of blocks) {
      if (block.side !== side || block.start > line || !elements.has(block.id)) continue;
      if (!best || block.start >= best.start) best = block;
    }
    return best && elements.get(best.id)!;
  }

  function addSlot(cell: HTMLElement, element: Element) {
    removeSlot(cell);
    const slot = h("div", { className: "slot" });
    slots.set(cell, { slot, inserted: insertBelow(element, slot), element });
  }

  function removeSlot(cell: HTMLElement) {
    slots.get(cell)?.inserted.remove();
    slots.delete(cell);
  }

  function placeBoxes() {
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

  const blockOf = (element: Element | null | undefined) =>
    blocksById.get(element?.getAttribute(BLOCK_ATTRIBUTE) ?? "") ?? null;

  async function comment({ side, start, end, element }: Target, insertion?: Insertion) {
    if (isOpening) return;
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

  function targetFromSelection(): { target: Target; rect: DOMRect } | null {
    // Chrome exposes selections inside a shadow tree on the shadow root.
    const selection = (shadow as unknown as { getSelection(): Selection | null }).getSelection();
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

  root.addEventListener("mouseup", (event) => {
    if (addSelection.contains(event.target as Node)) return;
    // The browser updates the selection after this event.
    setTimeout(() => {
      const found = targetFromSelection();
      selected = found?.target ?? null;
      addSelection.hidden = !found;
      if (!found) return;
      const area = root.getBoundingClientRect();
      quotedLines.textContent = nameLines(found.target);
      addQuote.title = addQuote.ariaLabel = `Quote and comment on ${nameLines(found.target)}`;
      addSuggestion.title = addSuggestion.ariaLabel = `Suggest an edit to ${nameLines(found.target)}`;
      // Text that is gone can't be edited.
      addSuggestion.hidden = found.target.side === "base";
      // Ends where the selection does, but stays within the text column.
      const left = Math.max(
        article.getBoundingClientRect().left,
        found.rect.right - addSelection.offsetWidth,
      );
      addSelection.style.top = `${found.rect.bottom - area.top + 8}px`;
      addSelection.style.left = `${left - area.left}px`;
    });
  });
  // Keeps the selection visible until a button is pressed.
  addSelection.onmousedown = (event) => event.preventDefault();
  addQuote.onclick = () => {
    if (!selected) return;
    const text = `${selected.quote}\n\n`;
    comment(selected, { text, caret: text.length });
  };
  addSuggestion.onclick = () => {
    if (!selected) return;
    const { side, start, end } = selected;
    comment(selected, suggestion(lines[side].slice(start - 1, end)));
  };

  // --- Outline and changes ---

  const headings = [...article.querySelectorAll("h1, h2, h3, h4")].filter(
    (heading) => !heading.matches(".removed"),
  );
  const isChanged = (element?: Element) => Boolean(element?.matches(".added, .edited, .removed"));
  /** Neighbouring changed blocks count as one change. */
  const changes = [...article.querySelectorAll(SELECTOR)].filter(
    (element, i, all) => isChanged(element) && !isChanged(all[i - 1]),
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
    for (const change of changes) {
      const section = sectionOf(change);
      if (section >= 0) changeCounts[section]!++;
    }
    outline.append(
      ...headings.map((heading, i) => {
        const count = changeCounts[i]!;
        const name = heading.cloneNode(true) as Element;
        name.querySelectorAll(".word-removed").forEach((element) => element.remove());
        const link = h(
          "button",
          { type: "button", onclick: () => heading.scrollIntoView({ block: "start" }) },
          h("span", { className: "name", textContent: name.textContent }),
          threadCounts[i]!.label,
        );
        link.title = [name.textContent, count > 0 && plural(count, "change")].filter(Boolean).join(", ");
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

  function goToChange(direction: 1 | -1) {
    const line = window.innerHeight / 3;
    const offset = (element: Element) => element.getBoundingClientRect().top - line;
    const target =
      direction === 1
        ? changes.find((element) => offset(element) > 5)
        : changes.findLast((element) => offset(element) < -5);
    if (target) window.scrollBy({ top: offset(target) });
  }
  previous.onclick = () => goToChange(-1);
  next.onclick = () => goToChange(1);
  toggle.onclick = () => {
    const isHidden = root.classList.toggle("hide-changes");
    toggle.replaceChildren(icon(isHidden ? "eyeClosed" : "eye"));
    toggle.title = toggle.ariaLabel = isHidden ? "Show changes" : "Hide changes";
    placeBoxes();
  };
  if (changes.length > 0) {
    tools.append(
      h("span", { className: "count", textContent: plural(changes.length, "change") }),
      previous,
      next,
      toggle,
    );
  }
  tools.hidden = changes.length === 0;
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
  resizes.observe(article);
  boxChanges.observe(table, { childList: true, subtree: true });
  syncBoxes();

  return {
    table,
    dispose() {
      boxChanges.disconnect();
      resizes.disconnect();
      hideAdd();
      host.remove();
      box.removeAttribute(READING);
    },
  };
}
