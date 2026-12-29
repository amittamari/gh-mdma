// Drives GitHub's own diff table, which stays mounted but invisible under the reader.
// Everything assumed about the "Files changed" markup is here and in page.css. Class
// names there are hashed per build, so only ids and data / aria attributes are used.

import type { LineRange, Side } from "./github";

export const TABLE = "table[data-diff-anchor]";
export const HEADER = "[data-diff-header-wrapper]";
/** GitHub's box with the threads and comment form of a line, inside the line's cell. */
export const MARKERS = "[data-inline-markers]";

const SIDE_NAMES = { base: "left", head: "right" } as const;

function findCell(table: Element, kind: "text" | "line-number", side: Side, line: number) {
  return table.querySelector<HTMLElement>(
    `td[data-diff-cell="${kind}"][data-diff-side="${SIDE_NAMES[side]}"][data-line-number="${line}"]`,
  );
}

/** A button by its accessible name, which GitHub gives directly or through a tooltip. */
export function findButton(root: Element, name: string): HTMLElement | null {
  const nameOf = (button: Element) => {
    const ids = button.getAttribute("aria-labelledby");
    if (!ids) return button.getAttribute("aria-label");
    const labels = ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "");
    return labels.join(" ").trim();
  };
  return [...root.querySelectorAll("button")].find((button) => nameOf(button) === name) ?? null;
}

/** The side and line a cell belongs to. */
export function positionOf(cell: Element): { side: Side; line: number } | null {
  const line = Number(cell.getAttribute("data-line-number"));
  if (!line) return null;
  return { side: cell.getAttribute("data-diff-side") === "left" ? "base" : "head", line };
}

async function waitFor<T>(find: () => T | null | undefined, timeout: number): Promise<T | null> {
  const deadline = performance.now() + timeout;
  for (;;) {
    const found = find();
    if (found) return found;
    if (performance.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

const press = (cell: Element, shiftKey = false) => {
  const init = { bubbles: true, cancelable: true, button: 0, shiftKey };
  cell.dispatchEvent(new MouseEvent("mousedown", { ...init, buttons: 1 }));
  cell.dispatchEvent(new MouseEvent("mouseup", init));
};

const isSelected = (cell: Element) => cell.getAttribute("data-selected") === "true";

/** Selects lines the way clicking their numbers does. GitHub comments on the selection. */
async function selectLines(table: Element, side: Side, { start, end }: LineRange) {
  const first = findCell(table, "line-number", side, start);
  const last = findCell(table, "line-number", side, end);
  if (!first || !last) throw new Error("GitHub's diff has no such line.");
  const selectedRows = [...table.querySelectorAll("tr")].filter((row) =>
    row.querySelector('td[data-selected="true"]'),
  );
  // Pressing the only selected line clears the selection instead.
  if (selectedRows.length === 1 && isSelected(first)) press(first);
  press(first);
  if (end !== start) press(last, true);
  const done = await waitFor(() => isSelected(first) && isSelected(last), 1000);
  if (!done) throw new Error("GitHub did not select these lines.");
}

const point = (cell: Element, type: "mouseover" | "mouseout") =>
  cell.dispatchEvent(new MouseEvent(type, { bubbles: true }));

/**
 * Cells whose threads are reduced to a row of avatars, which is what GitHub does everywhere
 * when comments are set to collapsed.
 */
export function collapsedCells(table: Element): HTMLElement[] {
  const cells = table.querySelectorAll<HTMLElement>(
    'td[data-diff-cell="text"]:has(> [aria-hidden="true"]:not([data-inline-markers]))',
  );
  return [...cells].filter((cell) => !cell.querySelector(MARKERS));
}

export async function expandThreads(cell: HTMLElement): Promise<void> {
  point(cell, "mouseover");
  (await waitFor(() => findButton(cell, "View comments"), 1000))?.click();
  point(cell, "mouseout");
}

/** Types into GitHub's form, after a draft it may already hold. `caret` is a position in the text. */
export function insertText(input: HTMLTextAreaElement, text: string, caret = text.length) {
  const draft = input.value.trimEnd();
  input.value = draft ? `${draft}\n\n${text}` : text;
  // GitHub's page only learns about the text from the event.
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
  const position = input.value.length - text.length + caret;
  input.setSelectionRange(position, position);
}

/**
 * Opens GitHub's comment form for the lines and returns its text box. `prepare` runs once the cell that will hold
 * the form is known, before the form exists.
 */
export async function openCommentForm(
  container: Element,
  table: Element,
  side: Side,
  range: LineRange,
  sourceLines: string[],
  prepare: (cell: HTMLElement) => void,
): Promise<HTMLTextAreaElement> {
  const cellAt = (line: number) => findCell(table, "text", side, line);
  if (!cellAt(range.start) || !cellAt(range.end)) {
    // Unchanged lines far from a change are not in the diff until it is expanded.
    container.querySelector<HTMLElement>(".js-expand-all-difflines-button")?.click();
    await waitFor(() => cellAt(range.start) && cellAt(range.end), 10_000);
  }
  for (const line of [range.start, range.end]) {
    const cell = cellAt(line);
    if (!cell) throw new Error("GitHub's diff does not show this line, so it can't be commented on.");
    const text = cell.querySelector("[data-diff-text-inner]")?.textContent ?? "";
    if (text.trim() !== (sourceLines[line - 1] ?? "").trim()) {
      throw new Error("This file has changed since the page was loaded. Reload to comment.");
    }
  }
  const cell = cellAt(range.end)!;
  await selectLines(table, side, range);

  // GitHub adds the button to the line under the pointer.
  point(cell, "mouseover");
  const button = await waitFor(
    () =>
      cell.querySelector<HTMLElement>("[data-add-comment-button]") ??
      findButton(cell, "Continue comment in progress"),
    2000,
  );
  if (!button) throw new Error("GitHub does not offer to comment on this line.");
  prepare(cell);
  button.click();
  point(cell, "mouseout");
  // Threads on the line have reply boxes of their own.
  const input = await waitFor(
    () => cell.querySelector<HTMLTextAreaElement>('[data-marker-id="new-comment"] textarea'),
    10_000,
  );
  if (!input) throw new Error("GitHub's comment form did not open.");
  return input;
}
