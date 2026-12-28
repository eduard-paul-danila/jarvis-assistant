/**
 * The real assistant with an invented inbox. No keys and no network: what the model
 * would answer is written below, everything else is the code that runs in production.
 */
import { email, triage, world } from '../test/helpers.ts';

const at = (time: string) => Date.parse(`${time}:00+02:00`);
const w = world('2027-03-08T09:00:00+02:00'); // a Monday
const step = (title: string) => console.log(`\n\x1b[1m── ${title}\x1b[0m`);
let shown = 0;
const show = () => {
  for (; shown < w.sent.length; shown++) console.log(`\n${w.sent[shown].replace(/^/gm, '  │ ')}`);
};
const says = (text: string) => console.log(`\n  you: ${text}`);

await w.jarvis.tick();
shown = w.sent.length;

step('Monday, 10:00. A recruiter writes; so does a clinic');
w.now = at('2027-03-08T10:00');
w.model.reply = () => JSON.stringify(triage({ summary: 'Ana Pop îți propune un interviu tehnic joi, 11 martie, la 11:00.', action: 'Confirmă ora', company: 'Nordwind' }));
w.inbox.push(
  email({ id: 'job', receivedAt: w.now, subject: 'Technical interview' }),
  email({ id: 'clinic', receivedAt: w.now, fromName: 'Clinica Test', subject: 'Rezultate analize medicale', body: 'Rezultatele sunt gata.' }),
);
await w.jarvis.tick();
show();
console.log(`\n  (emails sent to the model: ${w.model.requests.length} of 2; the medical one never left the server)`);

step('A voice message becomes a task');
w.speech = 'Amintește-mi mâine la zece să o sun pe Ana.';
w.model.intent = { action: 'add', tasks: [{ text: 'Sună pe Ana', date: '2027-03-09', time: '10:00', in_minutes: null, remind_before: null, repeat: 'none', repeat_days: [] }] };
await w.jarvis.hear({ file_id: 'demo', duration: 4 });
show();

step('Tuesday, 10:00. The reminder');
w.now = at('2027-03-09T10:00');
await w.jarvis.remind();
show();

step('He answered another recruiter on Monday. By Thursday nobody replied');
w.model.answer = (request) => (request.schema?.name === 'sent_email'
  ? JSON.stringify({ job: true, waiting: true, person: 'Elena Test', company: 'Bluefin', topic: 'să confirme data interviului', first_date: null })
  : 'Bună, Elena,\nVoiam să revin cu întrebarea despre data interviului. Ce zi ți s-ar potrivi?\nMulțumesc,\nAlex');
w.threads.t1 = [{
  id: 'm1', at: at('2027-03-08T11:00'), mine: true, automatic: false, fromAddress: 'alex@me.example', to: [{ name: 'Elena Test', address: 'elena@bluefin.example' }],
  subject: 'Interview', body: 'Bună, Elena, ce zi ar fi bună pentru interviu?',
}];
await w.jarvis.tick();
w.now = at('2027-03-11T10:05');
await w.jarvis.tick();
shown = w.sent.findIndex((text, i) => i >= shown && text.startsWith('⏳'));
show();

step('Asking directly');
says('/astept');
await w.jarvis.handle('/astept');
show();
console.log();
