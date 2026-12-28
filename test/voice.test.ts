import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpenAi } from '../src/openai.ts';
import { Telegram } from '../src/telegram.ts';
import { world } from './helpers.ts';

const voice = { file_id: 'f1', duration: 4 };
const wish = { text: 'Sună la dentist', date: '2027-01-06', time: '10:00', in_minutes: null, remind_before: null, repeat: 'none', repeat_days: [] };

test('a voice message is shown and becomes a task', async () => {
  const w = world('2027-01-05T09:00:00Z');
  w.speech = 'Amintește-mi mâine la 10 să sun la dentist.';
  w.model.intent = { action: 'add', tasks: [wish] };
  await w.jarvis.hear(voice);
  assert.equal(w.sent[0], '🎙 „Amintește-mi mâine la 10 să sun la dentist.”');
  assert.match(w.sent[1], /^📝 Sună la dentist\n📅 mâine, miercuri, 6 ianuarie, 10:00/);
  assert.equal(w.store.openTasks().length, 1);
});

test('silence, noise and long recordings change nothing', async () => {
  const w = world('2027-01-05T09:00:00Z');
  for (const speech of ['', '...', 'context']) {
    w.speech = speech === 'context' ? w.context.replace('asistentul', 'asistent') : speech;
    await w.jarvis.hear(voice);
    assert.match(w.sent.at(-1)!, /Nu am auzit nimic/);
  }
  await w.jarvis.hear({ ...voice, duration: 121 });
  assert.match(w.sent.at(-1)!, /prea lung/);
  assert.equal(w.model.requests.length, 0);
});

test('says so when he cannot be heard, also when the daily limit is reached', async () => {
  const w = world('2027-01-05T09:00:00Z', { tokensPerDay: 40 });
  w.speech = new Error('OpenAI answered 500');
  await w.jarvis.hear(voice);
  assert.match(w.sent.at(-1)!, /Îmi scrii, te rog/);
  w.speech = '';
  await w.jarvis.hear(voice);
  await w.jarvis.hear(voice);
  assert.match(w.sent.at(-1)!, /Îmi scrii, te rog/);
  assert.match(w.logs.at(-1)!, /daily token limit/);
});

test('asking who has not answered shows the list, without OpenAI', async () => {
  const w = world('2027-01-05T09:00:00Z');
  for (const speech of ['Cine nu mi-a răspuns încă?', 'Cine? Nu mi-a răspuns încă.', 'Tine nu mi-a răspuns încă.', 'cine n-a răspuns']) {
    w.speech = speech;
    await w.jarvis.hear(voice);
    assert.match(w.sent.at(-1)!, /Nu aștepți niciun răspuns/, speech);
  }
  assert.equal(w.model.requests.length, 0);
});

test('a spoken slash is not a command', async () => {
  const w = world('2027-01-05T09:00:00Z');
  w.speech = '/pauza';
  await w.jarvis.hear(voice);
  assert.equal(w.store.get('pausedUntil'), null);
});

test('the bot token never reaches an error', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url.includes('/file/') ? new Response('', { status: 404 }) : new Response('{"ok":true,"result":{"file_path":"voice/1.oga"}}'));
  await assert.rejects(new Telegram('SECRET', 42).voice('f1'), (error: Error) => error.message === 'Telegram answered 404');
});

test('sends the recording to OpenAI in Romanian', async (t) => {
  let form = new FormData();
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    form = init.body as FormData;
    return new Response('{"text":" Salut ","usage":{"total_tokens":7}}');
  });
  assert.deepEqual(await new OpenAi('k', 'm', 'ears').transcribe(new Blob(['x']), 'Vorbește cu Elena.'), { text: 'Salut', tokens: 7 });
  assert.deepEqual([form.get('model'), form.get('language'), form.get('prompt'), (form.get('file') as File).name], ['ears', 'ro', 'Vorbește cu Elena.', 'voice.ogg']);
});
