/**
 * Loads another file of the extension. Each has a random address that only leads to that file,
 * so that pages can't look for the extension. It can't import others by their relative path.
 */
export async function loadModule<T>(file: string): Promise<T> {
  // After an update, pages that were open before have lost their extension.
  if (!chrome.runtime?.id) throw new Error("The extension was updated. Reload the page.");
  return import(chrome.runtime.getURL(file));
}
