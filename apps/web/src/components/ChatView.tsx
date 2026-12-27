import {
  ATTACHMENT_TYPES,
  INLINE_IMAGE_TYPES,
  type CatchUpResponse,
  type ChatDto,
  DELETE_WINDOW_MS,
  EDIT_WINDOW_MS,
  type PresenceDto,
  type SuggestRepliesResponse,
  type UserDto,
} from "@postbox/shared";
import { type FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { handleOf } from "../handle";
import { Avatar, hueOf } from "./Avatar";
import { GroupInfo } from "./GroupInfo";
import { ReportDialog } from "./ReportDialog";
import { api } from "../api";
import type { LocalMessage } from "../outbox";
import { TYPING_EVERY_MS, describePresence, typingLabel } from "../presence";

const MAX_FILES = 10;

interface PendingFile {
  key: string;
  file: File;
  preview: string | null;
  status: "uploading" | "ready" | "failed";
  attachmentId?: string;
  error?: string;
}

const size = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Photos as a grid (click opens full size), other files as download links. */
function Attachments({ items }: { items: LocalMessage["attachments"] }) {
  const images = items.filter((a) =>
    (INLINE_IMAGE_TYPES as readonly string[]).includes(a.contentType),
  );
  const others = items.filter((a) => !images.includes(a));
  return (
    <div className="attachments">
      {images.length > 0 && (
        <div className={`photo-grid n${Math.min(images.length, 4)}`}>
          {images.map((a) => (
            <a key={a.id} href={a.url} target="_blank" rel="noreferrer">
              <img src={a.url} alt={a.name} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {others.map((a) => (
        <a key={a.id} className="file-link" href={a.url} download={a.name}>
          <span className="file-icon">📄</span>
          <span>
            <span className="small">{a.name}</span>
            <span className="muted tiny"> · {size(a.size)}</span>
          </span>
        </a>
      ))}
    </div>
  );
}

/** "Today", "Yesterday", or a date, for the separators between days. */
function dayOf(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  });
}

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ChatView({
  chat,
  me,
  messages,
  presence = {},
  typing = [],
  onSend,
  onRetry,
  onReact = () => {},
  onUpload = async () => {
    throw new Error("Uploads aren't available.");
  },
  onEdit = async () => {},
  onDelete = async () => {},
  focus,
  onTyping = () => {},
  catchUp,
  onLeft = () => {},
}: {
  chat: ChatDto;
  me: UserDto;
  messages: LocalMessage[];
  presence?: Record<string, PresenceDto>;
  /** Ids of the members typing right now. */
  typing?: string[];
  onSend: (
    body: string,
    replyTo: LocalMessage["replyTo"],
    attachments: LocalMessage["attachments"],
  ) => void;
  /** Uploads one file to this chat; resolves to its attachment id. */
  onUpload?: (file: File) => Promise<string>;
  onRetry: (message: LocalMessage) => void;
  /** Toggle your reaction: the same emoji again removes it. */
  onReact?: (message: LocalMessage, emoji: string) => void;
  /** Your own message, within the edit window. Rejects with a message to show on failure. */
  onEdit?: (message: LocalMessage, body: string) => Promise<void>;
  onDelete?: (message: LocalMessage) => Promise<void>;
  /** Scroll to and flash this message (from search). `at` makes a repeat jump count. */
  focus?: { messageId: string; at: number };
  onTyping?: () => void;
  onLeft?: () => void;
  /** Present when the server has "Catch me up" switched on. */
  catchUp?: {
    provider: string;
    unreadAtOpen: number;
    run: () => Promise<CatchUpResponse>;
    suggest: () => Promise<SuggestRepliesResponse>;
  };
}) {
  // Suggested replies belong to one "latest message"; a new message clears them.
  const [replies, setReplies] = useState<{
    forId: string;
    state: "loading" | "done" | "error";
    items: string[];
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [summary, setSummary] = useState<
    | { state: "loading" }
    | { state: "done"; result: CatchUpResponse }
    | { state: "error"; message: string }
    | null
  >(null);
  const [bannerHidden, setBannerHidden] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.(".actions")) setMenuOpen(false);
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [menuOpen]);
  async function runCatchUp() {
    if (!catchUp) return;
    setBannerHidden(true);
    setSummary({ state: "loading" });
    try {
      setSummary({ state: "done", result: await catchUp.run() });
    } catch (e) {
      setSummary({
        state: "error",
        message: e instanceof Error ? e.message : "Couldn't catch you up.",
      });
    }
  }
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<PendingFile[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = files.some((f) => f.status === "uploading");
  const ready = files.filter((f) => f.status === "ready");

  function addFiles(list: FileList | File[]) {
    const picked = [...list].slice(0, Math.max(0, MAX_FILES - files.length));
    for (const file of picked) {
      const local: PendingFile = {
        key: `${Date.now()}-${Math.random()}`,
        file,
        preview: file.type.startsWith("image/")
          ? URL.createObjectURL(file)
          : null,
        status: "uploading",
      };
      setFiles((all) => [...all, local]);
      onUpload(file).then(
        (attachmentId) =>
          setFiles((all) =>
            all.map((f) =>
              f.key === local.key ? { ...f, status: "ready", attachmentId } : f,
            ),
          ),
        (err) =>
          setFiles((all) =>
            all.map((f) =>
              f.key === local.key
                ? {
                    ...f,
                    status: "failed",
                    error:
                      err instanceof Error ? err.message : "Upload failed.",
                  }
                : f,
            ),
          ),
      );
    }
  }
  const [replyTo, setReplyTo] = useState<LocalMessage | null>(null);
  const [picking, setPicking] = useState<string | null>(null); // message id with the emoji picker open
  const [editing, setEditing] = useState<LocalMessage | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);
  useEffect(() => {
    setReplyTo(null);
    setPicking(null);
    setEditing(null);
    setChangeError(null);
  }, [chat.id]);
  const age = (m: LocalMessage) => Date.now() - new Date(m.createdAt).getTime();

  function startEdit(m: LocalMessage) {
    setReplyTo(null);
    setEditing(m);
    setDraft(m.body);
    setChangeError(null);
    inputRef.current?.focus();
  }

  async function remove(m: LocalMessage) {
    if (!window.confirm("Delete this message for everyone?")) return;
    setChangeError(null);
    try {
      await onDelete(m);
    } catch (e) {
      setChangeError(
        e instanceof Error ? e.message : "Couldn't delete that message.",
      );
    }
  }
  const lastTypingSent = useRef(0);
  // Re-render each minute so "last seen 5 min ago" stays true.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const bottom = useRef<HTMLDivElement>(null);
  const names = new Map(chat.members.map((m) => [m.id, m.displayName]));
  const others = chat.receipts.filter((r) => r.userId !== me.id);

  /** ✓ saved, ✓✓ on everyone's device, blue ✓✓ read by everyone. Ids sort by time. */
  function ticks(id: string) {
    const readBy = others.filter((r) => r.readUpTo && r.readUpTo >= id);
    const deliveredTo = others.filter(
      (r) => r.deliveredUpTo && r.deliveredUpTo >= id,
    );
    const label = readBy.length
      ? `Read by ${readBy.map((r) => names.get(r.userId)).join(", ")}`
      : undefined;
    if (others.length && readBy.length === others.length)
      return { mark: "✓✓", cls: "read", label };
    if (others.length && deliveredTo.length === others.length)
      return { mark: "✓✓", cls: "", label: label ?? "Delivered" };
    return { mark: "✓", cls: "", label: label ?? "Sent" };
  }
  const invited = chat.members.filter((m) => !m.joined);
  const other =
    chat.kind === "direct"
      ? chat.members.find((m) => m.id !== me.id)
      : undefined;
  const typingNames = typing
    .filter((id) => id !== me.id)
    .map((id) => names.get(id) ?? "Someone");
  const status =
    chat.kind === "direct"
      ? typingNames.length
        ? "typing…"
        : other && describePresence(presence[other.id])
      : typingLabel(typingNames);

  const latest = messages.filter((m) => !m.status).at(-1);
  const canSuggest = !!catchUp && !!latest && latest.senderId !== me.id;
  const shownReplies =
    replies && latest && replies.forId === latest.id ? replies : null;

  async function suggestReplies() {
    if (!catchUp || !latest) return;
    const forId = latest.id;
    setReplies({ forId, state: "loading", items: [] });
    try {
      const { suggestions } = await catchUp.suggest();
      setReplies({ forId, state: "done", items: suggestions });
    } catch {
      setReplies({ forId, state: "error", items: [] });
    }
  }

  /** A suggestion only fills the box: the person reads it, edits it, and sends it themselves. */
  function pickSuggestion(text: string) {
    edit(text);
    inputRef.current?.focus();
  }

  function edit(value: string) {
    setDraft(value);
    // Tell the others at most every couple of seconds while the draft has text.
    const now = Date.now();
    if (value.trim() && now - lastTypingSent.current > TYPING_EVERY_MS) {
      lastTypingSent.current = now;
      onTyping();
    }
  }

  // Braces matter: newer browsers return a Promise from scrollIntoView, and an
  // effect that returns anything but a cleanup function crashes React.
  const [flash, setFlash] = useState<string | null>(null);
  const jumpedAt = useRef(0);
  useEffect(() => {
    if (focus && focus.at !== jumpedAt.current) {
      const el = document.getElementById(`msg-${focus.messageId}`);
      if (el) {
        jumpedAt.current = focus.at;
        el.scrollIntoView({ block: "center" });
        setFlash(focus.messageId);
        const t = setTimeout(() => setFlash(null), 2000);
        return () => clearTimeout(t);
      }
    }
    // Stay put after jumping to an older message until a new one arrives.
    if (focus && Date.now() - focus.at < 1500) return;
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, chat.id, focus]);

  function send(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (editing) {
      if (!body) return;
      const target = editing;
      setChangeError(null);
      onEdit(target, body).then(
        () => {
          setEditing(null);
          setDraft("");
        },
        (err) =>
          setChangeError(
            err instanceof Error ? err.message : "Couldn't save the edit.",
          ),
      );
      return;
    }
    if (!body && !ready.length) return;
    if (uploading) return;
    setDraft("");
    lastTypingSent.current = 0;
    const attachments = ready.map((f) => ({
      id: f.attachmentId!,
      name: f.file.name,
      contentType: f.file.type,
      size: f.file.size,
      url: f.preview ?? "",
    }));
    setFiles([]);
    const quote = replyTo
      ? {
          id: replyTo.id,
          senderId: replyTo.senderId,
          body: replyTo.body.slice(0, 160),
          deleted: false,
        }
      : null;
    setReplyTo(null);
    onSend(body, quote, attachments); // shows at once; delivery state appears on the bubble
  }

  return (
    <section className="chat">
      <header>
        <Avatar
          id={other?.id ?? chat.id}
          name={chat.title}
          group={chat.kind === "group"}
          online={!!other && !!presence[other.id]?.online}
        />
        <div className="title">
          <h2>{chat.title}</h2>
          <div
            className={`sub ${typingNames.length ? "typing" : ""}`}
            aria-live="polite"
          >
            {status || chat.members.map(handleOf).join(", ")}
            {invited.length > 0 &&
              ` · not joined yet: ${invited.map(handleOf).join(", ")}`}
          </div>
        </div>
        <div className="actions">
          {catchUp && (
            <button
              className="link small"
              onClick={() => void runCatchUp()}
              disabled={summary?.state === "loading"}
              title="Summarise what you missed"
            >
              ✨ <span className="label-text">Catch me up</span>
            </button>
          )}
          {chat.kind === "group" && (
            <button
              className="icon-btn"
              onClick={() => setShowInfo((v) => !v)}
              aria-expanded={showInfo}
              aria-label="Group info"
              title="Group info"
            >
              ⓘ
            </button>
          )}
          {other && (
            <>
              <button
                className="icon-btn"
                aria-label="More options"
                title="More options"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                ⋯
              </button>
              {menuOpen && (
                <div
                  className="menu"
                  role="menu"
                  onKeyDown={(e) => e.key === "Escape" && setMenuOpen(false)}
                >
                  <button
                    role="menuitem"
                    autoFocus
                    onClick={() => {
                      setMenuOpen(false);
                      if (chat.blockedByYou) void api.unblock(other.id);
                      else if (
                        window.confirm(
                          `Block ${other.displayName}? They won't be able to message you or see when you're online.`,
                        )
                      )
                        void api.block(other.id);
                    }}
                  >
                    {chat.blockedByYou
                      ? `Unblock ${other.displayName}`
                      : `Block ${other.displayName}`}
                  </button>
                  <button
                    role="menuitem"
                    className="danger-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setReporting(true);
                    }}
                  >
                    Report {other.displayName}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </header>
      {reporting && other && (
        <ReportDialog
          person={other}
          chatId={chat.id}
          onClose={() => setReporting(false)}
        />
      )}
      {showInfo && chat.kind === "group" && (
        <GroupInfo
          chat={chat}
          me={me}
          onClose={() => setShowInfo(false)}
          onLeft={onLeft}
        />
      )}
      {catchUp && !bannerHidden && !summary && catchUp.unreadAtOpen >= 3 && (
        <div className="catchup-banner">
          <span>{catchUp.unreadAtOpen} new messages</span>
          <button onClick={() => void runCatchUp()}>Catch me up</button>
          <button
            className="link"
            aria-label="Dismiss"
            onClick={() => setBannerHidden(true)}
          >
            ×
          </button>
        </div>
      )}
      {summary && (
        <div className="catchup" role="status">
          <div className="row spread">
            <strong className="small">
              {summary.state === "loading"
                ? "Reading what you missed…"
                : catchUp?.provider === "fake"
                  ? "Sample summary (no AI key on this server)"
                  : "Summary by Claude"}
            </strong>
            <button
              className="link"
              aria-label="Close summary"
              onClick={() => setSummary(null)}
            >
              ×
            </button>
          </div>
          {summary.state === "done" && (
            <div className="catchup-text">{summary.result.summary}</div>
          )}
          {summary.state === "error" && (
            <div className="error small">{summary.message}</div>
          )}
          {summary.state === "done" && summary.result.messageCount > 0 && (
            <div className="muted tiny">
              Covers {summary.result.messageCount} messages. AI can get things
              wrong.
            </div>
          )}
        </div>
      )}
      <div className="messages">
        {messages.length === 0 && <p className="muted center">Say hello 👋</p>}
        {messages.map((m, i) => (
          <Fragment key={m.id}>
            {(i === 0 ||
              dayOf(messages[i - 1]!.createdAt) !== dayOf(m.createdAt)) && (
              <div className="day" role="separator">
                {dayOf(m.createdAt)}
              </div>
            )}
            {(() => {
              if (m.kind === "system") {
                return (
                  <div key={m.id} className="system-message" role="note">
                    {m.body}
                  </div>
                );
              }
              const mine = m.senderId === me.id;
              return (
                <div
                  key={m.id}
                  id={`msg-${m.id}`}
                  className={`bubble ${mine ? "mine" : ""} ${m.status ?? ""} ${flash === m.id ? "flash" : ""} ${selected === m.id ? "selected" : ""}`}
                  onClick={(e) => {
                    // On touch screens there's no hover: a tap on the bubble shows its actions.
                    if ((e.target as Element).closest("a, button")) return;
                    setSelected((id) => (id === m.id ? null : m.id));
                  }}
                >
                  {!mine && chat.kind === "group" && (
                    <div
                      className="sender"
                      style={{ ["--hue" as string]: hueOf(m.senderId) }}
                    >
                      {names.get(m.senderId)}
                    </div>
                  )}
                  {m.replyTo && !m.deleted && (
                    <div className="quote">
                      <div className="sender">
                        {m.replyTo.senderId === me.id
                          ? "You"
                          : (names.get(m.replyTo.senderId) ?? "Someone")}
                      </div>
                      <div className="quote-body">
                        {m.replyTo.deleted ? (
                          <em>Deleted message</em>
                        ) : (
                          m.replyTo.body
                        )}
                      </div>
                    </div>
                  )}
                  {!m.deleted && m.attachments.length > 0 && (
                    <Attachments items={m.attachments} />
                  )}
                  {m.deleted ? (
                    <div className="deleted">
                      {mine
                        ? "You deleted this message"
                        : "This message was deleted"}
                    </div>
                  ) : (
                    m.body && <div>{m.body}</div>
                  )}
                  <div className="meta">
                    {m.editedAt && !m.deleted && (
                      <span title={`Edited ${time(m.editedAt)}`}>
                        edited ·{" "}
                      </span>
                    )}
                    {time(m.createdAt)}
                    {mine && m.status === "pending" && (
                      <span title="Sending"> · sending…</span>
                    )}
                    {mine &&
                      !m.status &&
                      (() => {
                        const t = ticks(m.id);
                        return (
                          <span
                            className={`ticks ${t.cls}`}
                            title={t.label}
                            aria-label={t.label}
                          >
                            {" "}
                            {t.mark}
                          </span>
                        );
                      })()}
                  </div>
                  {m.reactions.length > 0 && (
                    <div className="reactions">
                      {m.reactions.map((r) => (
                        <button
                          key={r.emoji}
                          type="button"
                          className={`reaction ${r.userIds.includes(me.id) ? "mine" : ""}`}
                          title={r.userIds
                            .map((id) => (id === me.id ? "You" : names.get(id)))
                            .join(", ")}
                          onClick={() => onReact(m, r.emoji)}
                        >
                          {r.emoji}{" "}
                          {r.userIds.length > 1 ? r.userIds.length : ""}
                        </button>
                      ))}
                    </div>
                  )}
                  {!m.status && !m.deleted && (
                    <div className="bubble-actions">
                      <button
                        type="button"
                        className="link tiny"
                        aria-label="Reply"
                        onClick={() => {
                          if (editing) {
                            setEditing(null);
                            setDraft("");
                          }
                          setReplyTo(m);
                          inputRef.current?.focus();
                        }}
                      >
                        ↩ Reply
                      </button>
                      <button
                        type="button"
                        className="link tiny"
                        aria-label="React"
                        aria-expanded={picking === m.id}
                        onClick={() =>
                          setPicking((id) => (id === m.id ? null : m.id))
                        }
                      >
                        ☺ React
                      </button>
                      {mine && age(m) < EDIT_WINDOW_MS && (
                        <button
                          type="button"
                          className="link tiny"
                          aria-label="Edit"
                          onClick={() => startEdit(m)}
                        >
                          ✎ Edit
                        </button>
                      )}
                      {mine && age(m) < DELETE_WINDOW_MS && (
                        <button
                          type="button"
                          className="link tiny danger"
                          aria-label="Delete"
                          onClick={() => void remove(m)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  )}
                  {picking === m.id && (
                    <div className="emoji-picker" role="menu">
                      {QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onReact(m, emoji);
                            setPicking(null);
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.status === "failed" && (
                    <button className="retry" onClick={() => onRetry(m)}>
                      Not sent. Tap to retry
                    </button>
                  )}
                </div>
              );
            })()}
          </Fragment>
        ))}
        <div ref={bottom} />
      </div>
      <div className="composer-area">
        {canSuggest && (
          <div className="suggestions">
            {!shownReplies && (
              <button
                type="button"
                className="chip"
                onClick={() => void suggestReplies()}
              >
                ✨ Suggest replies
              </button>
            )}
            {shownReplies?.state === "loading" && (
              <span className="muted small">Thinking of replies…</span>
            )}
            {shownReplies?.state === "error" && (
              <span className="error small">
                Couldn't suggest replies right now.
              </span>
            )}
            {shownReplies?.state === "done" &&
              shownReplies.items.length === 0 && (
                <span className="muted small">
                  No suggestions for this one.
                </span>
              )}
            {shownReplies?.state === "done" &&
              shownReplies.items.map((text) => (
                <button
                  type="button"
                  key={text}
                  className="chip"
                  onClick={() => pickSuggestion(text)}
                >
                  {text}
                </button>
              ))}
          </div>
        )}
        {changeError && (
          <div className="error small composer-error">{changeError}</div>
        )}
        {editing && (
          <div className="replying">
            <div className="quote">
              <div className="sender">Editing your message</div>
              <div className="quote-body">{editing.body}</div>
            </div>
            <button
              type="button"
              className="link"
              aria-label="Cancel edit"
              onClick={() => {
                setEditing(null);
                setDraft("");
                setChangeError(null);
              }}
            >
              ×
            </button>
          </div>
        )}
        {replyTo && (
          <div className="replying">
            <div className="quote">
              <div className="sender">
                Replying to{" "}
                {replyTo.senderId === me.id
                  ? "yourself"
                  : names.get(replyTo.senderId)}
              </div>
              <div className="quote-body">{replyTo.body}</div>
            </div>
            <button
              type="button"
              className="link"
              aria-label="Cancel reply"
              onClick={() => setReplyTo(null)}
            >
              ×
            </button>
          </div>
        )}
        {files.length > 0 && (
          <div className="pending-files">
            {files.map((f) => (
              <div
                key={f.key}
                className={`pending-file ${f.status}`}
                title={f.error ?? f.file.name}
              >
                {f.preview ? (
                  <img src={f.preview} alt="" />
                ) : (
                  <span className="file-icon">📄</span>
                )}
                <span className="tiny">
                  {f.status === "uploading"
                    ? "Uploading…"
                    : f.status === "failed"
                      ? f.error
                      : f.file.name}
                </span>
                <button
                  type="button"
                  className="link tiny"
                  aria-label={`Remove ${f.file.name}`}
                  onClick={() =>
                    setFiles((all) => all.filter((x) => x.key !== f.key))
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept={ATTACHMENT_TYPES.join(",")}
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {chat.canSend ? (
          <form
            className="composer"
            onSubmit={send}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!editing && e.dataTransfer.files.length)
                addFiles(e.dataTransfer.files);
            }}
          >
            {!editing && (
              <>
                <button
                  type="button"
                  className="attach"
                  aria-label="Attach photos or files"
                  onClick={() => fileInput.current?.click()}
                >
                  📎
                </button>
              </>
            )}
            <input
              ref={inputRef}
              value={draft}
              onChange={(e) => edit(e.target.value)}
              onPaste={(e) => {
                if (!editing && e.clipboardData.files.length) {
                  e.preventDefault();
                  addFiles(e.clipboardData.files);
                }
              }}
              placeholder={ready.length ? "Add a caption" : "Type a message"}
              maxLength={4000}
            />
            <button
              disabled={
                uploading || (!draft.trim() && (!!editing || !ready.length))
              }
            >
              {editing ? "Save" : "Send"}
            </button>
          </form>
        ) : (
          <div className="composer blocked-note small">
            {chat.blockedByYou && other ? (
              <>
                You blocked {other.displayName}.{" "}
                <button
                  className="link small"
                  onClick={() => void api.unblock(other.id)}
                >
                  Unblock
                </button>
              </>
            ) : (
              "You can't send messages in this chat."
            )}
          </div>
        )}
      </div>
    </section>
  );
}
