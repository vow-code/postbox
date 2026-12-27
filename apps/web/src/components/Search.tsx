import type { SearchResultDto } from "@postbox/shared";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";

const when = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
};

/**
 * Search box for the sidebar. While there's a query it shows matching
 * messages from all your chats in place of the chat list.
 */
export function Search({
  names,
  onOpen,
  onActive,
}: {
  /** userId -> display name, for "who said it". */
  names: Map<string, string>;
  onOpen: (result: SearchResultDto) => void;
  /** Tells the sidebar whether results are showing (so it hides the chat list). */
  onActive: (active: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "loading" } | { kind: "done"; results: SearchResultDto[]; hasMore: boolean } | { kind: "error"; message: string }
  >({ kind: "idle" });
  const seq = useRef(0);
  const active = q.trim().length >= 2;

  useEffect(() => onActive(active), [active, onActive]);

  // Search a moment after typing stops; ignore answers to older queries.
  useEffect(() => {
    if (!active) {
      setState({ kind: "idle" });
      return;
    }
    const mine = ++seq.current;
    setState((s) => (s.kind === "done" ? s : { kind: "loading" }));
    const timer = setTimeout(() => {
      api.search(q.trim()).then(
        (r) => mine === seq.current && setState({ kind: "done", ...r }),
        (e) => mine === seq.current && setState({ kind: "error", message: e instanceof Error ? e.message : "Search failed." }),
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [q, active]);

  async function more() {
    if (state.kind !== "done") return;
    const before = state.results.at(-1)?.message.id;
    const r = await api.search(q.trim(), before);
    setState({ kind: "done", results: [...state.results, ...r.results], hasMore: r.hasMore });
  }

  return (
    <div className="search">
      <input
        type="search"
        aria-label="Search messages"
        placeholder="Search messages"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setQ("")}
      />
      {active && (
        <ul className="search-results" aria-live="polite">
          {state.kind === "loading" && <li className="muted small">Searching…</li>}
          {state.kind === "error" && <li className="error small">{state.message}</li>}
          {state.kind === "done" && state.results.length === 0 && <li className="muted small">No messages match “{q.trim()}”.</li>}
          {state.kind === "done" &&
            state.results.map((r) => (
              <li key={r.message.id}>
                <button onClick={() => onOpen(r)}>
                  <span className="row spread">
                    <strong className="small">{r.chatTitle}</strong>
                    <span className="muted tiny">{when(r.message.createdAt)}</span>
                  </span>
                  <span className="small">
                    <span className="muted">{names.get(r.message.senderId) ?? "Someone"}: </span>
                    {r.snippet.map((p, i) => (p.match ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
                  </span>
                </button>
              </li>
            ))}
          {state.kind === "done" && state.hasMore && (
            <li>
              <button className="link small" onClick={() => void more()}>
                Show older matches
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
