export interface Settings {
  /** When Markdown files open in the reader without a click. */
  autoOpen: "always" | "large" | "never";
  /** For `large`: the percentage of a file's lines that has to have changed. */
  minPercent: number;
}

const DEFAULTS: Settings = { autoOpen: "large", minPercent: 20 };

export const loadSettings = () => chrome.storage.sync.get(DEFAULTS);
export const saveSettings = (settings: Settings) => chrome.storage.sync.set(settings);
