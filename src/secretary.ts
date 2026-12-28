import { addDays, DAYS, localTime, sayDate } from './clock.ts';
import type { Diary } from './diary.ts';
import { readIntent, type Intent, type Wish } from './intent.ts';
import type { Model } from './openai.ts';
import type { Store } from './store.ts';
import type { Task, TaskBook, TaskDraft } from './tasks.ts';
import type { Buttons, Messenger } from './telegram.ts';
import type { Item } from './types.ts';

const MINUTE = 60_000;
/** How long "nu, la 15" still refers to the last task. */
const MEMORY = 15 * MINUTE;

/** Talks with the owner about his tasks. */
export class Secretary {
  private readonly book: TaskBook;
  private readonly diary: Diary;
  private readonly store: Store;
  private readonly messenger: Messenger;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private recent: { id: number; at: number } | null = null;
  private pending: { message: string; question: string; at: number } | null = null;

  constructor(book: TaskBook, diary: Diary, { store, messenger, now, log }: { store: Store; messenger: Messenger; now(): number; log(line: string): void }) {
    this.book = book;
    this.diary = diary;
    this.store = store;
    this.messenger = messenger;
    this.now = now;
    this.log = log;
  }

  /** The owner asked for these reminders himself, so they also come at night or during a pause. */
  async remind(): Promise<void> {
    for (const { task, at } of this.book.due()) {
      const late = this.now() - at > 10 * MINUTE ? `\n(Trebuia să-ți spun la ${this.clock(at)}, dar nu am putut.)` : '';
      const link = this.diary.eventOf(task)?.link;
      await this.messenger.send(`🔔 ${task.text}${task.time ? `\n${this.when(task)}` : ''}${link ? `\n${link}` : ''}${late}`, [
        [{ text: '✅ Gata', data: `done:${task.id}` }, { text: 'Peste o oră', data: `hour:${task.id}` }, { text: 'Mâine', data: `tomorrow:${task.id}` }],
      ]);
      // Marked after sending: after a crash it is better to hear twice than never.
      this.store.reminded(task.id, at);
      this.recent = { id: task.id, at: this.now() };
    }
  }

  /** False when the message is not about tasks and somebody else must answer it. */
  async handle(message: string, model: Model): Promise<boolean> {
    const tasks = this.store.openTasks();
    const fresh = <T extends { at: number }>(value: T | null) => (value && this.now() - value.at < MEMORY ? value : null);
    const earlier = fresh(this.pending);
    const previous = earlier?.message ?? null;
    let intent: Intent;
    try {
      intent = await readIntent(message, {
        now: this.now(), timeZone: this.book.timeZone, tasks, recentTask: fresh(this.recent)?.id ?? null, earlier,
      }, model);
    } catch (error) {
      this.log(`message not understood: ${(error as Error).message}`);
      await this.messenger.send('Nu pot înțelege mesaje acum, deci nu am notat și nu am schimbat nimic. Mai încearcă peste câteva minute. /taskuri și /nou merg și acum.');
      return true;
    }
    this.pending = null;
    const chosen = tasks.filter((task) => intent.taskIds.includes(task.id));

    if (intent.action === 'question') return false;
    if (intent.action === 'list') await this.list();
    else if (intent.action === 'add' && intent.wishes.length) await this.add(intent.wishes, message, previous);
    else if (intent.action === 'done' && chosen.length) await this.messenger.send(chosen.map((task) => this.finish(task)).join('\n'));
    else if (intent.action === 'delete' && chosen.length) await this.remove(chosen);
    else if (intent.action === 'move' && chosen.length === 1 && intent.wishes.length) await this.move(chosen[0], intent.wishes[0], message);
    else await this.ask(intent.ask ?? 'Nu am înțeles la ce task te referi. Îmi spui altfel? Calendarul pot doar să-l citesc.', message, previous);
    return true;
  }

  async list(messageId?: number): Promise<void> {
    const tasks = this.store.openTasks();
    const today = this.book.today;
    const overview = this.overview(tasks, this.diary.lastDay(7));
    const text = [overview ? `📋 Ce ai de făcut\n\n${overview}` : `📋 Nu ai niciun task deschis${this.diary.connected ? ' și nimic în calendar în următoarele 7 zile' : ''}.`, this.diary.warning].filter(Boolean).join('\n\n');
    const buttons = tasks
      .filter((task) => !task.repeat || task.date === today)
      .slice(0, 8)
      .map((task) => [{ text: `✅ ${task.text.split('\n')[0].slice(0, 40)}`, data: `tick:${task.id}` }]);
    await (messageId ? this.messenger.edit(messageId, text, buttons) : this.messenger.send(text, buttons));
  }

  /** Today's tasks and events for the reports; null when there are none. */
  agenda(evening: boolean): string | null {
    const last = evening ? addDays(this.book.today, 1) : this.book.today;
    const tasks = this.store.openTasks().filter((task) => task.date && task.date <= last);
    return [this.overview(tasks, last), this.diary.warning].filter(Boolean).join('\n\n') || null;
  }

  /** What the owner pressed under a message. */
  async press(data: string, messageId: number): Promise<void> {
    const [action, id] = [data.slice(0, data.indexOf(':')), data.slice(data.indexOf(':') + 1)];
    if (action === 'email') return this.addFromEmail(id);
    if (action === 'undo') {
      const task = this.book.restore(Number(id));
      return this.messenger.edit(messageId, task ? `Am pus la loc: ${this.describe(task)}` : 'Taskul acesta nu mai poate fi pus la loc.');
    }
    const task = this.store.task(Number(id), 'open');
    if (action === 'tick') {
      if (task) this.finish(task);
      return this.list(messageId);
    }
    if (!task) return this.messenger.edit(messageId, 'Taskul acesta este deja închis.');
    this.recent = { id: task.id, at: this.now() };
    switch (action) {
      case 'done':
        return this.messenger.edit(messageId, this.finish(task));
      case 'hour':
        return this.messenger.edit(messageId, `⏰ ${task.text}\nÎți amintesc din nou la ${this.clock(this.book.snooze(task, 60))}.`);
      case 'tomorrow': {
        const moved = this.book.move(task, { date: addDays(this.book.today, 1) })!;
        return this.messenger.edit(messageId, `⏰ ${this.describe(moved)}`);
      }
      case 'delete':
        this.book.remove(task);
        return this.messenger.edit(messageId, `🗑 Am șters: ${task.text}`, [[{ text: 'Pune la loc', data: `undo:${task.id}` }]]);
    }
  }

  private async add(wishes: Wish[], message: string, previous: string | null): Promise<void> {
    const links = message.match(/https?:\/\/\S+/g) ?? [];
    const added: Task[] = [];
    const refused: string[] = [];
    for (const wish of wishes) {
      const draft = this.draft(wish);
      // The model never sees a full link, so it is put back here.
      if (links.length && wishes.length === 1) draft.text = [draft.text, ...links].join('\n');
      const task = this.book.add(draft);
      if (task) added.push(task);
      else refused.push(wish.text);
    }
    if (added.length) {
      this.recent = { id: added.at(-1)!.id, at: this.now() };
      await this.messenger.send(
        added.map((task) => `📝 ${this.describe(task)}`).join('\n\n'),
        added.map((task) => [{ text: added.length === 1 ? 'Șterge' : `Șterge: ${task.text.slice(0, 30)}`, data: `delete:${task.id}` }]),
      );
    }
    if (refused.length) await this.ask(`Ora aceea a trecut deja, așa că nu am notat: ${refused.join(', ')}. Pe când îl pun?`, message, previous);
  }

  private async addFromEmail(gmailId: string): Promise<void> {
    const source = `email:${gmailId}`;
    const existing = this.store.openTasks().find((task) => task.source === source);
    const item = this.store.item(gmailId);
    if (existing || !item?.action) return this.messenger.send(existing ? `Îl ai deja: ${this.describe(existing)}` : 'Nu mai am emailul acesta.');
    const date = item.deadline && item.deadline >= this.book.today ? item.deadline : null;
    const task = this.book.add({ text: `${item.action} (${item.company ?? item.from})`, date, time: null, remindBefore: 0, repeat: null, source })!;
    this.recent = { id: task.id, at: this.now() };
    await this.messenger.send(`📝 ${this.describe(task)}${date ? '' : '\nSpune-mi când să-ți amintesc, de exemplu „mâine la 10”.'}`, [[{ text: 'Șterge', data: `delete:${task.id}` }]]);
  }

  private async move(task: Task, wish: Wish, message: string): Promise<void> {
    const draft = this.draft(wish);
    const link = task.text.includes('\n') ? task.text.slice(task.text.indexOf('\n')) : '';
    const moved = this.book.move(task, {
      text: draft.text + link,
      date: (wish.inMinutes ? draft.date : wish.date) ?? task.date,
      time: draft.time ?? task.time,
      remindBefore: wish.remindBefore ?? (wish.inMinutes ? 0 : task.remindBefore),
      repeat: draft.repeat,
    });
    if (!moved) return this.ask(`Ora aceea a trecut deja. Pe când mut „${task.text}”?`, message, null);
    this.recent = { id: task.id, at: this.now() };
    await this.messenger.send(`📝 Am schimbat${moved.text === task.text ? '' : ` „${task.text}”`}: ${this.describe(moved)}`);
  }

  private async remove(tasks: Task[]): Promise<void> {
    for (const task of tasks) this.book.remove(task);
    await this.messenger.send(
      tasks.map((task) => `🗑 Am șters: ${task.text}`).join('\n'),
      tasks.slice(0, 8).map((task) => [{ text: tasks.length === 1 ? 'Pune la loc' : `Pune la loc: ${task.text.slice(0, 30)}`, data: `undo:${task.id}` }]),
    );
  }

  private finish(task: Task): string {
    const next = this.book.finish(task);
    return `✅ Gata: ${task.text}${next ? `\nData viitoare: ${this.when(next)}` : ''}`;
  }

  private async ask(question: string, message: string, previous: string | null): Promise<void> {
    this.pending = { message: [previous, message].filter(Boolean).join('\n').slice(-1_000), question, at: this.now() };
    await this.messenger.send(question);
  }

  private draft(wish: Wish): TaskDraft {
    const { text, repeat, remindBefore } = wish;
    if (wish.inMinutes) {
      // Rounded up: a reminder must not come before the minutes have passed.
      const at = localTime(Math.ceil((this.now() + wish.inMinutes * MINUTE) / MINUTE) * MINUTE, this.book.timeZone);
      return { text, date: at.date, time: at.time, remindBefore: 0, repeat, source: null };
    }
    let date = wish.date;
    if (!date && wish.time) date = this.book.today;
    return { text, date, time: wish.time, remindBefore: remindBefore ?? 0, repeat, source: null };
  }

  /** Empty when there is nothing until `lastDay`. */
  private overview(tasks: Task[], lastDay: string): string {
    const today = this.book.today;
    const tomorrow = addDays(today, 1);
    const line = (task: Task) => {
      const near = task.date === today || task.date === tomorrow;
      const when = near ? task.time : task.date && this.when(task);
      return `• ${when ? `${when}: ` : ''}${task.text}${task.repeat ? ' 🔁' : ''}`;
    };
    // An event he also has as a task appears once, as the task.
    const known = new Set(tasks.map((task) => this.diary.eventOf(task)));
    /** Tasks and events of one day, by hour. */
    const day = (date: string) => [
      ...(date <= lastDay ? this.diary.on(date) : []).filter((event) => !known.has(event)).map((event) => ({
        at: event.allDay ? '' : localTime(event.start, this.book.timeZone).time, text: this.diary.line(event, date),
      })),
      ...tasks.filter((task) => task.date === date).map((task) => ({ at: task.time ?? '', text: line(task) })),
    ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map(({ text }) => text);
    const later = [
      ...(addDays(tomorrow, 1) <= lastDay ? this.diary.between(addDays(tomorrow, 1), lastDay) : []).filter((event) => !known.has(event)).map((event) => {
        const { date, time } = localTime(event.start, this.book.timeZone);
        return { at: `${date} ${event.allDay ? '' : time}`, text: `• ${sayDate(date, today)}${event.allDay ? ':' : ','}${this.diary.line(event, date).slice(1)}` };
      }),
      ...tasks.filter((task) => task.date && task.date > tomorrow).map((task) => ({ at: `${task.date} ${task.time ?? ''}`, text: line(task) })),
    ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map(({ text }) => text);
    const sections: [string, string[]][] = [
      ['RESTANTE', tasks.filter((task) => task.date && task.date < today).map(line)],
      ['AZI', day(today)],
      ['MÂINE', day(tomorrow)],
      ['MAI TÂRZIU', later],
      ['FĂRĂ DATĂ', tasks.filter((task) => !task.date).map(line)],
    ];
    return sections.filter(([, lines]) => lines.length).map(([title, lines]) => [title, ...lines].join('\n')).join('\n\n');
  }

  private describe(task: Task): string {
    const at = this.store.reminder(task.id);
    const lines = [task.text];
    if (task.date) lines.push(`📅 ${this.when(task)}`);
    if (task.repeat) lines.push(`🔁 ${sayRepeat(task)}`);
    if (at) {
      const { date, time } = localTime(at, this.book.timeZone);
      if (date !== task.date || time !== task.time) lines.push(`🔔 Îți amintesc ${date === task.date ? '' : `${sayDate(date, this.book.today)}, `}la ${time}`);
    } else if (task.date === this.book.today) lines.push('🔔 E târziu pentru o reamintire azi, dar îl vezi în raport.');
    return lines.join('\n');
  }

  private when(task: Task): string {
    return `${sayDate(task.date!, this.book.today)}${task.time ? `, ${task.time}` : ''}`;
  }

  private clock(ms: number): string {
    return localTime(ms, this.book.timeZone).time;
  }
}

function sayRepeat({ repeat }: Task): string {
  if (repeat!.kind === 'monthly') return `în fiecare lună, pe ${repeat!.day}`;
  return repeat!.days.length === 7 ? 'în fiecare zi' : `în fiecare ${repeat!.days.map((day) => DAYS[day - 1]).join(', ')}`;
}

/** Offered only when the sender is confirmed: a task must not be a way in for a scam. */
export const taskButton = (item: Item): Buttons => (item.action && item.verifiedSender && !item.confidential ? [[{ text: '➕ Adaugă la taskuri', data: `email:${item.id}` }]] : []);
