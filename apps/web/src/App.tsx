import type { AuthResponse, ChatDto, ServerEvent, UserDto } from "@postbox/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, connectRealtime } from "./api";
import { type LocalMessage, mergeHistory, newClientId, pendingMessage, reconcile, setStatus, withRetry } from "./outbox";
import { ChatView } from "./components/ChatView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { NewChat } from "./components/NewChat";
import { Settings } from "./components/Settings";
import { UsernamePicker } from "./components/UsernamePicker";
import { SignIn } from "./components/SignIn";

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
    return (
      <SignIn onSignedIn={(auth: AuthResponse) => setMe(auth.user)} />
    );
  if (!me.username) return <UsernamePicker me={me} onDone={setMe} />;
  return (
    <Messenger me={me} onMeChanged={setMe} onSignedOut={signedOut} />
  );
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
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, LocalMessage[]>>({});
  const loaded = useRef(new Set<string>());
  const [composing, setComposing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [online, setOnline] = useState(false);

  const upsertChat = useCallback((chat: ChatDto) => {
    setChats((list) => [chat, ...list.filter((c) => c.id !== chat.id)]);
  }, []);

  // Initial load + realtime updates.
  useEffect(() => {
    api
      .chats()
      .then(setChats)
      .catch((e) => e instanceof ApiError && e.status === 401 && onSignedOut());

    const onEvent = (e: ServerEvent) => {
      if (e.type === "chat.created") upsertChat(e.chat);
      if (e.type === "user.updated") {
        const u = e.user;
        if (u.id === me.id) onMeChanged(u);
        // Refresh names in chat member lists, and the title of direct chats.
        setChats((list) =>
          list.map((c) => {
            if (!c.members.some((m) => m.id === u.id)) return c;
            const members = c.members.map((m) => (m.id === u.id ? u : m));
            const title = c.kind === "direct" && u.id !== me.id ? u.displayName : c.title;
            return { ...c, members, title };
          }),
        );
      }
      if (e.type === "message.created") {
        const m = e.message;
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
          return [{ ...chat, lastMessage: m }, ...list.filter((c) => c.id !== m.chatId)];
        });
      }
    };
    return connectRealtime(onEvent, setOnline, onSignedOut);
  }, [me.id, onMeChanged, onSignedOut, upsertChat]);

  // Load history when a chat is opened for the first time.
  useEffect(() => {
    if (!activeId || loaded.current.has(activeId)) return;
    loaded.current.add(activeId);
    void api.messages(activeId).then((history) =>
      // Keep anything sent while history was loading.
      setMessages((all) => ({ ...all, [activeId]: mergeHistory(history, all[activeId] ?? []) })),
    );
  }, [activeId]);

  /**
   * Shows the message at once, then sends it with retries. The clientId makes
   * retries safe: the server saves it once however many attempts get through.
   */
  const sendMessage = useCallback(
    async (chatId: string, body: string, clientId = newClientId()) => {
      const update = (fn: (list: LocalMessage[]) => LocalMessage[]) =>
        setMessages((all) => ({ ...all, [chatId]: fn(all[chatId] ?? []) }));
      update((list) =>
        list.some((m) => m.clientId === clientId)
          ? setStatus(list, clientId, "pending")
          : [...list, pendingMessage(chatId, me.id, body, clientId)],
      );
      try {
        const saved = await withRetry(() => api.send(chatId, body, clientId));
        update((list) => reconcile(list, saved));
      } catch {
        update((list) => setStatus(list, clientId, "failed"));
      }
    },
    [me.id],
  );

  const active = chats.find((c) => c.id === activeId) ?? null;

  return (
    <div className={`app ${active || composing || showSettings ? "has-main" : ""}`}>
      <aside className="sidebar">
        <header>
          <div>
            <strong>{me.displayName}</strong>
            <div className="muted small">
              <span className={`dot ${online ? "on" : ""}`} /> @{me.username}
            </div>
            <div className="muted tiny">build {__APP_BUILD__}</div>
          </div>
          <div className="row">
            <button className="link" onClick={() => (setShowSettings(true), setActiveId(null), setComposing(false))}>
              Profile
            </button>
            <button className="link" onClick={() => void api.signOut().finally(onSignedOut)}>
              Sign out
            </button>
          </div>
        </header>
        <button className="new" onClick={() => (setComposing(true), setActiveId(null), setShowSettings(false))}>
          + New chat
        </button>
        <ul className="chat-list">
          {chats.length === 0 && <li className="muted small">No chats yet. Start one with someone's @username or email.</li>}
          {chats.map((c) => (
            <li key={c.id}>
              <button
                className={c.id === activeId ? "active" : ""}
                onClick={() => (setActiveId(c.id), setComposing(false), setShowSettings(false))}
              >
                <strong>{c.title}</strong>
                <span className="muted small">{c.lastMessage?.body ?? (c.kind === "group" ? "Group created" : "New chat")}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <main>
        {showSettings ? (
          <Settings me={me} onUpdated={onMeChanged} onSignedOut={onSignedOut} onClose={() => setShowSettings(false)} />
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
          <ErrorBoundary title="This chat couldn't be shown" resetKey={active.id}>
            <ChatView
              chat={active}
              me={me}
              messages={messages[active.id] ?? []}
              onSend={(body) => void sendMessage(active.id, body)}
              onRetry={(m) => void sendMessage(active.id, m.body, m.clientId!)}
            />
          </ErrorBoundary>
        ) : (
          <div className="center muted">Pick a chat or start a new one.</div>
        )}
        {(active || composing || showSettings) && (
          <button className="back link" onClick={() => (setActiveId(null), setComposing(false), setShowSettings(false))}>
            ← Chats
          </button>
        )}
      </main>
    </div>
  );
}
