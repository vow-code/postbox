import type { ReportReason, UserDto } from "@postbox/shared";
import { type FormEvent, useState } from "react";
import { api } from "../api";

const REASONS: { value: ReportReason; label: string }[] = [
  { value: "spam", label: "Spam or scams" },
  { value: "harassment", label: "Harassment or threats" },
  { value: "impersonation", label: "Pretending to be someone else" },
  { value: "other", label: "Something else" },
];

/**
 * Report a person. Their latest messages in this chat are copied into the
 * report for review, and they're blocked unless the box is unticked.
 */
export function ReportDialog({
  person,
  chatId,
  onClose,
}: {
  person: UserDto;
  chatId?: string;
  onClose: (done: boolean) => void;
}) {
  const [reason, setReason] = useState<ReportReason>("spam");
  const [note, setNote] = useState("");
  const [block, setBlock] = useState(true);
  const [state, setState] = useState<
    | { kind: "idle" | "sending" }
    | { kind: "error"; message: string }
    | { kind: "sent" }
  >({
    kind: "idle",
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setState({ kind: "sending" });
    try {
      await api.report({
        userId: person.id,
        chatId,
        reason,
        note: note.trim() || undefined,
        block,
      });
      setState({ kind: "sent" });
    } catch (err) {
      setState({
        kind: "error",
        message:
          err instanceof Error ? err.message : "Couldn't send the report.",
      });
    }
  }

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={() => onClose(state.kind === "sent")}
      onKeyDown={(e) => e.key === "Escape" && onClose(state.kind === "sent")}
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Report ${person.displayName}`}
        onClick={(e) => e.stopPropagation()}
      >
        {state.kind === "sent" ? (
          <>
            <h3>Thanks for reporting</h3>
            <p className="small">
              {block ? `${person.displayName} is blocked. ` : ""}Whoever runs
              this Postbox server can review the report and their recent
              messages in this chat.
            </p>
            <button onClick={() => onClose(true)}>Done</button>
          </>
        ) : (
          <form onSubmit={submit}>
            <h3>Report {person.displayName}</h3>
            <fieldset>
              <legend className="small">What's wrong?</legend>
              {REASONS.map((r) => (
                <label key={r.value} className="row small">
                  <input
                    type="radio"
                    name="reason"
                    value={r.value}
                    checked={reason === r.value}
                    onChange={() => setReason(r.value)}
                  />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <label className="small" htmlFor="report-note">
              Anything to add? (optional)
            </label>
            <textarea
              id="report-note"
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <label className="row small">
              <input
                type="checkbox"
                checked={block}
                onChange={(e) => setBlock(e.target.checked)}
              />{" "}
              Also block {person.displayName}
            </label>
            {chatId && (
              <p className="muted tiny">
                Their latest messages in this chat (up to 10) are included with
                the report.
              </p>
            )}
            {state.kind === "error" && (
              <p className="error small">{state.message}</p>
            )}
            <div className="row">
              <button
                type="submit"
                className="danger"
                disabled={state.kind === "sending"}
              >
                Send report
              </button>
              <button
                type="button"
                className="link"
                onClick={() => onClose(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
