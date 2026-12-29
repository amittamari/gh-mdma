/** The part of Chrome's extension API that is used here. */
declare const chrome: {
  /** Has no id once the extension was updated or removed. */
  runtime?: { id?: string; getURL(path: string): string };
  storage: {
    sync: {
      get<T extends object>(defaults: T): Promise<T>;
      set(items: object): Promise<void>;
    };
  };
};
declare module "*.css" {
  const text: string;
  export default text;
}
declare module "*.svg" {
  const text: string;
  export default text;
}
declare module "markdown-it-footnote" {
  import type { MarkdownIt } from "markdown-it";
  const plugin: (md: MarkdownIt) => void;
  export default plugin;
}
declare module "markdown-it-emoji" {
  import type { MarkdownIt } from "markdown-it";
  export const full: (md: MarkdownIt) => void;
}
