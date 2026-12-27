import type {
  AuthResponse,
  ChatDto,
  MessageDto,
  PresenceDto,
  ServerEvent,
  UserDto,
} from "@postbox/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type Realtime, api, connectRealtime } from "./api";
import { TYPING_TTL_MS, typingNow } from "./presence";
import {
  type LocalMessage,
  mergeHistory,
  newClientId,
  pendingMessage,
  reconcile,
  setStatus,
  applyUpdate,
  withReaction,
  withRetry,
} from "./outbox";
import { ChatView } from "./components/ChatView";
import { Search } from "./components/Search";
import { Avatar } from "./components/Avatar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { NewChat } from "./components/NewChat";
import { Settings } from "./components/Settings";
import { UsernamePicker } from "./components/UsernamePicker";
import { SignIn } from "./components/SignIn";

/** "14:05" today, "Mon" this week, "12 Dec" before that. */
function shortTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (now.getTime() - d.getTime() < 6 * 86_400_000)
    return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function App() {
  const [me, setMe] = useState<UserDto | null>(null);
  const [checking, setChecking] = useState(true);

  // The httpOnly cookie is invisible to scripts, so ask the server who we are.
  useEffect(() => {
    api
      .me()
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setChecking(false));
  }, []);

  const signedOut = useCallback(() => setMe(null), []);

  if (checking) return <div className="center muted">Loading…</div>;
  if (!me)
    return <SignIn onSignedIn={(auth: AuthResponse) => setMe(auth.user)} />;
  if (!me.username) return <UsernamePicker me={me} onDone={setMe} />;
  return <Messenger me={me} onMeChanged={setMe} onSignedOut={signedOut} />;
}

function Messenger({
  me,
  onMeChanged,
  onSignedOut,
}: {
  me: UserDto;
  onMeChanged: (user: UserDto) => void;
  onSignedOut: () => void;
}) {
  const [chats, setChats] = useState<ChatDto[]>([]);
  // A notification opens the app at /?chat=<id>; start there, then tidy the address.
  const [activeId, setActiveId] = useState<string | null>(() =>
    new URLSearchParams(location.search).get("chat"),
  );
  useEffect(() => {
    if (new URLSearchParams(location.search).has("chat"))
      history.replaceState(null, "", location.pathname);
    // A notification tapped while the app is already open.
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "open-chat" && typeof e.data.chatId === "string") {
        setActiveId(e.data.chatId);
        setComposing(false);
        setShowSettings(false);
      }
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () =>
      navigator.serviceWorker?.removeEventListener("message", onMessage);
  }, []);
  const [messages, setMessages] = useState<Record<string, LocalMessage[]>>({});
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [searching, setSearching] = useState(false);
  const [focus, setFocus] = useState<{
    chatId: string;
    messageId: string;
    at: number;
  } | null>(null);
  const loaded = useRef(new Set<string>());
  const [composing, setComposing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [online, setOnline] = useState(false);
  const [presence, setPresence] = useState<Record<string, PresenceDto>>({});
  // chatId -> userId -> time the "typing…" hint expires
  const [typing, setTyping] = useState<Record<string, Record<string, number>>>(
    {},
  );
  const realtime = useRef<Realtime | null>(null);
  const [catchUpProvider, setCatchUpProvider] = useState<string | null>(null);
  // Where the open chat stood when you opened it, before it got marked read.
  const [opened, setOpened] = useState<{
    chatId: string;
    since: string | null;
    unread: number;
  } | null>(null);

  useEffect(() => {
    api
      .features()
      .then((f) => setCatchUpProvider(f.catchUp))
      .catch(() => {});
  }, []);

  // Values the realtime handlers read without re-subscribing.
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;
  const lastSeen = useRef<string | undefined>(undefined);
  const counted = useRef(new Set<string>()); // message ids already added to unread counts
  const saw = (id: string) => {
    if (!lastSeen.current || id > lastSeen.current) lastSeen.current = id;
  };

  const upsertChat = useCallback((chat: ChatDto) => {
    setChats((list) => [chat, ...list.filter((c) => c.id !== chat.id)]);
  }, []);

  // Initial load + realtime updates.
  useEffect(() => {
    api
      .chats()
      .then((list) => {
        setChats(list);
        // Opening the app means the latest messages reached this device.
        for (const c of list) {
          const last = c.lastMessage;
          if (last) saw(last.id);
          const mine = c.receipts.find((r) => r.userId === me.id);
          if (
            last &&
            last.senderId !== me.id &&
            (!mine?.deliveredUpTo || mine.deliveredUpTo < last.id)
          ) {
            void api.receipts(c.id, { deliveredUpTo: last.id }).catch(() => {});
          }
        }
      })
      .catch((e) => e instanceof ApiError && e.status === 401 && onSignedOut());

    const loadPresence = () =>
      api
        .presence()
        .then((list) =>
          setPresence(Object.fromEntries(list.map((p) => [p.userId, p]))),
        )
        .catch(() => {});

    const stopTyping = (chatId: string, userId: string) =>
      setTyping((all) => {
        if (!all[chatId]?.[userId]) return all;
        const { [userId]: _, ...rest } = all[chatId]!;
        return { ...all, [chatId]: rest };
      });

    const onEvent = (e: ServerEvent) => {
      if (e.type === "chat.created") {
        upsertChat(e.chat);
        void loadPresence(); // new people to know about
      }
      if (e.type === "chat.updated")
        setChats((list) =>
          list.map((c) =>
            c.id === e.chat.id
              ? {
                  ...e.chat,
                  lastMessage:
                    c.lastMessage &&
                    e.chat.lastMessage &&
                    c.lastMessage.id > e.chat.lastMessage.id
                      ? c.lastMessage
                      : e.chat.lastMessage,
                }
              : c,
          ),
        );
      if (e.type === "chat.removed") {
        setChats((list) => list.filter((c) => c.id !== e.chatId));
        if (activeRef.current === e.chatId) setActiveId(null);
      }
      if (e.type === "presence.updated")
        setPresence((all) => ({ ...all, [e.presence.userId]: e.presence }));
      if (e.type === "typing") {
        const until = Date.now() + TYPING_TTL_MS;
        setTyping((all) => ({
          ...all,
          [e.chatId]: { ...all[e.chatId], [e.userId]: until },
        }));
        setTimeout(() => {
          setTyping((all) => {
            const at = all[e.chatId]?.[e.userId];
            if (!at || at > Date.now()) return all; // refreshed since
            const { [e.userId]: _, ...rest } = all[e.chatId]!;
            return { ...all, [e.chatId]: rest };
          });
        }, TYPING_TTL_MS + 50);
      }
      if (e.type === "user.updated") {
        const u = e.user;
        if (u.id === me.id) onMeChanged(u);
        // Refresh names in chat member lists, and the title of direct chats.
        setChats((list) =>
          list.map((c) => {
            if (!c.members.some((m) => m.id === u.id)) return c;
            const members = c.members.map((m) => (m.id === u.id ? u : m));
            const title =
              c.kind === "direct" && u.id !== me.id ? u.displayName : c.title;
            return { ...c, members, title };
          }),
        );
      }
      if (e.type === "receipt.updated") {
        setChats((list) =>
          list.map((c) =>
            c.id === e.chatId
              ? {
                  ...c,
                  receipts: c.receipts.map((r) =>
                    r.userId === e.receipt.userId ? e.receipt : r,
                  ),
                }
              : c,
          ),
        );
      }
      if (e.type === "message.updated") {
        const m = e.message;
        setMessages((all) => {
          const list = all[m.chatId];
          if (!list) return all;
          return { ...all, [m.chatId]: applyUpdate(list, m) };
        });
        setChats((list) =>
          list.map((c) =>
            c.lastMessage?.id === m.id ? { ...c, lastMessage: m } : c,
          ),
        );
      }
      if (e.type === "reactions.updated") {
        setMessages((all) => {
          const list = all[e.chatId];
          if (!list) return all;
          return {
            ...all,
            [e.chatId]: list.map((m) =>
              m.id === e.messageId ? { ...m, reactions: e.reactions } : m,
            ),
          };
        });
      }
      if (e.type === "message.created") {
        stopTyping(e.message.chatId, e.message.senderId); // their message arrived
        applyMessage(e.message);
      }
      if (e.type === "hello") {
        void loadPresence(); // anything could have changed while we were away
        if (wasOffline) void catchUp();
      }
    };

    /** One new message, from the socket or from catch-up after being offline. */
    const applyMessage = (m: MessageDto) => {
      saw(m.id);
      // It reached this device: tell the sender (✓✓).
      if (m.senderId !== me.id)
        void api.receipts(m.chatId, { deliveredUpTo: m.id }).catch(() => {});
      const firstTime = !counted.current.has(m.id);
      counted.current.add(m.id);
      setMessages((all) => {
        const list = all[m.chatId];
        if (!list) return all; // not opened yet; history loads when it is
        return { ...all, [m.chatId]: reconcile(list, m) };
      });
      setChats((list) => {
        const chat = list.find((c) => c.id === m.chatId);
        if (!chat) {
          void api.chats().then(setChats); // a chat we haven't seen yet
          return list;
        }
        const reading =
          activeRef.current === m.chatId &&
          document.visibilityState === "visible";
        const unreadCount =
          m.senderId !== me.id && !reading && firstTime
            ? chat.unreadCount + 1
            : chat.unreadCount;
        const lastMessage =
          !chat.lastMessage || m.id > chat.lastMessage.id
            ? m
            : chat.lastMessage;
        return [
          { ...chat, lastMessage, unreadCount },
          ...list.filter((c) => c.id !== m.chatId),
        ];
      });
    };

    /**
     * After a dropped connection: refresh the chat list (new chats, unread
     * counts, receipts), then fetch every message missed since the newest one
     * this device saw, page by page, into the chats that are open.
     */
    let wasOffline = false;
    const catchUp = async () => {
      wasOffline = false;
      try {
        setChats(await api.chats());
        let since = lastSeen.current;
        for (let page = 0; page < 20; page++) {
          const { messages: missed, hasMore } = await api.sync(since);
          missed.forEach((m) => {
            saw(m.id);
            setMessages((all) =>
              all[m.chatId]
                ? { ...all, [m.chatId]: reconcile(all[m.chatId]!, m) }
                : all,
            );
            if (m.senderId !== me.id)
              void api
                .receipts(m.chatId, { deliveredUpTo: m.id })
                .catch(() => {});
          });
          if (!hasMore || !missed.length) break;
          since = missed.at(-1)!.id;
        }
        // Edits, deletes and reactions on older messages aren't in the sync feed,
        // so reload the open chat's latest page, and other chats when next opened.
        const open = activeRef.current;
        loaded.current = new Set(open ? [open] : []);
        if (open) {
          const history = await api.messages(open);
          // The fresh page replaces the cached copy; only messages still sending are kept.
          setMessages((all) => ({
            ...all,
            [open]: mergeHistory(
              history,
              (all[open] ?? []).filter((m) => m.status),
            ),
          }));
        }
      } catch {
        // The next reconnect tries again.
      }
    };

    const rt = connectRealtime(
      onEvent,
      (isOnline) => {
        if (!isOnline) wasOffline = true;
        setOnline(isOnline);
      },
      onSignedOut,
    );
    realtime.current = rt;
    return () => {
      realtime.current = null;
      rt.close();
    };
  }, [me.id, onMeChanged, onSignedOut, upsertChat]);

  // Snapshot the read marker on open (declared before the effect that marks it read).
  useEffect(() => {
    if (!activeId) {
      setOpened(null);
      return;
    }
    const chat = chats.find((c) => c.id === activeId);
    const mine = chat?.receipts.find((r) => r.userId === me.id);
    setOpened({
      chatId: activeId,
      since: mine?.readUpTo ?? null,
      unread: chat?.unreadCount ?? 0,
    });
    // Only on opening; later changes to the chat list shouldn't move it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // Load history when a chat is opened for the first time.
  useEffect(() => {
    if (!activeId || loaded.current.has(activeId)) return;
    loaded.current.add(activeId);
    void api.messages(activeId).then((history) => {
      history.forEach((m) => saw(m.id));
      // Keep anything sent while history was loading.
      setMessages((all) => ({
        ...all,
        [activeId]: mergeHistory(history, all[activeId] ?? []),
      }));
    });
  }, [activeId]);

  /**
   * Shows the message at once, then sends it with retries. The clientId makes
   * retries safe: the server saves it once however many attempts get through.
   */
  const sendMessage = useCallback(
    async (
      chatId: string,
      body: string,
      clientId = newClientId(),
      replyTo: LocalMessage["replyTo"] = null,
      attachments: LocalMessage["attachments"] = [],
    ) => {
      const update = (fn: (list: LocalMessage[]) => LocalMessage[]) =>
        setMessages((all) => ({ ...all, [chatId]: fn(all[chatId] ?? []) }));
      update((list) =>
        list.some((m) => m.clientId === clientId)
          ? setStatus(list, clientId, "pending")
          : [
              ...list,
              pendingMessage(
                chatId,
                me.id,
                body,
                clientId,
                replyTo,
                attachments,
              ),
            ],
      );
      try {
        const saved = await withRetry(() =>
          api.send(
            chatId,
            body,
            clientId,
            replyTo?.id,
            attachments.map((a) => a.id),
          ),
        );
        update((list) => reconcile(list, saved));
      } catch {
        update((list) => setStatus(list, clientId, "failed"));
      }
    },
    [me.id],
  );

  /**
   * Opens a chat at one message (from search): loads its history, then older
   * pages until that message is in it (up to 10 pages back), and scrolls to it.
   */
  const jumpTo = useCallback(async (chatId: string, messageId: string) => {
    setActiveId(chatId);
    setComposing(false);
    setShowSettings(false);
    const put = (list: LocalMessage[]) =>
      setMessages((all) => ({ ...all, [chatId]: list }));
    let list = messagesRef.current[chatId];
    if (!list || !loaded.current.has(chatId)) {
      loaded.current.add(chatId);
      const history = await api.messages(chatId);
      history.forEach((m) => saw(m.id));
      list = mergeHistory(history, messagesRef.current[chatId] ?? []);
      put(list);
    }
    for (
      let page = 0;
      page < 10 && !list.some((m) => m.id === messageId);
      page++
    ) {
      const oldest = list.find((m) => !m.status)?.id;
      if (!oldest) break;
      const older = await api.messages(chatId, oldest);
      if (!older.length) break;
      list = mergeHistory(older, list);
      put(list);
    }
    setFocus({ chatId, messageId, at: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allNames = new Map(
    chats.flatMap((c) =>
      c.members.map(
        (m) => [m.id, m.id === me.id ? "You" : m.displayName] as const,
      ),
    ),
  );

  const active = chats.find((c) => c.id === activeId) ?? null;

  // Mark the open chat as read up to its newest saved message while the tab is visible.
  const [visible, setVisible] = useState(
    document.visibilityState === "visible",
  );
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  const activeList = activeId ? messages[activeId] : undefined;
  const newestSaved = activeList?.filter((m) => !m.status).at(-1)?.id;
  const myReadUpTo =
    active?.receipts.find((r) => r.userId === me.id)?.readUpTo ?? null;
  useEffect(() => {
    if (!activeId || !visible || !newestSaved) return;
    if (myReadUpTo && myReadUpTo >= newestSaved) return;
    setChats((list) =>
      list.map((c) => (c.id === activeId ? { ...c, unreadCount: 0 } : c)),
    );
    void api.receipts(activeId, { readUpTo: newestSaved }).catch(() => {});
  }, [activeId, visible, newestSaved, myReadUpTo]);

  // Unread total in the tab title, like other messengers.
  const totalUnread = chats.reduce((n, c) => n + c.unreadCount, 0);
  useEffect(() => {
    document.title = totalUnread
      ? `(${totalUnread}) Postbox`
      : "Postbox · chat without phone numbers";
  }, [totalUnread]);

  return (
    <div
      className={`app ${active || composing || showSettings ? "has-main" : ""}`}
    >
      <aside className="sidebar" aria-label="Chats">
        <h1 className="visually-hidden">Postbox</h1>
        <header>
          <div className="me">
            <Avatar id={me.id} name={me.displayName} online={online} />
            <div style={{ minWidth: 0 }}>
              <strong>{me.displayName}</strong>
              <div className="muted small">
                @{me.username}
                {online ? "" : " · reconnecting…"}
              </div>
            </div>
          </div>
          <div className="row" style={{ gap: "0.1rem" }}>
            <button
              className="icon-btn"
              aria-label="Profile and settings"
              title="Profile and settings"
              onClick={() => (
                setShowSettings(true),
                setActiveId(null),
                setComposing(false)
              )}
            >
              ⚙
            </button>
            <button
              className="icon-btn"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => void api.signOut().finally(onSignedOut)}
            >
              ⏻
            </button>
          </div>
        </header>
        <div className="sidebar-actions">
          <button
            className="new"
            onClick={() => (
              setComposing(true),
              setActiveId(null),
              setShowSettings(false)
            )}
          >
            + New chat
          </button>
        </div>
        <Search
          names={allNames}
          onActive={setSearching}
          onOpen={(r) => void jumpTo(r.message.chatId, r.message.id)}
        />
        <ul className="chat-list" hidden={searching}>
          {chats.length === 0 && (
            <li className="empty muted small">
              No chats yet. Start one with someone's @username or email.
            </li>
          )}
          {chats.map((c) => {
            const other =
              c.kind === "direct"
                ? c.members.find((m) => m.id !== me.id)
                : undefined;
            const isTyping = typingNow(typing[c.id]).length > 0;
            const last = c.lastMessage;
            const preview = last?.deleted
              ? "This message was deleted"
              : last && !last.body
                ? "📎 Photo or file"
                : last
                  ? `${last.senderId === me.id ? "You: " : c.kind === "group" && last.kind === "user" ? `${allNames.get(last.senderId) ?? "Someone"}: ` : ""}${last.body}`
                  : c.kind === "group"
                    ? "Group created"
                    : "Say hello 👋";
            return (
              <li key={c.id}>
                <button
                  className={`chat-row ${c.id === activeId ? "active" : ""} ${c.unreadCount > 0 ? "unread" : ""}`}
                  aria-current={c.id === activeId ? "true" : undefined}
                  onClick={() => (
                    setActiveId(c.id),
                    setComposing(false),
                    setShowSettings(false)
                  )}
                >
                  <Avatar
                    id={other?.id ?? c.id}
                    name={c.title}
                    group={c.kind === "group"}
                    online={!!other && !!presence[other.id]?.online}
                  />
                  <span className="text">
                    <span className="line">
                      <span className="name">{c.title}</span>
                      <span className="when">
                        {shortTime(last?.createdAt ?? c.createdAt)}
                      </span>
                    </span>
                    <span className="line">
                      {isTyping ? (
                        <span className="preview typing">typing…</span>
                      ) : (
                        <span className="preview">{preview}</span>
                      )}
                      {c.unreadCount > 0 && (
                        <span
                          className="unread"
                          aria-label={`${c.unreadCount} unread`}
                        >
                          {c.unreadCount}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="sidebar-footer muted tiny">
          Postbox · build {__APP_BUILD__}
        </div>
      </aside>
      <main>
        {showSettings ? (
          <Settings
            me={me}
            onUpdated={onMeChanged}
            onSignedOut={onSignedOut}
            onClose={() => setShowSettings(false)}
          />
        ) : composing ? (
          <NewChat
            onCancel={() => setComposing(false)}
            onCreated={(chat) => {
              upsertChat(chat);
              setComposing(false);
              setActiveId(chat.id);
            }}
          />
        ) : active ? (
          <ErrorBoundary
            title="This chat couldn't be shown"
            resetKey={active.id}
          >
            <ChatView
              key={active.id}
              chat={active}
              focus={focus?.chatId === active.id ? focus : undefined}
              catchUp={
                catchUpProvider
                  ? {
                      provider: catchUpProvider,
                      unreadAtOpen:
                        opened?.chatId === active.id ? opened.unread : 0,
                      run: () =>
                        api.catchUp(
                          active.id,
                          (opened?.chatId === active.id
                            ? opened.since
                            : null) ?? undefined,
                        ),
                      suggest: () => api.suggestReplies(active.id),
                    }
                  : undefined
              }
              me={me}
              messages={messages[active.id] ?? []}
              presence={presence}
              typing={typingNow(typing[active.id])}
              onTyping={() =>
                realtime.current?.send({ type: "typing", chatId: active.id })
              }
              onSend={(body, replyTo, attachments) =>
                void sendMessage(
                  active.id,
                  body,
                  undefined,
                  replyTo,
                  attachments,
                )
              }
              onRetry={(m) =>
                void sendMessage(
                  active.id,
                  m.body,
                  m.clientId!,
                  m.replyTo,
                  m.attachments,
                )
              }
              onUpload={(file) => api.upload(active.id, file)}
              onEdit={async (m, body) => {
                const saved = await api.editMessage(active.id, m.id, body);
                setMessages((all) => ({
                  ...all,
                  [saved.chatId]: applyUpdate(all[saved.chatId] ?? [], saved),
                }));
              }}
              onDelete={async (m) => {
                const saved = await api.deleteMessage(active.id, m.id);
                setMessages((all) => ({
                  ...all,
                  [saved.chatId]: applyUpdate(all[saved.chatId] ?? [], saved),
                }));
                setChats((list) =>
                  list.map((c) =>
                    c.lastMessage?.id === saved.id
                      ? { ...c, lastMessage: saved }
                      : c,
                  ),
                );
              }}
              onReact={(m, emoji) => {
                const chatId = active.id;
                // Show it at once; the server's reactions.updated event confirms (or corrects) it.
                const mineBefore =
                  m.reactions.find((r) => r.userIds.includes(me.id))?.emoji ??
                  null;
                const next = mineBefore === emoji ? null : emoji;
                setMessages((all) => ({
                  ...all,
                  [chatId]: (all[chatId] ?? []).map((x) =>
                    x.id === m.id
                      ? {
                          ...x,
                          reactions: withReaction(x.reactions, me.id, next),
                        }
                      : x,
                  ),
                }));
                void api.react(chatId, m.id, next).then(
                  (reactions) =>
                    setMessages((all) => ({
                      ...all,
                      [chatId]: (all[chatId] ?? []).map((x) =>
                        x.id === m.id ? { ...x, reactions } : x,
                      ),
                    })),
                  () =>
                    setMessages((all) => ({
                      ...all,
                      [chatId]: (all[chatId] ?? []).map((x) =>
                        x.id === m.id ? { ...x, reactions: m.reactions } : x,
                      ),
                    })),
                );
              }}
              onLeft={() => {
                setChats((list) => list.filter((c) => c.id !== active.id));
                setActiveId(null);
              }}
            />
          </ErrorBoundary>
        ) : (
          <div className="welcome">
            <img src="/icons/icon-192.png" alt="" />
            <h2>Welcome to Postbox</h2>
            <p>
              Chats with just an email or an @username. No phone number needed.
            </p>
            <ul className="small">
              <li>Start a chat or a group with + New chat</li>
              <li>Share photos and files, reply, react and search</li>
              <li>
                Away for a while? ✨ Catch me up summarises what you missed
              </li>
            </ul>
          </div>
        )}
        {(active || composing || showSettings) && (
          <button
            className="back icon-btn"
            aria-label="Back to chats"
            onClick={() => (
              setActiveId(null),
              setComposing(false),
              setShowSettings(false)
            )}
          >
            ←
          </button>
        )}
      </main>
    </div>
  );
}
