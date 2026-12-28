import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMessage } from '../src/gmail.ts';
import { linkedInKind, parseLinkedInMessage } from '../src/linkedin.ts';
import { split } from '../src/telegram.ts';
import { email } from './helpers.ts';

const b64 = (text: string, encoding: BufferEncoding = 'utf8') => Buffer.from(text, encoding).toString('base64url');
const raw = (headers: [string, string][], parts: object[]) => ({
  id: 'x', internalDate: '1798305740000', labelIds: ['INBOX'], payload: { mimeType: 'multipart/mixed', headers: headers.map(([name, value]) => ({ name, value })), parts },
});

test('reads nested plain text, not the attachment', () => {
  const parsed = parseMessage(raw([['From', '"Pop, Ana" <Ana@Firma.example>'], ['Subject', 'Salut']], [
    { mimeType: 'text/plain', filename: 'notes.txt', body: { data: b64('atașament') } },
    { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b64('Bună ziua') } }, { mimeType: 'text/html', body: { data: b64('<b>nu</b>') } }] },
  ]));
  assert.equal(parsed.body, 'Bună ziua');
  assert.equal(parsed.fromName, 'Pop, Ana');
  assert.equal(parsed.fromAddress, 'ana@firma.example');
});

test('falls back to HTML and honours the charset', () => {
  const html = parseMessage(raw([], [{ mimeType: 'text/html', body: { data: b64('<style>p{}</style><p>Rata &amp; plata</p><p>azi &#8364;5</p>') } }]));
  assert.equal(html.body, 'Rata & plata\nazi €5');
  const latin = parseMessage(raw([], [{ mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset="iso-8859-2"' }], body: { data: Buffer.from([0x63, 0xe3]).toString('base64url') } }]));
  assert.equal(latin.body, 'că');
});

test("trusts only Gmail's own sender check", () => {
  const verified = (...values: string[]) => parseMessage(raw(values.map((v) => ['Authentication-Results', v]), [])).verifiedSender;
  assert.equal(verified('mx.google.com; dkim=pass; dmarc=pass (p=REJECT)'), true);
  assert.equal(verified('mx.google.com; dmarc=fail', 'mx.google.com; dmarc=pass'), false);
  assert.equal(verified('evil.example; dmarc=pass'), false);
  assert.equal(verified(), false);
});

const FOOTER = '\n----------------------------------------\n\nAcest e-mail este destinat pentru A.\nhttps://www.linkedin.com/comm/x?otpToken=SECRET';

test('recruiter messages keep their full text', () => {
  const message = parseLinkedInMessage(email({
    fromName: 'Ioana Test', fromAddress: 'inmail-hit-reply@linkedin.com',
    body: `Rol nou\nRol nou\n\n        Ioana Test\n\n        Reply\n        https://www.linkedin.com/messaging/thread/2-VGVzdA==/\n\nBună, Alex,\n\nCăutăm un developer NestJS.\n${FOOTER}`,
  }));
  assert.equal(message.text, 'Bună, Alex,\n\nCăutăm un developer NestJS.');
  assert.equal(message.link, 'https://www.linkedin.com/messaging/thread/2-VGVzdA==/');
});

test('messages from connections give the sender, never the sign-in token', () => {
  const message = parseLinkedInMessage(email({
    fromName: 'Maria Test prin LinkedIn', fromAddress: 'messaging-digest-noreply@linkedin.com',
    body: `Aveți 1 mesaj nou\n\n.....\n\nMaria Test (HR Manager | IT Recruiter)\n(https://www.linkedin.com/in/maria)\n\nVizualizați mesaj https://www.linkedin.com/comm/messaging/thread/2-T3RoZXI==?lipi=a&otpToken=SECRET\n${FOOTER}`,
  }));
  assert.deepEqual(message, { sender: 'Maria Test', headline: 'HR Manager | IT Recruiter', text: null, link: 'https://www.linkedin.com/messaging/thread/2-T3RoZXI==/' });
});

test('tells LinkedIn messages from LinkedIn noise and from look-alikes', () => {
  const kind = (fromAddress: string, subject = 's') => linkedInKind(email({ fromAddress, subject }));
  assert.equal(kind('hit-reply@linkedin.com'), 'message');
  assert.equal(kind('messages-noreply@linkedin.com', '44 persoane v-au vizitat profilul'), 'noise');
  assert.equal(kind('notifications-noreply@linkedin.com', 'Aveți 1 invitație nouă'), 'invitation');
  assert.equal(kind('jobs-noreply@linkedin.com'), null);
  assert.equal(kind('hit-reply@linkedin.com.evil.example'), null);
  assert.equal(kind('hit-reply@notlinkedin.com'), null);
});

test('splits long messages without losing text', () => {
  const lines = Array.from({ length: 300 }, (_, i) => `linia ${i}`).join('\n');
  const chunks = split(lines, 500);
  assert.ok(chunks.every((c) => c.length <= 500));
  assert.equal(chunks.join('\n'), lines);
  assert.deepEqual(split('x'.repeat(1001), 500).map((c) => c.length), [500, 500, 1]);
});
