# Chat conversation total (EK1-04 c, phone)

Client side of platform EK1-04 b (#813). Build flag `EXPO_PUBLIC_CHAT_CONVERSATIONS=1`, **OFF** by default:
with it off the chat screen and the request bodies are exactly as before.

- First send opens a conversation (`POST /research/conversations`, server-issued uuid id). If that fails
  (older server, flag off there, rate limit) the send goes out as the legacy body, without an id.
- Every chat call of that run carries `conversationId` (`/research/cascade` and `/research/cascade/selected`).
  A 409 (closed elsewhere) drops the id; the next send opens a fresh conversation.
- "Close chat and show total" closes it (`POST .../:id/close`), reads `GET .../:id/usage` and shows what the
  server returned: the matched total from `totalMicroUsd` (exact decimal, no float), or "unknown" for
  `open`, `call-open`, `unreadable` or any shape that is not a closed, final, matched answer.
  Unknown is never shown as zero. A failed close shows a retryable error.
- Memory only; nothing persisted. No provider key or secret is involved. While offline mode blocks AI
  requests the close call is blocked too (unknown-write rule); the line then says that the chat was not
  closed, that its total is not known, and which setting to turn off.
- One total on the screen: once the server has answered, the "cost and tokens unknown" line above it goes.
  It stays while the chat is open and after a failed close. A blocked close says itself that the total is not known.
- The total covers one server conversation. When the screen also shows messages that do not belong to it (from before a
  restart, from a chat closed earlier, or asked without an id), a line under the total says that not every message is counted.
- Code: `lib/chatConversation.ts` (flag, parsers), `lib/api.ts` (3 calls + optional id), `app/chat/index.tsx`.
