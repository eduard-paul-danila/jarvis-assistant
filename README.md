# Jarvis

[![CI](https://github.com/eduard-paul-danila/jarvis-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/eduard-paul-danila/jarvis-assistant/actions/workflows/ci.yml)

A private assistant you host yourself. It reads your Gmail and Google Calendar, tells you on Telegram what needs your attention, keeps your tasks, listens to voice messages, and reminds you when somebody has not answered your email.

It **cannot send, change or delete anything** in your Google account: it only asks for read permissions, so Google itself refuses the rest.

TypeScript on Node.js 22, SQLite, Docker. **No runtime dependencies.**

> **Language:** Jarvis speaks and understands Romanian. Emails can be in any language. The code and the documentation are in English.

## See it work, without any keys

```bash
git clone https://github.com/eduard-paul-danila/jarvis-assistant.git
cd jarvis-assistant
npm run demo
```

You need Node.js 22.18 or newer. The demo runs the real code on an invented inbox. Only the model's answers are scripted.

```
── Monday, 10:00. A recruiter writes; so does a clinic

  │ 📅 Ana Pop, Nordwind
  │ Ana Pop îți propune un interviu tehnic joi, 11 martie, la 11:00.
  │ → Confirmă ora

  (emails sent to the model: 1 of 2; the medical one never left the server)

── A voice message becomes a task

  │ 🎙 „Amintește-mi mâine la zece să o sun pe Ana.”

  │ 📝 Sună pe Ana
  │ 📅 mâine, marți, 9 martie, 10:00
```

## What it does

- **Alerts** for what matters: a person waiting for an answer, an interview that moved, a payment that is due. The rest waits for the reports at 8:00 and 20:00.
- **Tasks and reminders** in plain words, typed or spoken: "remind me tomorrow at 11 to call Ana", "every Wednesday at 18:15", "no, at 15".
- **Calendar**: today and tomorrow in the reports, and a reminder one hour before each event.
- **Open conversations**: after three working days without an answer, it tells you and drafts a short follow-up. You decide whether to send it.
- **Questions**: "did anyone from Nordwind write to me?"
- **An export** (`data/reports/export.json`) that a script or another assistant can read.

To install it, follow the **[setup guide](docs/setup.md)**. For everyday use, see **[how to use it](docs/usage.md)**.

## How it works

```mermaid
flowchart LR
    G[Gmail<br/>read only] --> R{Rules on the server}
    R -- codes, passwords, medical --> H[Counted, never sent out]
    R -- promotions, notifications --> N[Skipped, costs nothing]
    R -- the rest, redacted --> M[OpenAI<br/>text in, JSON out]
    M --> D[(SQLite)]
    C[Calendar<br/>read only] --> J[Jarvis]
    D --> J
    J <--> T[Telegram<br/>one owner]
```

| Problem | How it is handled |
|---|---|
| An email tries to give the model orders | The model has **no tools**: it gets text and returns JSON, which is checked. Links are removed from its answers, and it cannot hide a message that a person sent through LinkedIn |
| Private emails | Rules run **before** the model. Emails that look like codes, passwords or medical results stay on the server; from the rest, card numbers, IBANs and link parameters are removed |
| Forged senders | Only Gmail's own DMARC result counts. Unconfirmed senders get a warning and no "add task" button |
| Someone finds the bot | Every message from anybody but the owner is ignored. Setup links the owner with a one-time code |
| The model misunderstands | It shows what it heard and what it wrote down, with a delete button. A task changes only when you clearly ask; otherwise a new one is added, because a duplicate is easier to notice than a lost reminder |
| Models are bad at dates | The model gets a calendar to look days up in, and the code corrects plain weekdays |
| The bill | A daily token limit, and cheap rules first |
| Outages | When Gmail, OpenAI or Telegram is down, the work waits and is picked up later. A message is marked as sent only **after** it was sent, so a crash can repeat it but not lose it |
| The server | No open ports. The container is read-only, without root and without Linux capabilities |

## What leaves your server

- **OpenAI** gets the redacted text of the emails that pass the rules, including the latest one you sent in each recent conversation; your messages and voice recordings; and, when you write to Jarvis, your open tasks, email summaries and calendar titles. Medical events appear there only as "personal appointment". Requests for text are sent with `store: false`.
- **Telegram** gets the alerts, the reports and everything you write to the bot. Bot chats are not end-to-end encrypted.
- **The server** keeps summaries for 60 days, not the emails themselves. Tasks stay until you delete the database.

The privacy rules look for words, in Romanian and English. They can miss something, so read [src/privacy.ts](src/privacy.ts) before you trust them with your inbox.

## Limits

- One owner, one Gmail account, the primary calendar.
- LinkedIn has no API for private messages, so Jarvis reads the emails LinkedIn sends. For messages from connections it only knows who wrote.
- It sees the emails you sent, not your answers on LinkedIn or in the calendar.
- Working days follow the Romanian public holidays, without the ones that move, such as Easter.
- The instructions for the model call the owner "he". Change the wording in `src/` if that is not you.

## Development

```bash
npm install          # only TypeScript and the Node.js types
npm test             # 86 tests, no network
npm run typecheck
```

Each outside service sits behind a small interface (`Mailbox`, `CalendarSource`, `Model`, `Hearing`, `Messenger`), so the tests and the demo run the whole assistant with a fake world and a fake clock.

| File | Role |
|---|---|
| `src/jarvis.ts` | The rounds, reports, commands and the token limit |
| `src/privacy.ts`, `src/triage.ts` | What may leave the server, and sorting |
| `src/secretary.ts`, `src/intent.ts`, `src/tasks.ts` | Conversations about tasks, understanding them, scheduling |
| `src/chaser.ts` | Conversations without an answer |
| `src/diary.ts`, `src/calendar.ts` | Calendar |
| `src/gmail.ts`, `src/openai.ts`, `src/telegram.ts` | The outside world, over plain `fetch` |
| `src/setup.ts` | The setup in the terminal |

## License

[MIT](LICENSE)
