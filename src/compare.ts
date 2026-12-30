// The text stays clean, with a bar beside each change. An open change has its old text above
// the new.

import type { OldVersions } from "./changes";
import { h } from "./dom";
import { BLOCK_ATTRIBUTE } from "./markdown";

const SELECTOR = `[${BLOCK_ATTRIBUTE}]`;
const CHANGED = ".added, .edited, .removed";

/** Changed blocks that follow each other. */
export interface Change {
  blocks: Element[];
  bar: HTMLButtonElement;
  isOpen: boolean;
}

export interface Changes {
  list: Change[];
  of(element: Element): Change | undefined;
  /** Also opens the sections that an open change is in, if they were closed since. */
  setOpen(changes: Change[], isOpen: boolean): void;
  /** Takes away old text that only stayed for a comment on it. */
  tidy(change: Change): void;
  /** Where a change is in the window, also when it only removes text. */
  topOf(change: Change): number;
  place(): void;
}

export function showComparisons(
  root: HTMLElement,
  article: HTMLElement,
  olds: OldVersions,
  /** After a change opened or closed. */
  onToggle: () => void,
  /** After a change opened or closed by its bar. */
  onPress: (change: Change) => void,
): Changes {
  const all = [...article.querySelectorAll(SELECTOR)];
  const gutter = h("div", { className: "gutter" });
  const list: Change[] = [];
  const byBlock = new Map<Element, Change>();
  const before = new Map<Change, Element | undefined>();
  /** Closed sections that were opened to show changes in them. */
  const openedFor = new Map<HTMLDetailsElement, Set<Change>>();
  root.append(gutter);

  all.forEach((block, i) => {
    if (!block.matches(CHANGED)) return;
    let change = byBlock.get(all[i - 1]!);
    if (!change) {
      const bar = h("button", { type: "button", className: "bar", ariaExpanded: "false" });
      change = { blocks: [], bar, isOpen: false };
      const own = change;
      bar.onclick = () => {
        setOpen([own], !own.isOpen);
        onPress(own);
      };
      before.set(change, all[i - 1]);
      list.push(change);
      gutter.append(bar);
    }
    change.blocks.push(block);
    byBlock.set(block, change);
    for (const old of olds.get(block) ?? []) byBlock.set(old, change);
  });
  for (const { blocks, bar } of list) {
    const isAll = (name: string) => blocks.every((block) => block.matches(name));
    const kind = isAll(".added") ? "new" : isAll(".removed") ? "gone" : "edit";
    bar.classList.add(kind);
    bar.title = { new: "New text", gone: "Removed text", edit: "Changed text" }[kind];
    const text = (blocks.find((block) => !block.matches(".removed")) ?? blocks[0]!).textContent!;
    bar.ariaLabel = `${bar.title}: ${text.replace(/\s+/g, " ").trim().slice(0, 60)}`;
  }

  const hasThread = (element: Element) =>
    Boolean(element.querySelector(".slot") || element.nextElementSibling?.matches(".slot, .slot-row"));

  function setOpen(changes: Change[], isOpen: boolean) {
    for (const change of changes) setOneOpen(change, isOpen);
    // Once, because it measures the whole document.
    onToggle();
  }

  function setOneOpen(change: Change, isOpen: boolean) {
    if (isOpen) for (const block of change.blocks) openSections(change, block);
    if (change.isOpen === isOpen) return;
    change.isOpen = isOpen;
    change.bar.ariaExpanded = String(isOpen);
    if (isOpen) {
      for (const block of change.blocks) {
        block.classList.add("open");
        block.before(...(olds.get(block) ?? []));
      }
    } else {
      tidy(change);
      for (const block of change.blocks) if (!block.matches(".removed")) block.classList.remove("open");
      closeSections(change);
    }
  }

  function tidy(change: Change) {
    if (change.isOpen) return;
    // Text with a thread on it stays.
    for (const block of change.blocks) {
      if (block.matches(".removed")) block.classList.toggle("open", hasThread(block));
      for (const old of olds.get(block) ?? []) if (!hasThread(old)) old.remove();
    }
  }

  function openSections(change: Change, block: Element) {
    for (let box = block.parentElement?.closest("details"); box; box = box.parentElement?.closest("details")) {
      if (box.open && !openedFor.has(box)) continue;
      openedFor.set(box, (openedFor.get(box) ?? new Set()).add(change));
      box.open = true;
    }
  }

  function closeSections(change: Change) {
    for (const [box, changes] of openedFor) {
      if (!changes.delete(change) || changes.size > 0) continue;
      openedFor.delete(box);
      // Threads stay in view, and so does the source of a diagram that can't be drawn.
      if (!box.querySelector(".slot") && !box.parentElement?.querySelector(":scope > .failure")) box.open = false;
    }
  }

  /** Top and bottom of a block's own text, without blocks nested in it. */
  function extentOf(block: Element): { top: number; bottom: number } | null {
    // In a closed section, that section stands for it.
    let element: Element | null = block;
    if (!element.checkVisibility()) {
      element = block.matches(".removed") ? null : (block.closest(".diagram") ?? block.closest("details"));
    }
    if (!element?.checkVisibility()) return null;
    const { top, bottom } = element.getBoundingClientRect();
    if (element === block && block.matches(".markup") && block.querySelector(SELECTOR)) {
      // Only its tags changed, not all that is in it.
      const summary = block.querySelector(":scope > summary");
      return { top, bottom: summary ? summary.getBoundingClientRect().bottom : Math.min(top + 20, bottom) };
    }
    if (element === block && block.matches(".markup")) {
      // One piece of HTML can have several elements.
      let last = element;
      for (let next = last.nextElementSibling; next; next = next.nextElementSibling) {
        if (next.matches(`${SELECTOR}, .slot`) || next.querySelector(SELECTOR)) break;
        last = next;
      }
      return { top, bottom: Math.max(bottom, last.getBoundingClientRect().bottom) };
    }
    const nested =
      element === block &&
      [...element.children].find(
        (child) => (child.matches(SELECTOR) || child.querySelector(SELECTOR)) && child.checkVisibility(),
      );
    return { top, bottom: nested ? nested.getBoundingClientRect().top : bottom };
  }

  function extentOfChange(change: Change): { top: number; bottom: number } {
    const elements = change.blocks.flatMap((block) => [
      ...(olds.get(block) ?? []).filter((old) => old.isConnected),
      block,
    ]);
    const extents = elements.flatMap((element) => extentOf(element) ?? []);
    if (extents.length > 0) {
      return { top: Math.min(...extents.map((e) => e.top)), bottom: Math.max(...extents.map((e) => e.bottom)) };
    }
    const previous = before.get(change);
    const edge = (previous && extentOf(previous)?.bottom) ?? article.getBoundingClientRect().top;
    return { top: edge, bottom: edge };
  }

  return {
    list,
    of: (element) => byBlock.get(element),
    setOpen,
    tidy,
    topOf: (change) => extentOfChange(change).top,
    place() {
      const area = root.getBoundingClientRect();
      gutter.style.left = `${article.getBoundingClientRect().left - area.left - 16}px`;
      const extents = list.map(extentOfChange);
      // Those in the same closed section share its height.
      const keys = extents.map(({ top, bottom }) => `${top} ${bottom}`);
      const counts = new Map<string, number>();
      for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
      const used = new Map<string, number>();
      list.forEach(({ bar }, i) => {
        const key = keys[i]!;
        const n = used.get(key) ?? 0;
        used.set(key, n + 1);
        const size = Math.max(12, extents[i]!.bottom - extents[i]!.top) / counts.get(key)!;
        const middle = (extents[i]!.top + extents[i]!.bottom) / 2;
        const top = middle + (n - counts.get(key)! / 2) * size;
        bar.style.top = `${top - area.top}px`;
        bar.style.height = `${size}px`;
      });
    },
  };
}
