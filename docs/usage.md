# How to use it

Write or speak to your bot in Romanian.

| You say | What happens |
|---|---|
| `amintește-mi mâine la 11 să o sun pe Ana` | A reminder tomorrow at 11:00 |
| `în fiecare miercuri la 18:15 antrenament` | A task that repeats every week |
| `mută antrenamentul la 19` | Changes that task |
| `nu, la 15` | Corrects the task you have just spoken about |
| `am terminat cu factura` | Closes it |
| `mi-a scris cineva de la Nordwind?` | Answers from the last 14 days of email |

A task changes only when you clearly ask for it. Anything else becomes a new task, with a delete button.

## Commands

| Command | |
|---|---|
| `/taskuri` | Tasks and the next 7 days of calendar |
| `/astept` | Who has not answered your emails yet |
| `/nou` | What came since the last report |
| `/azi` | Tasks and emails of the last 24 hours |
| `/pauza`, `/porneste` | Alerts off until the morning, and on again |
| `/stare` | Whether everything works, and how many tokens it used today |

## When it writes to you

- **8:00 and 20:00**: a report.
- **Between 8:00 and 22:00**: alerts about important emails.
- **Any time**: the reminders you asked for, also during a pause.
- **One hour before** each calendar event.
- **On working days after 10:00**: at most two reminders about conversations without an answer. None between 24 December and 2 January.

## Voice messages

Hold the microphone in Telegram and speak for up to two minutes. Jarvis first shows what it heard, then what it did. Check the day and the hour: speech recognition makes mistakes.

The recording is sent to OpenAI. Unlike text, nothing can be removed from it first, so do not say passwords or card numbers.
