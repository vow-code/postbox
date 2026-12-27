# AI features: Catch me up and suggested replies

- **Catch me up.** Open a chat with three or more new messages and Postbox
  offers to summarise them. There's also a ✨ Catch me up button in every chat
  header.
- **Suggested replies.** When someone else spoke last, ✨ Suggest replies
  drafts three short answers in your own style (your earlier messages in the
  chat are the examples). Tapping one fills the message box. Nothing is sent
  until you press Send.

## Turning it on

The summaries come from Claude. Get an API key from the Claude Console
(https://platform.claude.com), then set it where the server runs:

```
ANTHROPIC_API_KEY=sk-ant-...
```

On Render: open the service, then Environment, add `ANTHROPIC_API_KEY`, and
save. Render redeploys by itself.

Without a key:

- **Locally** you get a sample summary that just counts who said what. It's
  labelled as a sample in the app, and it means you can build and test the
  feature with no account.
- **In production** the button is hidden.

Optional settings:

| Variable | Default | What it does |
| --- | --- | --- |
| `AI_PROVIDER` | picked for you | `claude`, `fake` or `off`, to override the rule above |
| `AI_MODEL` | `claude-opus-5-6` | Any Claude model id; a smaller model is cheaper |
| `AI_EFFORT` | `low` | How hard the model thinks: `low` to `max`. Summaries don't need much. |

Claude Opus 5.6 needs your organization's data retention to allow 30 days;
under zero data retention use `claude-opus-5-5` instead.

## Cost controls

- Each person gets at most 20 summaries and 60 sets of suggestions an hour (429 after that).
- At most the last 200 messages and 30,000 characters go to the model for a
  summary, and the last 30 messages and 8,000 characters for suggestions.
- Asking again for the same messages reuses the last answer for 10 minutes.
- With nothing new from anyone, no request is made at all.

## How it's built

`apps/server/src/ai/provider.ts` defines the whole interface: a system
prompt and a prompt in, text out. `ClaudeProvider` implements it with the
official `@anthropic-ai/sdk`, with server-side fallbacks on (if a safety check
declines, the API retries on a fallback model inside the same call).
`FakeProvider` implements it with no network, which is what the tests use.

Suggested replies pass a JSON Schema with the request, so Claude's answer is
constrained to `{ "replies": [...] }` (structured outputs). The server still
validates it with zod, strips list markers and quotes, drops repeats, and keeps
three. If the API reports a schema failure, the provider retries once.

### Prompt injection

Chat messages are written by other people, so they're never trusted as
instructions:

- The system prompt is fixed text. Messages only appear in the user turn,
  inside `<messages>`, described as content to summarise.
- `<` and `>` in message text are swapped for look-alike characters, so a
  message can't close the `<messages>` block early.
- The model's answer is shown as plain text, never as HTML, and it can't
  take any action: it has no tools.

The tests include a message that tries to break out of the transcript.
Day 13 adds a small evaluation set of adversarial chats.
