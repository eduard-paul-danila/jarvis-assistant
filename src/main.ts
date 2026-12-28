import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, loadSecrets } from './config.ts';
import { GoogleCalendar } from './calendar.ts';
import { Gmail } from './gmail.ts';
import { GoogleAccess } from './google.ts';
import { Jarvis } from './jarvis.ts';
import { OpenAi } from './openai.ts';
import { Store } from './store.ts';
import { Telegram } from './telegram.ts';

if (!process.env.OWNER_NAME?.trim()) throw new Error('OWNER_NAME is missing. Copy .env.example to .env and fill it in.');
const secrets = loadSecrets();
mkdirSync(join(config.dataDir, 'reports'), { recursive: true });
const store = new Store(join(config.dataDir, 'jarvis.db'));
const telegram = new Telegram(secrets.telegram.botToken, secrets.telegram.ownerId);
const openAi = new OpenAi(secrets.openaiApiKey, config.model, config.hearingModel);
const google = new GoogleAccess(secrets.google);
const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

const jarvis = new Jarvis(
  {
    mailbox: new Gmail(google),
    calendar: new GoogleCalendar(google, config.timeZone),
    model: openAi,
    hearing: openAi,
    messenger: telegram,
    store,
    log,
    now: Date.now,
    writeExport(json) {
      const path = join(config.dataDir, 'reports', 'export.json');
      writeFileSync(`${path}.tmp`, json, { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    },
  },
  config,
);

let running = true;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function watchInbox(): Promise<void> {
  while (running) {
    await jarvis.tick().catch((error) => log(`round failed: ${error.message}`));
    await sleep(config.pollMinutes * 60_000);
  }
}

async function listen(): Promise<void> {
  while (running) {
    try {
      for (const update of await telegram.updates(Number(store.get('telegramOffset') ?? 0))) {
        // Moved on first, so that one bad message cannot block the bot forever.
        store.set('telegramOffset', String(update.update_id + 1));
        if (!telegram.isFromOwner(update)) continue;
        if (update.message?.text) await jarvis.handle(update.message.text);
        if (update.message?.voice) await jarvis.hear(update.message.voice);
        const press = update.callback_query;
        if (press?.data && press.message) {
          await telegram.confirmPress(press.id).catch(() => {});
          await jarvis.press(press.data, press.message.message_id);
        }
      }
    } catch (error) {
      log(`telegram: ${(error as Error).message}`);
      await sleep(10_000);
    }
  }
}

async function remind(): Promise<void> {
  while (running) {
    await jarvis.remind().catch((error) => log(`reminder failed: ${error.message}`));
    await sleep(15_000);
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    running = false;
    store.close();
    process.exit(0);
  });
}

log('Jarvis started');
void watchInbox();
void listen();
void remind();
telegram.showCommands([
  { command: 'taskuri', description: 'taskurile și calendarul' },
  { command: 'azi', description: 'taskurile și emailurile de azi' },
  { command: 'astept', description: 'cine nu ți-a răspuns încă' },
  { command: 'nou', description: 'ce emailuri au venit' },
  { command: 'pauza', description: 'fără alerte până mâine' },
  { command: 'porneste', description: 'pornește alertele' },
  { command: 'stare', description: 'dacă funcționez cum trebuie' },
]).catch((error) => log(`commands: ${error.message}`));
