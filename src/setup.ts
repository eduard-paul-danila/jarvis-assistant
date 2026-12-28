import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { config, loadSecrets, type Secrets } from './config.ts';
import { SCOPES } from './google.ts';
import { requestJson } from './http.ts';
import { Telegram } from './telegram.ts';

const REDIRECT = 'http://127.0.0.1:8765';

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const terminal = createInterface({ input: process.stdin, output, terminal: true });

async function ask(question: string, secret = false): Promise<string> {
  // readline redraws its own line, so a visible question has to go through it.
  if (secret) process.stdout.write(question);
  hidden = secret;
  const answer = (await terminal.question(secret ? '' : question)).trim();
  hidden = false;
  if (secret) process.stdout.write(answer ? '(primit)\n' : '(gol)\n');
  return answer || ask(question, secret);
}

async function setUpTelegram(): Promise<Secrets['telegram']> {
  for (;;) {
    const botToken = await ask('Tokenul de la BotFather (nu se vede când îl lipești): ', true);
    const bot = new Telegram(botToken, 0);
    let username: string;
    try {
      ({ username } = await bot.me());
    } catch (error) {
      console.log(`Nu merge: ${(error as Error).message}. Mai încearcă.`);
      continue;
    }
    // The code proves that the chat belongs to the person at this terminal.
    const code = String(randomInt(100_000, 1_000_000));
    console.log(`\nDeschide https://t.me/${username} pe telefon, apasă Start și trimite codul: ${code}`);
    let offset = 0;
    for (;;) {
      for (const update of await bot.updates(offset, 25)) {
        offset = update.update_id + 1;
        const { message } = update;
        if (message?.chat.type === 'private' && message.from && message.text?.trim() === code) {
          await bot.updates(offset, 0);
          await new Telegram(botToken, message.from.id).send('Te-am recunoscut. De acum răspund numai la tine.');
          return { botToken, ownerId: message.from.id };
        }
      }
    }
  }
}

async function setUpGoogle(): Promise<Secrets['google']> {
  const clientId = await ask('Google Client ID: ');
  const clientSecret = await ask('Google Client secret (nu se vede): ', true);
  return approveGoogle(clientId, clientSecret);
}

async function approveGoogle(clientId: string, clientSecret: string): Promise<Secrets['google']> {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(16).toString('hex');
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })}`;
  console.log(`\nDeschide adresa asta în browser și aprobă accesul de citire la Gmail și Calendar (bifează ambele):\n\n${url}\n`);
  console.log('La final browserul spune că pagina nu poate fi deschisă. E normal.');
  for (;;) {
    const pasted = await ask('Copiază toată adresa din bara browserului și lipește-o aici: ', true);
    try {
      const answer = new URL(pasted).searchParams;
      if (answer.get('state') !== state) throw new Error('adresa nu e de la această încercare');
      const tokens = await requestJson<{ refresh_token?: string; scope: string }>('Google', 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code', code: answer.get('code') ?? '', client_id: clientId, client_secret: clientSecret, redirect_uri: REDIRECT, code_verifier: verifier,
        }),
      });
      if (!tokens.refresh_token) throw new Error('Google nu a trimis acces permanent');
      const granted = tokens.scope.split(' ').sort().join(' ');
      if (granted !== [...SCOPES].sort().join(' ')) throw new Error('trebuie bifate ambele permisiuni de citire, Gmail și Calendar. Deschide din nou adresa de mai sus');
      return { clientId, clientSecret, refreshToken: tokens.refresh_token };
    } catch (error) {
      console.log(`Nu merge: ${(error as Error).message}. Mai încearcă.`);
    }
  }
}

async function setUpOpenAi(): Promise<string> {
  for (;;) {
    const key = await ask('Cheia OpenAI (nu se vede): ', true);
    try {
      await requestJson('OpenAI', `https://api.openai.com/v1/models/${config.model}`, { headers: { authorization: `Bearer ${key}` } });
      return key;
    } catch (error) {
      console.log(`Nu merge: ${(error as Error).message}. Mai încearcă.`);
    }
  }
}

function save(secrets: Secrets): void {
  mkdirSync(dirname(config.secretsFile), { recursive: true });
  writeFileSync(`${config.secretsFile}.tmp`, JSON.stringify(secrets), { mode: 0o600 });
  renameSync(`${config.secretsFile}.tmp`, config.secretsFile);
}

// Only the Google permission again; the other keys stay as they are.
if (process.argv[2] === 'google') {
  const secrets = loadSecrets();
  save({ ...secrets, google: await approveGoogle(secrets.google.clientId, secrets.google.clientSecret) });
  terminal.close();
  console.log('\nGata. Accesul Google e actualizat.');
  process.exit(0);
}

console.log('Configurare Jarvis. Cheile rămân doar pe acest server.\n\n1/3 Telegram');
const telegram = await setUpTelegram();
console.log('\n2/3 Gmail');
const google = await setUpGoogle();
console.log('\n3/3 OpenAI');
const openaiApiKey = await setUpOpenAi();
terminal.close();

save({ google, openaiApiKey, telegram });
console.log('\nGata. Jarvis poate fi pornit.');
