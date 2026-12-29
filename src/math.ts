import DOMPurify from "dompurify";
import type { StateInline } from "markdown-it";

type Engine = typeof import("./temml");
let engine: Engine | null = null;

export const mayHaveMath = (source: string) => /\$|^\s*(?:`{3,}|~{3,})\s*math/im.test(source);
/** Has to be done before rendering a file with math. */
export async function loadMath(load: () => Promise<Engine>) {
  engine ??= await load();
}
export const mathCss = () => engine?.css ?? "";

/** An element that stands for one formula. The attribute has its source. */
export const MATH = "[data-math]";
export const mathSource = (element: Element) => element.getAttribute("data-math")!;

/** Finds the end of a formula that starts at `start`, by GitHub's rules, or -1. */
export function endOfMath(source: string, start: number): number {
  // GitHub needs a space or a bracket in front. The others can be Markdown around the formula.
  if (start > 0 && !/[\s(*_~[>|]/.test(source[start - 1]!)) return -1;
  const [opening] = /^\$(?:`|\$)?/.exec(source.slice(start, start + 2))!;
  const closing = [...opening].reverse().join("");
  const from = start + opening.length;
  if (opening === "$" && /^\s?$/.test(source[from] ?? "")) return -1;
  for (let at = source.indexOf(closing, from); at >= 0; at = source.indexOf(closing, at + 1)) {
    const end = at + closing.length;
    if (at === from) continue;
    // Amounts, such as $5 and $10, are not a formula.
    if (opening !== "$`" && /\w/.test(source[end] ?? "")) continue;
    // Over several lines, GitHub only takes a formula at the start of a paragraph.
    const isInText = start > 0 && source.slice(start, end).includes("\n");
    return opening === "$$" && isInText ? -1 : end;
  }
  return -1;
}

export function mathInline(state: StateInline, silent: boolean): boolean {
  if (state.src[state.pos] !== "$") return false;
  const end = endOfMath(state.src, state.pos);
  if (end < 0) return false;
  if (!silent) state.push("math", "", 0).content = state.src.slice(state.pos, end);
  state.pos = end;
  return true;
}

/** The TeX of a formula as it is written in the file, and whether it has its own line. */
export function toTex(source: string): { tex: string; isDisplay: boolean } {
  const fenced = /^\s*(?:`{3,}|~{3,})[^\n]*\n([^]*?)\n?[^\n]*$/.exec(source);
  if (fenced) return { tex: fenced[1]!, isDisplay: true };
  if (source.startsWith("$`")) return { tex: source.slice(2, -2), isDisplay: false };
  const isDisplay = source.startsWith("$$");
  const length = isDisplay ? 2 : 1;
  // GitHub reads the escapes of Markdown first, except for a line break in TeX.
  const tex = source
    .slice(length, -length)
    .replace(/\\([!-/:-@[-`{-~])(?=([^]?))/g, (escape, character, next) =>
      character === "\\" && !next.trim() ? escape : character,
    );
  return { tex, isDisplay };
}

/**
 * Draws the formulas of a sanitized document, as MathML: GitHub's security policy blocks the
 * fonts that other formats need. One that can't be drawn keeps its source.
 */
export function drawMath(content: DocumentFragment) {
  for (const element of content.querySelectorAll(MATH)) {
    const source = mathSource(element);
    const { tex, isDisplay } = toTex(source);
    element.classList.toggle("display", isDisplay);
    try {
      if (!engine) throw new Error("Math is not loaded.");
      const mathml = engine.temml.renderToString(tex, {
        displayMode: isDisplay,
        throwOnError: true,
        macros: { "\\mbox": "\\text{#1}" }, // GitHub knows it, Temml does not.
      });
      // The styles are Temml's own, for spacing and colors.
      element.innerHTML = DOMPurify.sanitize(mathml, {
        USE_PROFILES: { mathMl: true },
        ADD_ATTR: ["style"],
      });
    } catch (error) {
      const code = document.createElement("code");
      code.textContent = source;
      element.replaceChildren(code);
      element.setAttribute("title", error instanceof Error ? error.message : String(error));
    }
  }
}
