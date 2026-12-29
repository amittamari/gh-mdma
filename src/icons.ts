import book from "@primer/octicons/build/svg/book-16.svg";
import chevronDown from "@primer/octicons/build/svg/chevron-down-16.svg";
import chevronUp from "@primer/octicons/build/svg/chevron-up-16.svg";
import comment from "@primer/octicons/build/svg/comment-16.svg";
import suggest from "@primer/octicons/build/svg/file-diff-16.svg";
import eyeClosed from "@primer/octicons/build/svg/eye-closed-16.svg";
import eye from "@primer/octicons/build/svg/eye-16.svg";
import info from "@primer/octicons/build/svg/info-16.svg";
import plus from "@primer/octicons/build/svg/plus-16.svg";
import quote from "@primer/octicons/build/svg/quote-16.svg";

/** GitHub's own icons, so that the reader's controls match the page around them. */
const ICONS = { book, chevronDown, chevronUp, comment, eye, eyeClosed, info, plus, quote, suggest };

export function icon(name: keyof typeof ICONS): Element {
  const template = document.createElement("template");
  template.innerHTML = ICONS[name];
  const svg = template.content.firstElementChild!;
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "currentColor");
  return svg;
}
