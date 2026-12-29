import { changedShare } from "./changes";
import { h } from "./dom";
import {
  type Comparison,
  isMarkdown,
  loadComparison,
  loadSource,
  parseFilesTab,
  type PullRequest,
} from "./github";
import { icon } from "./icons";
import { HEADER, TABLE } from "./native";
import pageCss from "./page.css";
import { loadSettings } from "./settings";
import { type FileSources, mountView, type View } from "./view";

interface FileState {
  button: HTMLButtonElement;
  label: HTMLElement;
  view: View | null;
  isLoading: boolean;
  /** `auto` until the viewer presses the button or the settings decide. */
  choice: "auto" | "on" | "off";
}

/** What is loaded for the current page. Replaced when GitHub navigates to another one. */
class Page {
  readonly files = new Map<HTMLElement, FileState>();
  private comparison: Promise<Comparison> | null = null;
  private readonly sources = new Map<string, Promise<FileSources>>();

  constructor(readonly pr: PullRequest) {}

  getComparison() {
    return (this.comparison ??= loadComparison(this.pr));
  }

  /** The texts of the file whose box has this id, which is made of its path's hash. */
  getSources(boxId: string): Promise<FileSources> {
    let sources = this.sources.get(boxId);
    if (!sources) {
      sources = this.loadSources(boxId);
      this.sources.set(boxId, sources);
    }
    return sources;
  }

  forget(boxId: string) {
    this.comparison = null;
    this.sources.delete(boxId);
  }

  private async loadSources(boxId: string): Promise<FileSources> {
    const { baseOid, headOid, files } = await this.getComparison();
    for (const file of files) {
      if ((await idOf(file.path)) !== boxId) continue;
      const [base, head] = await Promise.all([
        file.change === "ADDED" ? null : loadSource(this.pr, baseOid, file.basePath),
        file.change === "REMOVED" ? null : loadSource(this.pr, headOid, file.path),
      ]);
      return { file, base, head };
    }
    throw new Error("GitHub's data does not list this file.");
  }
}

async function idOf(path: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
  return `diff-${[...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

let page: Page | null = null;

function setView(state: FileState, view: View | null) {
  state.view?.dispose();
  state.view = view;
  state.button.setAttribute("aria-pressed", String(view !== null));
}

/** Leaves GitHub's diff in place. Fails if the viewer asked for the reader in the meantime. */
function keepDiff(state: FileState, reason: string): boolean {
  if (state.choice !== "auto") return false;
  state.choice = "off";
  state.button.title = `${reason} Press to open the reader.`;
  return true;
}

async function show(owner: Page, container: HTMLElement, state: FileState) {
  state.isLoading = true;
  try {
    const settings = state.choice === "auto" ? await loadSettings() : null;
    if (
      settings?.autoOpen === "never" &&
      keepDiff(state, "The reader is set not to open by itself.")
    ) {
      return;
    }
    const comparison = await owner.getComparison();
    const sources = await owner.getSources(container.id);
    if (
      settings?.autoOpen === "large" &&
      changedShare(sources.base, sources.head) * 100 < settings.minPercent &&
      keepDiff(state, "Small change.")
    ) {
      return;
    }
    // The page may have moved on while loading.
    const table = container.querySelector<HTMLElement>(TABLE);
    if (page !== owner || state.choice === "off" || !table) return;
    setView(state, mountView(owner.pr, comparison, sources, container, table));
    state.button.title = "Switch between the reader and GitHub's diff";
  } catch (error) {
    console.error("gh-mdma:", error);
    owner.forget(container.id);
    state.choice = "off";
    state.button.title = `Could not open: ${error instanceof Error ? error.message : error}`;
    state.label.textContent = "Reader failed, retry";
  } finally {
    state.isLoading = false;
  }
}

function addFile(owner: Page, container: HTMLElement): FileState {
  const label = h("span", { textContent: "Reader" });
  const button = h("button", { type: "button", className: "gh-mdma-toggle" }, icon("book"), label);
  button.setAttribute("aria-pressed", "false");
  const state: FileState = { button, label, view: null, isLoading: false, choice: "auto" };
  button.onclick = () => {
    label.textContent = "Reader";
    state.choice = state.view ? "off" : "on";
    if (state.choice === "off") {
      setView(state, null);
      return;
    }
    // GitHub's rich diff has no table to comment through.
    if (!container.querySelector(TABLE)) {
      container.querySelector<HTMLElement>('[aria-label="Display the source diff"]')?.click();
    }
    update();
  };
  owner.files.set(container, state);
  return state;
}

function update() {
  const pr = parseFilesTab(location.href);
  if (page && page.pr.pathname !== pr?.pathname) {
    for (const state of page.files.values()) {
      setView(state, null);
      state.button.remove();
    }
    page = null;
  }
  if (!pr) return;
  page ??= new Page(pr);

  for (const [container, state] of page.files) {
    if (container.isConnected) continue;
    setView(state, null);
    page.files.delete(container);
  }
  for (const header of document.querySelectorAll(HEADER)) {
    const container = header.parentElement!;
    // GitHub wraps paths in invisible direction marks; renames show both paths.
    const name = header.querySelector("h3")?.textContent ?? "";
    if (!isMarkdown(name.replace(/[^\x21-\x7e]+$/, "").trim())) continue;
    const state = page.files.get(container) ?? addFile(page, container);
    if (!state.button.isConnected) {
      const switcher = header.querySelector('[aria-label="File view"]');
      if (switcher) switcher.before(state.button);
      else (header.firstElementChild ?? header).append(state.button);
    }
    const table = container.querySelector(TABLE);
    if (state.view && state.view.table !== table) setView(state, null);
    if (table && !state.view && state.choice !== "off" && !state.isLoading) show(page, container, state);
  }
}

document.head.append(h("style", { textContent: pageCss }));

let isScheduled = false;
function schedule() {
  if (isScheduled) return;
  isScheduled = true;
  setTimeout(() => {
    isScheduled = false;
    update();
  }, 100);
}
// GitHub changes pages and loads files without reloading.
new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
update();
