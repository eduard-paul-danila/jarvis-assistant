# Setup

You need a computer or a small server that stays on, with Docker and the Compose plugin. Jarvis is limited to 192 MB of memory and opens no ports.

Never paste a key into an issue, a chat or a commit. The setup asks for the keys in the terminal and keeps them in `secrets/`, which git ignores.

## 1. Telegram bot

1. In Telegram, open **@BotFather** (the one with the blue check mark) and send `/newbot`.
2. Choose a name, and a username that ends in `bot`.
3. Keep the token for step 5.

## 2. Google access

1. Open [Google Auth Platform, Personal mode](https://console.cloud.google.com/auth/overview/personal) and let Google create a new project.
2. Personal mode is for apps used only by their owner, and the permission does not expire. If Google does not offer it to you, the **Testing** mode also works, but there the permission expires after 7 days and has to be renewed.
3. Create a client of type **Desktop app** and keep its client ID and client secret.
4. In the same project, enable the **Gmail API** and the **Google Calendar API**.

Jarvis asks for two permissions, both read-only: `gmail.readonly` and `calendar.events.readonly`.

## 3. OpenAI key

Create a [new key](https://platform.openai.com/api-keys) only for Jarvis, so that you can revoke it without breaking anything else. Set a monthly budget there too.

## 4. Get the code

```bash
git clone https://github.com/eduard-paul-danila/jarvis-assistant.git
cd jarvis-assistant
cp .env.example .env      # then write your name in it
mkdir -p data secrets && chmod 700 data secrets
```

The container runs as user 1000. If `id -u` shows another number, also run `sudo chown 1000:1000 data secrets`.

## 5. Enter the keys

```bash
docker compose run --rm setup
```

The setup speaks Romanian. It asks for these, in this order:

1. **The Telegram token.** Then open your bot, press Start and send it the code from the terminal. From then on it answers only you.
2. **The Google client ID and secret.** It prints an address to open in a browser. Approve both permissions. At the end the browser says that the page cannot be reached, which is expected: copy the whole address from the address bar and paste it into the terminal.
3. **The OpenAI key.**

Keys stay invisible while you paste them.

## 6. Start

```bash
docker compose up -d --build jarvis
docker compose logs jarvis      # should say "Jarvis started"
```

Send `/stare` to your bot: it tells you when it last read your email. The first run only takes stock and sends one report.

## Maintenance

| What | How |
|---|---|
| Update | `git pull && docker compose up -d --build jarvis` |
| Renew only the Google permission | `docker compose run --rm google && docker compose restart jarvis` |
| Stop | `docker compose down` |
| Back up | Copy `data/`. It holds summaries of your emails, so keep the copy private |

To remove its access completely, delete the app from [your Google connections](https://myaccount.google.com/connections), revoke the OpenAI key, and send `/deletebot` to @BotFather.

## Settings

They live in `.env`; run `docker compose up -d` after a change.

| Name | Default | Meaning |
|---|---|---|
| `OWNER_NAME` | required | Your first name |
| `OWNER_ABOUT` | a software engineer in Romania who is looking for a job | Tells the model what matters in your inbox |
| `TIME_ZONE` | `Europe/Bucharest` | |
| `TOKENS_PER_DAY` | `300000` | Once reached, no more calls to OpenAI until midnight |
| `OPENAI_MODEL` | `gpt-4.1-mini` | |
| `OPENAI_HEARING_MODEL` | `gpt-4o-mini-transcribe` | For voice messages |
