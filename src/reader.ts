// The part of the extension that is loaded once a file is opened in the reader.
import { loadModule } from "./load";
import { loadMath, mayHaveMath } from "./math";
import { mountView } from "./view";

export async function openReader(...args: Parameters<typeof mountView>) {
  const [, , { base, head }] = args;
  if ([base, head].some((source) => source && mayHaveMath(source))) await loadMath(() => loadModule("temml.js"));
  // The page may have changed while loading.
  return args[4].isConnected ? mountView(...args) : null;
}
