// Mermaid diagrams, drawn by the frame that GitHub uses for its own. How it is talked to is
// undocumented: it says hello, asks for the diagram, and answers with a height or an error.

import { h } from "./dom";

const HOST = "https://viewscreen.githubusercontent.com";
const TIMEOUT = 15_000;

/** An element that holds a diagram's source lines. The attribute has the source as one text. */
export const DIAGRAM = "[data-diagram]";

function colorMode(): string {
  const mode = document.documentElement.getAttribute("data-color-mode");
  if (mode === "dark" || mode === "light") return mode;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export interface Drawing {
  frame: HTMLIFrameElement;
  /** Rejects with the reason when the diagram can't be drawn. */
  done: Promise<void>;
  dispose(): void;
}

/** The frame starts once it is in the page and close to being seen. */
export function drawDiagram(source: string): Drawing {
  const id = crypto.randomUUID();
  const frame = h("iframe", { className: "drawing", title: "Diagram", name: id, loading: "lazy" });
  // Less than GitHub allows it: it can't navigate the page.
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups");
  frame.src = `${HOST}/markdown/mermaid?docs_host=https%3A%2F%2Fdocs.github.com&color_mode=${colorMode()}#${id}`;

  const answer = (cmd: string, value: unknown) =>
    frame.contentWindow?.postMessage(
      JSON.stringify({ type: "render:cmd", body: { cmd, [cmd]: value } }),
      HOST,
    );
  let dispose = () => {};
  const done = new Promise<void>((resolve, reject) => {
    let timer = 0;
    const onMessage = ({ source: sender, origin, data }: MessageEvent) => {
      if (origin !== HOST || !sender || sender !== frame.contentWindow) return;
      switch (data?.body) {
        case "hello":
          answer("ack", true);
          answer("branding", false);
          break;
        case "code_rendering_service:markdown:get_data":
          answer("code_rendering_service:data:ready", { data: source, width: frame.clientWidth });
          break;
        case "ready":
          clearTimeout(timer);
          frame.style.height = `${Math.ceil(Number(data.payload?.height) || 0)}px`;
          answer("code_rendering_service:ready:ack", {});
          resolve();
          break;
        case "error":
          clearTimeout(timer);
          // A link to GitHub's help follows the reason.
          reject(new Error(String(data.payload?.error).split(/\s*For more information/)[0]));
      }
    };
    window.addEventListener("message", onMessage);
    frame.onload = () => {
      timer = window.setTimeout(() => reject(new Error("GitHub's viewer did not answer.")), TIMEOUT);
    };
    dispose = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
  });
  return { frame, done, dispose: () => dispose() };
}

/** Adds a drawing above the source of every diagram. Returns what stops them. */
export function drawDiagrams(content: Element): () => void {
  const drawings = [...content.querySelectorAll(DIAGRAM)].map((element) => {
    const drawing = drawDiagram(element.getAttribute("data-diagram")!);
    element.prepend(drawing.frame);
    drawing.done.catch((error: Error) => {
      const reason = h("p", { className: "failure", textContent: `This diagram can't be drawn. ${error.message}` });
      drawing.frame.replaceWith(reason);
      const details = element.querySelector("details");
      if (details) details.open = true;
    });
    return drawing;
  });
  return () => drawings.forEach((drawing) => drawing.dispose());
}
