import type { CalendarEvent } from '../src/calendar.ts';
import type { Mailbox, Message } from '../src/gmail.ts';
import { HttpError } from '../src/http.ts';
import { Jarvis } from '../src/jarvis.ts';
import type { Model, ModelRequest } from '../src/openai.ts';
import { Store } from '../src/store.ts';
import type { Email, Triage } from '../src/types.ts';

export const email = (over: Partial<Email> = {}): Email => ({
  id: 'e1', receivedAt: Date.parse('2027-01-05T09:00:00Z'), fromName: 'Ana Pop', fromAddress: 'ana@firma.example', subject: 'Interviu', body: 'Bună, putem vorbi joi la 11?',
  labels: ['INBOX'], verifiedSender: true, ...over,
});

export const triage = (over: Partial<Triage> = {}): Triage => ({
  category: 'interview', importance: 'important', summary: 'Ana propune un interviu joi la 11.', action: 'Confirmă ora', deadline: null, company: 'Firma', ...over,
});

export class FakeModel implements Model {
  requests: ModelRequest[] = [];
  reply: () => string = () => JSON.stringify(triage());
  /** What the owner's messages mean; anything not listed is a question. */
  intent: object = {};
  /** Replaces every answer, for tests that care which question was asked. */
  answer: ((request: ModelRequest) => string) | null = null;
  tokens = 100;
  async complete(request: ModelRequest) {
    this.requests.push(request);
    if (this.answer) return { text: this.answer(request), tokens: this.tokens };
    const intent = () => JSON.stringify({ action: 'question', tasks: [], task_ids: [], ask: null, ...this.intent });
    return { text: request.schema?.name === 'intent' ? intent() : this.reply(), tokens: this.tokens };
  }
}

const options = { timeZone: 'Europe/Bucharest', tokensPerDay: 10_000, morningHour: 8, eveningHour: 20, quietFromHour: 22 };

export function world(startAt: string, over: Partial<typeof options> = {}) {
  const w = {
    now: Date.parse(startAt), inbox: [] as Email[], threads: {} as Record<string, Message[]>, letters: [] as Message[], sent: [] as string[], buttons: [] as string[], edits: [] as string[], logs: [] as string[], exported: '', mailboxDown: false, events: null as CalendarEvent[] | null, calendarDown: false, speech: '' as string | Error, context: '', telegramDown: false,
    model: new FakeModel(), store: new Store(':memory:'), jarvis: null as unknown as Jarvis,
  };
  const mailbox: Mailbox = {
    async listIds(since) {
      if (w.mailboxDown) throw new Error('Gmail answered 401');
      return w.inbox.filter((e) => e.receivedAt >= since).map((e) => e.id).reverse();
    },
    async read(id) {
      return w.inbox.find((e) => e.id === id)!;
    },
    async sentThreads() {
      return Object.entries(w.threads).map(([id, messages]) => ({ id, version: messages.map((m) => m.id).join() }));
    },
    async thread(id) {
      return w.threads[id];
    },
    async from(address, since) {
      return w.letters.filter((m) => m.fromAddress === address && m.at > since);
    },
  };
  w.jarvis = new Jarvis({
    mailbox, model: w.model,
    hearing: {
      async transcribe(_audio, context) {
        w.context = context;
        if (w.speech instanceof Error) throw w.speech;
        return { text: w.speech, tokens: 50 };
      },
    },
    calendar: {
      async list() {
        if (w.calendarDown) throw new Error('Calendar could not be reached');
        if (!w.events) throw new HttpError('Calendar', 403);
        return w.events;
      },
    }, store: w.store, now: () => w.now, log: (l) => w.logs.push(l), writeExport: (json) => (w.exported = json),
    messenger: { 
      async send(text, buttons = []) {
        if (w.telegramDown) throw new Error('Telegram down');
        w.sent.push(text);
        w.buttons = buttons.flat().map((button) => button.data);
      },
      async voice() {
        return new Blob(['ogg']);
      },
      async edit(_id, text, buttons = []) {
        w.edits.push(text);
        w.buttons = buttons.flat().map((button) => button.data);
      },
    },
  }, { ...options, ...over });
  return w;
}
