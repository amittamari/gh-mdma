// A stand-in for GitHub's "Files changed" page. The markup, attributes and handlers of the
// diff table follow GitHub's own components, since those are what the extension relies on.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

const { files, split, isCollapsed, author } = window.fixture;

/** A comment, with just enough Markdown for quotes. */
function Comment({ text }) {
  const lines = text.split("\n");
  const quoted = lines.filter((line) => line.startsWith("> ")).map((line) => line.slice(2));
  const rest = lines.filter((line) => !line.startsWith("> ")).join("\n").trim();
  return (
    <>
      {author && <strong className="author">{author}</strong>}
      {quoted.length > 0 && <blockquote>{quoted.join("\n")}</blockquote>}
      <div>{rest}</div>
    </>
  );
}

function Form({ title, onSubmit, onClose }) {
  const input = useRef(null);
  const [text, setText] = useState("");
  const [isReady, setReady] = useState(false);
  // GitHub loads its editor on demand and focuses it once it is there.
  useEffect(() => void setTimeout(() => setReady(true), 50), []);
  useEffect(() => input.current?.focus(), [isReady]);
  if (!isReady) return <div role="status">Loading comment editor</div>;
  return (
    <div data-marker-id="new-comment" style={{ padding: 12 }}>
      <div className="form-title">Add a comment on {title}</div>
      <textarea ref={input} value={text} onChange={(event) => setText(event.target.value)} rows={4} style={{ display: "block", width: "100%" }} />
      <button onClick={onClose}>Cancel</button>
      <button className="primary" onClick={() => onSubmit(text)}>Start a review</button>
    </div>
  );
}

function DiffTable({ file, rows, digest }) {
  const [selection, setSelection] = useState(null);
  const dragging = useRef(null);
  const latest = useRef(null);
  latest.current = selection;
  const [active, setActive] = useState(null);
  const [form, setForm] = useState(null);
  const [threads, setThreads] = useState(file.threads ?? {});
  const [viewed, setViewed] = useState({});

  const select = (value) => {
    latest.current = value;
    setSelection(value);
  };
  const onNumberMouseDown = (event) => {
    const key = event.target.getAttribute("data-diff-line-key");
    const side = event.target.getAttribute("data-diff-side");
    if (!key || !side) return;
    const line = Number(event.target.getAttribute("data-line-number"));
    const now = latest.current;
    if (now && now.side === side && now.start === line && now.end === line && !dragging.current) {
      select(null);
    } else if (now && event.shiftKey) {
      select({ side, start: Math.min(now.start, line), end: Math.max(now.end, line) });
    } else {
      dragging.current = key;
      select({ side, start: line, end: line });
    }
  };

  const cells = (row, side, showText) => {
    const line = side === "left" ? row.left : row.right;
    if (!line) {
      return (
        <>
          <td data-diff-cell="empty" data-diff-side={side} />
          {showText && split && <td data-diff-cell="empty" data-diff-side={side} />}
        </>
      );
    }
    const id = `${side}-${line}`;
    const isSelected =
      selection?.side === side && selection.start <= line && line <= selection.end;
    const own = threads[`${side === "left" ? "L" : "R"}${line}`] ?? [];
    return (
      <>
        <td
          data-diff-cell="line-number"
          data-diff-side={side}
          data-diff-line-key={row.key}
          data-line-number={line}
          data-selected={isSelected}
          onMouseDown={onNumberMouseDown}
          style={{ position: "relative" }}
        >
          {line}
        </td>
        {showText && !split && side === "left" && <td data-diff-cell="empty" data-diff-side="right" />}
        {showText && (
          <td
            data-diff-cell="text"
            data-diff-side={side}
            data-diff-line-key={row.key}
            data-line-number={line}
            data-selected={isSelected}
            onMouseEnter={() => setActive(id)}
            onMouseLeave={() => setActive((now) => (now === id ? null : now))}
            style={{ position: "relative", paddingRight: 24 }}
          >
            <code>
              <span data-diff-text-marker>{row.mark}</span>
              <div data-diff-text-inner style={{ display: "inline" }}>{row.text}</div>
            </code>
            {((own.length > 0 && (!isCollapsed || viewed[id])) || form?.id === id) && (
              <div data-inline-markers className="d-flex" style={{ marginRight: -24 }}>
                <div style={{ width: "100%", maxWidth: 760, marginLeft: -14, marginRight: -84 }}>
                  {own.map((text, i) => (
                    <div key={i} data-marker-id={i} style={{ border: "1px solid gray", padding: 12 }}>
                      <Comment text={text} /> <button className="reply">Reply</button>
                    </div>
                  ))}
                  {form?.id === id && (
                    <Form
                      title={form.title}
                      onClose={() => setForm(null)}
                      onSubmit={(text) => {
                        window.posted = { path: file.path, title: form.title, text };
                        const key = `${side === "left" ? "L" : "R"}${line}`;
                        setThreads((all) => ({ ...all, [key]: [...own, text] }));
                        setForm(null);
                      }}
                    />
                  )}
                </div>
              </div>
            )}
            {active === id && isCollapsed && own.length > 0 && (
              <button
                aria-label="View comments"
                onClick={() => setViewed((all) => ({ ...all, [id]: !all[id] }))}
              >
                {own.length}
              </button>
            )}
            {isCollapsed && own.length > 0 && <div aria-hidden="true">{own.length}</div>}
            {active === id && (
              <button
                data-add-comment-button
                aria-label="Add comment"
                onClick={() => {
                  const { start, end } = isSelected ? latest.current : { start: line, end: line };
                  const letter = side === "left" ? "L" : "R";
                  setForm({
                    id,
                    title: start === end ? `line ${letter}${line}` : `lines ${letter}${start} to ${letter}${end}`,
                  });
                }}
              >
                +
              </button>
            )}
          </td>
        )}
      </>
    );
  };

  return (
    <table data-diff-anchor={`diff-${digest}`} role="grid" style={{ width: "100%", tableLayout: "fixed" }}>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} data-mark={row.mark} onMouseUp={() => (dragging.current = null)}>
            {split ? (
              <>
                {cells(row, "left", true)}
                {cells(row, "right", true)}
              </>
            ) : (
              <>
                {cells(row, "left", !row.right)}
                {row.right && cells(row, "right", true)}
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function File({ file }) {
  const [isRich, setRich] = useState(false);
  const [isExpanded, setExpanded] = useState(false);
  const rows = file.rows.filter((row) => isExpanded || !row.isFar);
  return (
    <div id={`diff-${file.digest}`} role="region" style={{ contain: "layout paint", marginBottom: 16 }}>
      <div data-diff-header-wrapper style={{ position: "sticky", top: 0, zIndex: 5, background: "#f6f8fa" }}>
        <div style={{ display: "flex", gap: 8, padding: 8 }}>
          <h3 style={{ flex: 1, margin: 0, fontSize: 14 }}>
            <a href="#x">{`\u200e${file.path}\u200e`}</a>
          </h3>
          {!isExpanded && (
            <button className="js-expand-all-difflines-button" onClick={() => setExpanded(true)}>
              Expand
            </button>
          )}
          <ul aria-label="File view" style={{ display: "flex", margin: 0 }}>
            <button aria-label="Display the source diff" onClick={() => setRich(false)}>&lt;&gt;</button>
            <button aria-label="Display the rich diff" onClick={() => setRich(true)}>rich</button>
          </ul>
        </div>
      </div>
      <div style={{ position: "relative", border: "1px solid #d1d9e0" }}>
        {isRich ? <p>GitHub's rich diff</p> : <DiffTable file={file} rows={rows} digest={file.digest} />}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")).render(files.map((file) => <File key={file.path} file={file} />));
