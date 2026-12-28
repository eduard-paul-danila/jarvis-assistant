import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownText } from '../src/chaser.ts';
import { addWorkdays, workdaysBetween } from '../src/clock.ts';
import { parseConversationMessage, type Message } from '../src/gmail.ts';
import { email, triage, world } from './helpers.ts';

const at = (time: string) => Date.parse(`${time}:00+02:00`);
const sent = (over: Partial<Message> = {}): Message => ({
  id: 'm1', at: at('2027-01-11T10:05'), mine: true, automatic: false, fromAddress: 'alex@me.example', to: [{ name: 'Elena Pop', address: 'elena@firma.example' }],
  subject: 'Re: Your application', body: 'Bună, Elena, am putea muta interviul pe 19 sau 22 ianuarie?', ...over,
});
const answer = (over: Partial<Message> = {}): Message => sent({ id: 'm2', at: at('2027-01-12T11:00'), mine: false, fromAddress: 'elena@firma.example', body: 'Da, marți.', ...over });
const reading = (over: object = {}) => JSON.stringify({ job: true, waiting: true, person: 'Elena Pop', company: 'Firma', topic: 'să confirme data interviului', first_date: '2027-01-19', ...over });

/** He wrote to Elena on Monday morning; the reminder is due on Thursday at 10. */
async function wrote(message: Partial<Message> = {}, read: object = {}) {
  const w = world('2027-01-11T10:10:00+02:00');
  w.model.answer = (request) => (request.schema?.name === 'sent_email' ? reading(read) : request.schema ? JSON.stringify(triage()) : 'Bună, Elena,\nAi reușit să vezi mesajul meu?\nAlex');
  w.threads.t1 = [sent(message)];
  await w.jarvis.tick();
  w.sent.length = 0;
  const go = async (time: string) => {
    w.now = at(time);
    await w.jarvis.tick();
    return w.sent.filter((text) => !/Raport/.test(text));
  };
  return Object.assign(w, { go });
}

test('reminds after three working days, once, with a message ready to copy', async () => {
  const w = await wrote();
  assert.deepEqual(await w.go('2027-01-14T09:55'), []);
  const [notice, draft, ...rest] = await w.go('2027-01-14T10:05');
  assert.match(notice, /^⏳ Elena Pop \(Firma\) nu ți-a răspuns de 3 zile lucrătoare\.\nAștepți: să confirme data interviului\nhttps:\/\/mail\.google\.com\/mail\/u\/0\/#all\/t1/);
  assert.match(draft, /^Bună, Elena,/);
  assert.equal(rest.length, 0);
  w.sent.length = 0;
  assert.deepEqual(await w.go('2027-01-18T12:00'), []);
});

test('an answer ends the wait', async () => {
  const w = await wrote();
  w.threads.t1.push(answer());
  assert.deepEqual(await w.go('2027-01-14T10:05'), []);
  await w.jarvis.handle('/astept');
  assert.match(w.sent.at(-1)!, /Nu aștepți niciun răspuns/);
});

test('an answer that came as a new email counts, a cancellation and an out-of-office reply do not', async () => {
  const w = await wrote();
  w.letters.push(answer({ subject: 'Interview invitation' }));
  assert.deepEqual(await w.go('2027-01-14T10:05'), []);

  const other = await wrote();
  other.letters.push(answer({ subject: 'Interview [cancelled]' }));
  other.threads.t1.push(answer({ automatic: true }));
  assert.equal((await other.go('2027-01-14T10:05')).length, 2);
});

test('an invitation from the recruiting system of the same company counts', async () => {
  const w = await wrote();
  w.inbox.push(email({ receivedAt: at('2027-01-12T12:00'), fromAddress: 'notifications@ats.example' }));
  await w.go('2027-01-12T12:05');
  w.sent.length = 0;
  assert.deepEqual(await w.go('2027-01-14T10:05'), []);
});

test('comes one working day before the first date he proposed', async () => {
  const w = await wrote({}, { first_date: '2027-01-14' });
  assert.equal((await w.go('2027-01-13T10:05')).length, 2);
});

test('writing again starts a new wait', async () => {
  const w = await wrote();
  await w.go('2027-01-14T10:05');
  w.threads.t1.push(sent({ id: 'm3', at: at('2027-01-14T10:30') }));
  w.sent.length = 0;
  assert.deepEqual(await w.go('2027-01-14T10:35'), []);
  assert.equal((await w.go('2027-01-18T10:05')).length, 2, 'the day before the date he proposed');
});

test('the buttons postpone and stop', async () => {
  const w = await wrote();
  await w.go('2027-01-14T10:05');
  await w.jarvis.press('wait:t1', 1);
  assert.match(w.edits[0], /mai așteptăm\. Revin luni, 18 ianuarie/);
  w.sent.length = 0;
  assert.equal((await w.go('2027-01-19T10:05')).length, 2);
  await w.jarvis.press('drop:t1', 1);
  await w.jarvis.press('wait:t1', 1);
  assert.match(w.edits[2], /nu mai așteaptă/);
});

test('private, automatic and unrelated conversations are left alone', async () => {
  const asked = async (message: Partial<Message>, read = {}) => {
    const w = await wrote(message, read);
    assert.deepEqual(await w.go('2027-01-14T10:05'), []);
    return w.model.requests.filter((r) => r.schema?.name === 'sent_email').length;
  };
  assert.equal(await asked({ body: 'Aș vrea o programare la clinica de cardiologie.' }), 0);
  assert.equal(await asked({ to: [{ name: 'Jobs', address: 'no-reply@firma.example' }] }), 0);
  assert.equal(await asked({ to: [{ name: 'Eu', address: 'alex@me.example' }] }), 0);
  assert.equal(await asked({}, { job: false }), 1);
  assert.equal(await asked({}, { waiting: false }), 1);
});

test('at most two a day, and none at the weekend', async () => {
  const w = await wrote();
  for (const id of ['t2', 't3']) w.threads[id] = [sent({ id })];
  await w.go('2027-01-11T10:20');
  w.sent.length = 0;
  assert.deepEqual(await w.go('2027-01-17T12:00'), []);
  assert.equal((await w.go('2027-01-18T12:00')).length, 4);
  w.sent.length = 0;
  assert.equal((await w.go('2027-01-19T10:05')).length, 2);
});

test('without OpenAI he is still reminded, and an unread conversation is tried again', async () => {
  const w = await wrote();
  const works = w.model.answer;
  w.model.answer = () => { throw new Error('OpenAI answered 500'); };
  assert.match((await w.go('2027-01-14T10:05'))[0], /Nu am putut pregăti/);
  w.threads.t2 = [sent({ id: 'x' })];
  await w.go('2027-01-14T10:10');
  w.model.answer = works;
  await w.go('2027-01-14T11:15');
  await w.jarvis.handle('/astept');
  assert.equal(w.sent.at(-1)!.match(/•/g)!.length, 2);
});

test('the export shows who has not answered', async () => {
  const w = await wrote();
  assert.deepEqual(JSON.parse(w.exported).waitingForAnswer, [{ person: 'Elena Pop', company: 'Firma', waitingFor: 'să confirme data interviului', wroteOn: '2027-01-11', reminderOn: '2027-01-14' }]);
});

test('the list names the day when he is really reminded', async () => {
  const w = await wrote();
  w.now = at('2027-01-16T12:00'); // a Saturday, with the reminder overdue
  await w.jarvis.handle('/astept');
  assert.match(w.sent.at(-1)!, /Îți amintesc luni, 18 ianuarie\./);
});

test('counts working days over the holidays', () => {
  assert.equal(addWorkdays('2026-12-31', 1), '2027-01-04');
  assert.equal(addWorkdays('2027-01-08', -1), '2027-01-05');
  assert.equal(workdaysBetween('2026-12-22', '2027-01-04'), 2);
});

test('reads recipients and leaves quoted emails out', () => {
  const message = parseConversationMessage({
    id: 'a', internalDate: '5', labelIds: ['SENT'],
    payload: { mimeType: 'text/plain', headers: [{ name: 'To', value: '"Pop, Elena" <Elena@Firma.example>, dan@firma.example' }], body: { data: Buffer.from('Salut').toString('base64url') } },
  });
  assert.deepEqual(message.to, [{ name: 'Pop, Elena', address: 'elena@firma.example' }, { name: 'dan@firma.example', address: 'dan@firma.example' }]);
  assert.equal(message.mine, true);
  assert.equal(ownText('Bună\n\nMersi\n\nOn Mon, Dec 21, 2026 at 8:49 AM Elena Pop <elena@firma.example>\nwrote:\n\n> vechi'), 'Bună\n\nMersi');
  assert.equal(ownText('Da\r\n\r\nÎn lun., 21 dec. 2026 la 08:49, Elena Pop <i@f.example> a scris:\r\n> vechi'), 'Da');
});
