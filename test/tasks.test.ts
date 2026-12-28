import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localTime, zonedTime } from '../src/clock.ts';
import { asksForNew, isCorrection, nearestDay, parseIntent } from '../src/intent.ts';
import { nextDate } from '../src/tasks.ts';
import { Telegram } from '../src/telegram.ts';
import { email, world } from './helpers.ts';

const TZ = 'Europe/Bucharest';
const MIN = 60_000;
const task = (over: object = {}) => ({ text: 'Interviu Nordwind', date: null, time: null, in_minutes: null, remind_before: null, repeat: 'none', repeat_days: [], ...over });
type World = ReturnType<typeof world>;

/** Sunday, 27 December 2026, 17:00 in Bucharest. */
const sunday = () => world('2026-12-27T15:00:00Z');
async function say(w: World, intent: object, message = 'mesaj') {
  w.model.intent = intent;
  await w.jarvis.handle(message);
  return w.sent.at(-1)!;
}
const at = (w: World, date: string, time: string) => { w.now = zonedTime(date, time, TZ); return w.jarvis.remind(); };

test('local time survives daylight saving changes', () => {
  for (const [date, time] of [['2026-12-28', '11:30'], ['2027-03-27', '23:30'], ['2027-03-28', '04:30'], ['2027-07-01', '00:05'], ['2027-10-31', '05:00']]) {
    const shown = localTime(zonedTime(date, time, TZ), TZ);
    assert.deepEqual([shown.date, shown.time], [date, time]);
  }
});

test('reminds once, at the hour he asked for', async () => {
  const w = sunday();
  assert.equal(await say(w, { action: 'add', tasks: [task({ date: '2026-12-28', time: '11:30', remind_before: 0 })] }), '📝 Interviu Nordwind\n📅 mâine, luni, 28 decembrie, 11:30');
  w.sent.length = 0;
  await at(w, '2026-12-28', '11:29');
  assert.equal(w.sent.length, 0);
  await at(w, '2026-12-28', '11:30');
  await at(w, '2026-12-28', '11:31');
  assert.deepEqual(w.sent, ['🔔 Interviu Nordwind\nazi, luni, 28 decembrie, 11:30']);
});

test('reminds an hour before an appointment, or at once when less is left', async () => {
  const w = sunday();
  assert.match(await say(w, { action: 'add', tasks: [task({ date: '2026-12-28', time: '12:30', remind_before: 60 })] }), /🔔 Îți amintesc la 11:30/);
  assert.match(await say(w, { action: 'add', tasks: [task({ date: '2026-12-27', time: '17:30', remind_before: 60 })] }), /azi, duminică, 27 decembrie, 17:30$/);
});

test('a day without an hour means 9:00, a task without a day waits in the list', async () => {
  const w = sunday();
  assert.match(await say(w, { action: 'add', tasks: [task({ date: '2026-12-29' })] }), /marți, 29 decembrie\n🔔 Îți amintesc la 09:00/);
  assert.equal(await say(w, { action: 'add', tasks: [task({ text: 'Cumpără lapte' })] }), '📝 Cumpără lapte');
  await w.jarvis.handle('/taskuri');
  assert.equal(w.sent.at(-1), '📋 Ce ai de făcut\n\nMAI TÂRZIU\n• marți, 29 decembrie: Interviu Nordwind\n\nFĂRĂ DATĂ\n• Cumpără lapte');
});

test('"in 20 minutes" never comes early', async () => {
  const w = sunday();
  w.now += 30_000;
  await say(w, { action: 'add', tasks: [task({ in_minutes: 20 })] });
  w.sent.length = 0;
  w.now += 20 * MIN - 1;
  await w.jarvis.remind();
  assert.equal(w.sent.length, 0);
  w.now += MIN;
  await w.jarvis.remind();
  assert.equal(w.sent.length, 1);
});

test('refuses an hour that has passed and remembers the message for the answer', async () => {
  const w = sunday();
  assert.match(await say(w, { action: 'add', tasks: [task({ date: '2026-12-27', time: '10:00' })] }, 'azi la 10 interviu'), /a trecut deja/);
  assert.equal(w.store.openTasks().length, 0);
  await say(w, { action: 'add', tasks: [task({ date: '2026-12-28', time: '10:00' })] }, 'mâine');
  assert.equal(JSON.parse(w.model.requests.at(-1)!.user).earlier.his_message, 'azi la 10 interviu');
  assert.equal(w.store.openTasks().length, 1);
});

test('the buttons finish, postpone and move a task', async () => {
  const w = sunday();
  await say(w, { action: 'add', tasks: [task({ date: '2026-12-28', time: '11:30', remind_before: 0 })] });
  await at(w, '2026-12-28', '11:30');
  assert.deepEqual(w.buttons, ['done:1', 'hour:1', 'tomorrow:1']);
  await w.jarvis.press('hour:1', 5);
  assert.match(w.edits.at(-1)!, /din nou la 12:30/);
  await at(w, '2026-12-28', '12:30');
  await w.jarvis.press('tomorrow:1', 6);
  assert.match(w.edits.at(-1)!, /mâine, marți, 29 decembrie, 11:30/);
  await at(w, '2026-12-29', '11:30');
  await w.jarvis.press('done:1', 7);
  assert.equal(w.edits.at(-1), '✅ Gata: Interviu Nordwind');
  await w.jarvis.press('done:1', 7);
  assert.match(w.edits.at(-1)!, /deja închis/);
  assert.equal(w.sent.filter((s) => s.startsWith('🔔')).length, 3);
});

test('deletes by message and puts back', async () => {
  const w = sunday();
  await say(w, { action: 'add', tasks: [task({ date: '2026-12-28', time: '11:30' })] });
  await say(w, { action: 'delete', task_ids: [1] });
  assert.deepEqual(w.buttons, ['undo:1']);
  await w.jarvis.press('undo:1', 5);
  w.sent.length = 0;
  await at(w, '2026-12-28', '11:30');
  assert.equal(w.sent.length, 1);
});

test('a correction changes only what he said', async () => {
  const w = sunday();
  await say(w, { action: 'add', tasks: [task({ date: '2026-12-28', time: '11:30', remind_before: 60 })] });
  const answer = await say(w, { action: 'move', task_ids: [1], tasks: [task({ time: '15:00' })] }, 'nu, la 15');
  assert.equal(JSON.parse(w.model.requests.at(-1)!.user).recent_task, 1);
  assert.match(answer, /mâine, luni, 28 decembrie, 15:00\n🔔 Îți amintesc la 14:00/);
});

test('a repeating task comes back every week and does not pile up', async () => {
  const w = sunday();
  assert.match(await say(w, { action: 'add', tasks: [task({ text: 'Plec după Vlad', time: '18:15', remind_before: 15, repeat: 'weekly', repeat_days: [3] })] }), /miercuri, 30 decembrie, 18:15\n🔁 în fiecare miercuri\n🔔 Îți amintesc la 18:00/);
  w.sent.length = 0;
  for (const day of ['2026-12-30', '2027-01-06', '2027-01-13']) {
    await at(w, day, '18:00');
    await at(w, day, '18:05');
  }
  assert.equal(w.sent.length, 3);
  assert.deepEqual(w.store.openTasks().map((t) => [t.date, t.repeat !== null]), [['2027-01-13', false], ['2027-01-20', true]]);
  await w.jarvis.press(w.buttons[0], 5);
  assert.deepEqual(w.store.openTasks().map((t) => t.date), ['2027-01-20']);
});

test('after a long stop a repeating task is announced once', async () => {
  const w = sunday();
  await say(w, { action: 'add', tasks: [task({ time: '09:00', repeat: 'weekly', repeat_days: [1, 2, 3, 4, 5, 6, 7] })] });
  w.sent.length = 0;
  await at(w, '2027-01-05', '10:00');
  await at(w, '2027-01-05', '10:01');
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /Trebuia să-ți spun la 09:00/);
  assert.equal(w.store.openTasks().at(-1)!.date, '2027-01-06');
});

test('monthly tasks use the last day of short months', () => {
  assert.equal(nextDate({ kind: 'monthly', day: 31 }, '2027-02-01'), '2027-02-28');
  assert.equal(nextDate({ kind: 'monthly', day: 31 }, '2027-03-01'), '2027-03-31');
  assert.equal(nextDate({ kind: 'monthly', day: 26 }, '2026-12-27'), '2027-01-26');
});

test('reminders come at night and during a pause, and survive a Telegram failure', async () => {
  const w = sunday();
  await w.jarvis.handle('/pauza');
  await say(w, { action: 'add', tasks: [task({ date: '2026-12-27', time: '23:30' })] });
  w.sent.length = 0;
  w.telegramDown = true;
  await assert.rejects(at(w, '2026-12-27', '23:30'));
  w.telegramDown = false;
  await w.jarvis.remind();
  await w.jarvis.remind();
  assert.equal(w.sent.length, 1);
});

test('an alert offers a task, added only when he presses', async () => {
  const w = sunday();
  await w.jarvis.tick();
  w.now += 5 * MIN;
  w.inbox.push(email({ id: 'abc', receivedAt: w.now }));
  await w.jarvis.tick();
  assert.deepEqual(w.buttons, ['email:abc']);
  assert.equal(w.store.openTasks().length, 0);
  await w.jarvis.press('email:abc', 5);
  await w.jarvis.press('email:abc', 5);
  assert.deepEqual(w.store.openTasks().map((t) => t.text), ['Confirmă ora (Firma)']);
  assert.match(w.sent.at(-1)!, /Îl ai deja/);
});

test('no task is offered for an unconfirmed sender', async () => {
  const w = sunday();
  await w.jarvis.tick();
  w.now += 5 * MIN;
  w.inbox.push(email({ receivedAt: w.now, verifiedSender: false }));
  await w.jarvis.tick();
  assert.deepEqual(w.buttons, []);
});

test('the morning report starts with the day, the evening one adds tomorrow', async () => {
  const w = sunday();
  await say(w, { action: 'add', tasks: [task({ date: '2026-12-28', time: '12:30' }), task({ text: 'Scrie-i Marei', date: '2026-12-29' })] });
  w.now = zonedTime('2026-12-28', '08:01', TZ);
  await w.jarvis.tick();
  assert.match(w.sent.at(-1)!, /^☀️[^\n]*\n\nAZI\n• 12:30: Interviu Nordwind\n\nNiciun email nou/);
  w.now = zonedTime('2026-12-28', '20:01', TZ);
  await w.jarvis.tick();
  assert.match(w.sent.at(-1)!, /AZI\n• 12:30: Interviu Nordwind\n\nMÂINE\n• Scrie-i Marei/);
});

test('says that nothing was saved when the model does not answer', async () => {
  const w = sunday();
  w.model.complete = async () => { throw new Error('OpenAI answered 500'); };
  await w.jarvis.handle('amintește-mi mâine de interviu');
  assert.match(w.sent.at(-1)!, /nu am notat/);
});

test('keeps his link in the task but does not send it to the model', async () => {
  const w = sunday();
  await say(w, { action: 'add', tasks: [task({ text: 'Aplică la job [link: firma.example]' })] }, 'aplică la https://firma.example/job?token=abc');
  assert.equal(w.store.openTasks()[0].text, 'Aplică la job\nhttps://firma.example/job?token=abc');
  assert.doesNotMatch(w.model.requests.at(-1)!.user, /token=abc/);
});

test('"amintește-mi" adds a reminder instead of moving the appointment', () => {
  assert.deepEqual(['Amintește-mi mâine la 11:30 de interviu', 'trebuie să-i scriu Mariei', 'amintește-mi cu 30 de minute înainte', 'mută interviul la 10'].map(asksForNew), [true, true, false, false]);
});

test('a new thing never changes the task spoken about before', async () => {
  assert.deepEqual(['În fiecare miercuri la 18:15 plec după Vlad', 'Joi la șapte și zece îl iau pe Vlad', 'pe Elena o sun joi', 'să nu uit de lapte mâine'].map(isCorrection), Array(4).fill(false));
  assert.deepEqual(['nu, la 15', 'la trei fără un sfert', 'mâine dimineață', 'lasă factura pe joi', 'mută-l pe joi', 'în fiecare miercuri', 'de fapt plec mai târziu'].map(isCorrection), Array(7).fill(true));

  const w = sunday();
  await say(w, { action: 'add', tasks: [task({ text: 'Sună pe Elena', date: '2026-12-29', time: '11:30' })] });
  w.model.answer = (request) => JSON.stringify(JSON.parse(request.user).open_tasks.length
    ? { action: 'move', task_ids: [1], ask: null, tasks: [task({ text: 'Sună pe Elena', repeat: 'weekly', repeat_days: [3], time: '18:15' })] }
    : { action: 'add', task_ids: [], ask: null, tasks: [task({ text: 'Pleacă după Vlad', repeat: 'weekly', repeat_days: [3], time: '18:15' })] });
  await w.jarvis.handle('În fiecare miercuri la 18:15 plec după Vlad');
  assert.deepEqual(w.store.openTasks().map(({ text, time }) => [text, time]).sort(), [['Pleacă după Vlad', '18:15'], ['Sună pe Elena', '11:30']]);
});

test('a plain weekday is the nearest one', () => {
  const nearest = (message: string, date: string, repeat: object | null = null) => nearestDay(message, { date, repeat } as never, '2026-12-27');
  assert.equal(nearest('mută interviul pe marți la 10', '2027-01-05'), '2026-12-29');
  assert.equal(nearest('interviu marti', '2026-12-29'), '2026-12-29');
  assert.equal(nearest('scrie-i Mariei până vineri', '2026-12-31'), '2027-01-01');
  assert.equal(nearest('azi pregătesc ședința de luni', '2026-12-27'), '2026-12-27');
  assert.equal(nearest('duminică seara', '2026-12-27'), '2026-12-27');
  assert.equal(nearest('marțea viitoare la 10', '2027-01-05'), '2027-01-05');
  assert.equal(nearest('luni 4 ian la 14:00', '2027-01-04'), '2027-01-04');
  assert.equal(nearest('în fiecare miercuri la 18:15', '2027-01-06', { kind: 'weekly', days: [3] }), null);
  assert.equal(nearest('luni 04.01', '2027-01-04'), '2027-01-04');
  assert.equal(nearest('duminică la 10', '2027-01-03'), '2027-01-03');
});

test('ignores ids, dates and hours that do not exist', () => {
  const parsed = parseIntent(JSON.stringify({ action: 'done', task_ids: [9, 1, 1], ask: null, tasks: [task({ date: '2027-02-30', time: '25:00', in_minutes: -5, repeat: 'weekly', repeat_days: [0, 9] })] }), [{ id: 1 } as never]);
  assert.deepEqual(parsed.taskIds, [1]);
  assert.deepEqual(parsed.wishes[0], { text: 'Interviu Nordwind', date: null, time: null, inMinutes: null, remindBefore: null, repeat: null });
});

test('only the owner can press buttons', () => {
  const telegram = new Telegram('t', 42);
  const press = (chat: number, user: number) => telegram.isFromOwner({ update_id: 1, callback_query: { id: 'x', data: 'done:1', from: { id: user }, message: { message_id: 1, chat: { id: chat, type: 'private' } } } });
  assert.deepEqual([press(42, 42), press(42, 7), press(7, 42)], [true, false, false]);
});

test('a message is sent again after a lost connection', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 1) throw new TypeError('fetch failed');
    return new Response('{"ok":true,"result":{}}');
  });
  const sending = new Telegram('t', 42).send('salut');
  while (calls < 1) await Promise.resolve();
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5_000);
  await sending;
  assert.equal(calls, 2);
});
