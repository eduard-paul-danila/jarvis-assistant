import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Telegram } from '../src/telegram.ts';
import { email, triage, world } from './helpers.ts';

const MIN = 60_000;
/** A world that has done its first run and sent its morning report. */
async function awake(startAt = '2027-01-05T09:00:00Z', over = {}) {
  const w = world(startAt, over);
  await w.jarvis.tick();
  w.sent.length = 0;
  w.now += 5 * MIN;
  return w;
}

test('the first run takes stock in one report, without separate alerts', async () => {
  const w = world('2027-01-05T09:00:00Z');
  w.inbox.push(email({ id: 'a', receivedAt: w.now - MIN }), email({ id: 'b', receivedAt: w.now - 2 * MIN }));
  await w.jarvis.tick();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /Bună dimineața[\s\S]*Ana Pop, Firma[\s\S]*Ana Pop, Firma/);
});

test('alerts once about an important email', async () => {
  const w = await awake();
  w.inbox.push(email({ receivedAt: w.now }));
  await w.jarvis.tick();
  await w.jarvis.tick();
  assert.deepEqual(w.sent, ['📅 Ana Pop, Firma\nAna propune un interviu joi la 11.\n→ Confirmă ora']);
  assert.equal(w.model.requests.length, 1);
});

test('normal emails wait for the report', async () => {
  const w = await awake();
  w.model.reply = () => JSON.stringify(triage({ importance: 'normal' }));
  w.inbox.push(email({ receivedAt: w.now }));
  await w.jarvis.tick();
  assert.equal(w.sent.length, 0);
});

test('is silent at night and speaks in the morning', async () => {
  const w = await awake('2027-01-05T19:00:00Z'); // 21:00 in Bucharest
  w.now = Date.parse('2027-01-05T21:30:00Z');
  w.inbox.push(email({ receivedAt: w.now }));
  await w.jarvis.tick();
  assert.equal(w.sent.length, 0);
  w.now = Date.parse('2027-01-06T06:01:00Z'); // 08:01
  await w.jarvis.tick();
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /Bună dimineața! Raport 06\.01\.2027/);
});

test('sends each report once, morning and evening', async () => {
  const w = world('2027-01-05T06:00:00Z');
  for (; w.now < Date.parse('2027-01-06T05:55:00Z'); w.now += 5 * MIN) await w.jarvis.tick();
  assert.deepEqual(w.sent.map((s) => s.split(' ')[0]), ['☀️', '🌙']);
});

test('an alert that Telegram did not accept is sent later', async () => {
  const w = await awake();
  w.inbox.push(email({ receivedAt: w.now }));
  w.telegramDown = true;
  await assert.rejects(w.jarvis.tick());
  w.telegramDown = false;
  await w.jarvis.tick();
  assert.equal(w.sent.length, 1);
});

test('retries the model, then shows the email unsorted instead of losing it', async () => {
  const w = await awake();
  w.model.reply = () => { throw new Error('OpenAI answered 500'); };
  w.inbox.push(email({ receivedAt: w.now }), email({ id: 'li', receivedAt: w.now, fromName: 'Ioana Test', fromAddress: 'hit-reply@linkedin.com', subject: 'Rol', body: 'Reply\nhttps://www.linkedin.com/messaging/thread/2-A==/\n\nSalut!' }));
  for (let i = 0; i < 4; i++) await w.jarvis.tick();
  assert.equal(w.model.requests.length, 6);
  assert.equal(w.sent.length, 1, 'a person on LinkedIn still gets an alert');
  await w.jarvis.handle('/nou');
  assert.match(w.sent[1], /Nu am reușit să-l analizez\. Subiect: Interviu/);
});

test('an outage longer than a day loses nothing', async () => {
  const w = await awake();
  w.mailboxDown = true;
  w.inbox.push(email({ receivedAt: w.now + MIN }));
  w.now += 3 * 24 * 60 * MIN;
  await w.jarvis.tick();
  w.mailboxDown = false;
  await w.jarvis.tick();
  assert.ok(w.sent.some((s) => s.includes('Confirmă ora')));
});

test('says once that Gmail does not answer, and once that it works again', async () => {
  const w = await awake();
  w.mailboxDown = true;
  for (let i = 0; i < 30; i++, w.now += 5 * MIN) await w.jarvis.tick();
  w.mailboxDown = false;
  await w.jarvis.tick();
  assert.deepEqual(w.sent.map((s) => s.slice(0, 2)), ['⚠️', '✅ ']);
});

test('stops paying at the daily limit and starts again the next day', async () => {
  const w = await awake('2027-01-05T09:00:00Z', { tokensPerDay: 150 });
  for (let i = 0; i < 5; i++) w.inbox.push(email({ id: `m${i}`, receivedAt: w.now + i }));
  await w.jarvis.tick();
  assert.equal(w.model.requests.length, 2);
  w.now += 24 * 60 * MIN;
  await w.jarvis.tick();
  assert.equal(w.model.requests.length, 4);
});

test('a pause stops alerts until the next morning', async () => {
  const w = await awake();
  await w.jarvis.handle('/pauza');
  w.inbox.push(email({ receivedAt: w.now }));
  await w.jarvis.tick();
  assert.equal(w.sent.length, 1);
  w.now = Date.parse('2027-01-06T06:16:00Z');
  await w.jarvis.tick();
  assert.ok(w.sent.some((s) => s.includes('Confirmă ora')));
});

test('the report counts confidential emails; the export shows only the count', async () => {
  const w = await awake();
  w.inbox.push(email({ id: 'c', receivedAt: w.now, subject: 'Rezultate analize medicale', fromName: 'Clinica Test' }), email({ id: 'j', receivedAt: w.now }));
  await w.jarvis.handle('/nou');
  assert.match(w.sent.at(-1)!, /🔒 Un email confidențial/);
  assert.doesNotMatch(w.sent.at(-1)! + w.exported, /Clinica|analize medicale/);
  const report = JSON.parse(w.exported);
  assert.deepEqual([report.confidentialCount, report.items.length, report.items[0].gmailId], [1, 1, 'j']);
});

test('warns when the sender could not be confirmed', async () => {
  const w = await awake();
  w.inbox.push(email({ receivedAt: w.now, verifiedSender: false }));
  await w.jarvis.tick();
  assert.match(w.sent[0], /Expeditor neconfirmat/);
});

test('answers questions from summaries only, without links or confidential items', async () => {
  const w = await awake();
  w.inbox.push(email({ id: 'c', receivedAt: w.now, subject: 'Rezultate analize medicale' }), email({ id: 'j', receivedAt: w.now }));
  await w.jarvis.check();
  w.model.reply = () => 'Da, Ana. https://evil.example/?q=1';
  await w.jarvis.handle('Mi-a scris cineva?');
  assert.equal(w.sent.at(-1), 'Da, Ana. [link]');
  const request = JSON.parse(w.model.requests.at(-1)!.user);
  assert.equal(request.emails.length, 1);
});

test('two checks at the same time read each email once', async () => {
  const w = await awake();
  w.inbox.push(email({ receivedAt: w.now }));
  await Promise.all([w.jarvis.check(), w.jarvis.check()]);
  assert.equal(w.model.requests.length, 1);
});

test('only the owner, in a private chat, is heard', () => {
  const telegram = new Telegram('t', 42);
  const from = (chat: number, user: number, type = 'private') => telegram.isFromOwner({ update_id: 1, message: { text: '/nou', chat: { id: chat, type }, from: { id: user } } });
  assert.deepEqual([from(42, 42), from(7, 7), from(-1, 42, 'group'), from(42, 7)], [true, false, false, false]);
});

test('the report says so when Gmail could not be read', async () => {
  const w = await awake();
  w.mailboxDown = true;
  w.now = Date.parse('2027-01-06T06:01:00Z');
  await w.jarvis.tick();
  assert.match(w.sent.at(-1)!, /Raportul poate fi incomplet/);
});
