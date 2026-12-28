import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEvent, type CalendarEvent } from '../src/calendar.ts';
import { zonedTime } from '../src/clock.ts';
import { world } from './helpers.ts';

const TZ = 'Europe/Bucharest';
const when = (date: string, time: string) => zonedTime(date, time, TZ);
const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'ev', title: 'Interview Nordwind', start: when('2026-12-28', '12:30'), end: when('2026-12-28', '14:00'),
  allDay: false, location: null, link: 'https://meet.google.com/abc', answered: true, tentative: false, confidential: false, ...over,
});
const raw = (over: object = {}) => ({
  id: 'r', summary: 'Sync', start: { dateTime: '2026-12-28T12:30:00+02:00' }, end: { dateTime: '2026-12-28T13:00:00+02:00' },
  hangoutLink: 'https://meet.google.com/abc', organizer: {}, attendees: [{ self: true, responseStatus: 'accepted' }], ...over,
});

/** Sunday, 27 December 2026, 17:00, first report already sent. */
async function planned(...events: CalendarEvent[]) {
  const w = world('2026-12-27T15:00:00Z');
  w.events = events;
  await w.jarvis.tick();
  w.sent.length = 0;
  return w;
}
const at = async (w: Awaited<ReturnType<typeof planned>>, date: string, time: string) => { w.now = when(date, time); await w.jarvis.remind(); };

test('reminds once, an hour before, with the meeting link', async () => {
  const w = await planned(event());
  await at(w, '2026-12-28', '11:29');
  assert.equal(w.sent.length, 0);
  await at(w, '2026-12-28', '11:30');
  await at(w, '2026-12-28', '11:31');
  assert.deepEqual(w.sent, ['🗓 Interview Nordwind\nazi, luni, 28 decembrie, 12:30–14:00\nhttps://meet.google.com/abc']);
});

test('a moved event is announced again at its new hour', async () => {
  const w = await planned(event());
  await at(w, '2026-12-28', '11:30');
  w.events = [event({ start: when('2026-12-28', '16:00'), end: when('2026-12-28', '17:00') })];
  await w.jarvis.check();
  await at(w, '2026-12-28', '15:00');
  assert.equal(w.sent.length, 2);
});

test('an event that is also a task gives one reminder, with the link', async () => {
  const w = await planned(event());
  w.model.intent = { action: 'add', tasks: [{ text: 'Interviu Nordwind', date: '2026-12-28', time: '12:30', in_minutes: null, remind_before: 60, repeat: 'none', repeat_days: [] }] };
  await w.jarvis.handle('am interviu cu Nordwind mâine la 12:30');
  await w.jarvis.handle('/taskuri');
  assert.equal(w.sent.at(-1), '📋 Ce ai de făcut\n\nMÂINE\n• 12:30: Interviu Nordwind');
  w.sent.length = 0;
  await at(w, '2026-12-28', '11:30');
  await at(w, '2026-12-28', '11:31');
  assert.deepEqual(w.sent, ['🔔 Interviu Nordwind\nazi, luni, 28 decembrie, 12:30\nhttps://meet.google.com/abc']);
});

test('reports show the day by hour, all-day events first', async () => {
  const w = await planned(
    event({ id: 'a', title: 'Concediu', allDay: true, start: when('2026-12-27', '00:00'), end: when('2026-12-29', '00:00') }),
    event(),
    event({ id: 'late', title: 'Call', start: when('2026-12-30', '10:00'), end: when('2026-12-30', '11:00'), answered: false }),
  );
  w.now = when('2026-12-28', '08:01');
  await w.jarvis.tick();
  assert.match(w.sent.at(-1)!, /AZI\n• 🗓 Concediu\n• 12:30–14:00: 🗓 Interview Nordwind\n\nNiciun email/);
  await w.jarvis.handle('/taskuri');
  assert.match(w.sent.at(-1)!, /MAI TÂRZIU\n• miercuri, 30 decembrie, 10:00–11:00: 🗓 Call \(fără răspuns\)$/);
});

test('a medical appointment keeps its name to itself', async () => {
  const parsed = parseEvent(raw({ summary: 'Consultație cardiolog', location: 'Clinica Test', hangoutLink: undefined }), TZ)!;
  const w = await planned(parsed);
  await at(w, '2026-12-28', '11:30');
  await w.jarvis.handle('/taskuri');
  w.model.reply = () => 'ok';
  await w.jarvis.handle('ce am mâine?');
  assert.match(w.sent[0], /Programare personală/);
  assert.doesNotMatch(w.sent.join() + w.model.requests.map((r) => r.user).join() + w.exported, /cardiolog|Clinica/i);
});

test('an unanswered invitation is quiet at night and carries no link', async () => {
  const parsed = parseEvent(raw({ start: { dateTime: '2026-12-28T03:30:00+02:00' }, end: { dateTime: '2026-12-28T04:00:00+02:00' }, attendees: [{ self: true, responseStatus: 'needsAction' }] }), TZ)!;
  assert.deepEqual([parsed.answered, parsed.link], [false, null]);
  const w = await planned(parsed);
  await at(w, '2026-12-28', '02:45');
  assert.equal(w.sent.length, 0);
});

test('reads what Google sends', () => {
  assert.equal(parseEvent(raw({ attendees: [{ self: true, responseStatus: 'declined' }] }), TZ), null);
  assert.equal(parseEvent(raw({ status: 'cancelled' }), TZ), null);
  const own = parseEvent(raw({ attendees: undefined, hangoutLink: undefined, location: 'https://us02web.zoom.us/j/1?pwd=x' }), TZ)!;
  assert.deepEqual([own.answered, own.link, own.location], [true, 'https://us02web.zoom.us/j/1?pwd=x', null]);
  const teams = parseEvent(raw({ hangoutLink: undefined, location: 'Online meeting', attendees: [{ self: true, responseStatus: 'tentative' }], conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:+40' }, { entryPointType: 'video', uri: 'https://teams.microsoft.com/l/meetup-join/x' }] } }), TZ)!;
  assert.deepEqual([teams.link, teams.tentative], ['https://teams.microsoft.com/l/meetup-join/x', true]);
  const day = parseEvent(raw({ start: { date: '2026-12-31' }, end: { date: '2027-01-01' } }), TZ)!;
  assert.deepEqual([day.allDay, day.start], [true, when('2026-12-31', '00:00')]);
  assert.equal(parseEvent(raw({ location: 'https://evil.example/zoom.us/', hangoutLink: undefined }), TZ)!.link, null);
});

test('without permission everything else works; after a failure he is told', async () => {
  const w = world('2026-12-27T15:00:00Z');
  await w.jarvis.tick();
  assert.deepEqual(w.logs, []);
  await w.jarvis.handle('/stare');
  assert.match(w.sent.at(-1)!, /Calendar: neconectat/);
  w.events = [event()];
  await w.jarvis.check();
  w.calendarDown = true;
  w.now = when('2026-12-28', '08:01');
  await w.jarvis.tick();
  assert.match(w.sent.at(-1)!, /12:30–14:00: 🗓 Interview Nordwind\n\n⚠️ Acum nu pot citi calendarul/);
});
