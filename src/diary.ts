import { addDays, localTime, sayDate } from './clock.ts';
import { covers, startOfDay, type CalendarEvent, type CalendarSource } from './calendar.ts';
import { HttpError } from './http.ts';
import { fold, redact } from './privacy.ts';
import type { Store } from './store.ts';
import type { Task } from './tasks.ts';
import type { Messenger } from './telegram.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DAYS_AHEAD = 30;

/** Knows the calendar. It can only read it. */
export class Diary {
  private readonly source: CalendarSource;
  private readonly store: Store;
  private readonly messenger: Messenger;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly timeZone: string;
  private events: CalendarEvent[] = [];

  constructor(d: { calendar: CalendarSource; store: Store; messenger: Messenger; now(): number; log(line: string): void }, timeZone: string) {
    this.source = d.calendar;
    this.store = d.store;
    this.messenger = d.messenger;
    this.now = d.now;
    this.log = d.log;
    this.timeZone = timeZone;
  }

  async refresh(): Promise<void> {
    try {
      const today = localTime(this.now(), this.timeZone).date;
      this.events = await this.source.list(startOfDay(today, this.timeZone), this.now() + DAYS_AHEAD * DAY);
      this.store.set('calendarSuccess', String(this.now()));
    } catch (error) {
      // Until he allows the calendar, Google answers 403 and everything else goes on.
      if (this.connected || !(error instanceof HttpError && error.status === 403)) this.log(`calendar failed: ${(error as Error).message}`);
    }
  }

  get connected(): boolean {
    return this.store.get('calendarSuccess') !== null;
  }

  /** An empty day must not look free when the calendar could not be read. */
  get warning(): string | null {
    const stale = this.connected && this.now() - Number(this.store.get('calendarSuccess')) >= HOUR;
    return stale ? '⚠️ Acum nu pot citi calendarul. Uită-te și acolo.' : null;
  }

  on(date: string): CalendarEvent[] {
    return this.events.filter((event) => covers(event, date, this.timeZone) && (event.allDay || event.end > this.now()));
  }

  /** Events that start in the given days, both included. */
  between(from: string, to: string): CalendarEvent[] {
    return this.events.filter((event) => {
      const { date } = localTime(event.start, this.timeZone);
      return from <= date && date <= to;
    });
  }

  /** The event a task speaks about: same moment and a word in common. */
  eventOf(task: Task): CalendarEvent | null {
    if (!task.date || !task.time) return null;
    const words = (text: string) => fold(text).match(/[\p{L}\d]{4,}/gu) ?? [];
    const own = new Set(words(task.text));
    return this.events.find((event) => {
      const { date, time } = localTime(event.start, this.timeZone);
      return !event.allDay && !event.confidential && date === task.date && time === task.time && words(event.title).some((word) => own.has(word));
    }) ?? null;
  }

  /** One hour before. Invitations he has not answered do not wake him up. */
  async remind(quiet: boolean): Promise<void> {
    const tasks = this.store.openTasks();
    for (const event of this.events) {
      const key = `reminded:${event.id}:${event.start}`;
      if (event.allDay || event.start <= this.now() || event.start - HOUR > this.now() || this.store.get(key) || (quiet && !event.answered)) continue;
      // His own task already speaks about it.
      if (!tasks.some((task) => this.eventOf(task) === event)) {
        const today = localTime(this.now(), this.timeZone).date;
        await this.messenger.send([
          `🗓 ${this.title(event)}`,
          `${sayDate(localTime(event.start, this.timeZone).date, today)}, ${this.hours(event)}`,
          event.confidential ? 'Detaliile sunt în calendar.' : event.location && `📍 ${event.location}`,
          !event.confidential && event.link,
          !event.answered && '⚠️ Nu ai răspuns încă la invitație.',
          event.tentative && '⚠️ Ai răspuns „poate” la invitație.',
        ].filter(Boolean).join('\n'));
      }
      this.store.set(key, String(event.start));
    }
  }

  line(event: CalendarEvent, date: string): string {
    const started = localTime(event.start, this.timeZone).date < date;
    return `• ${event.allDay || started ? '' : `${this.hours(event)}: `}🗓 ${this.title(event)}${event.answered ? '' : ' (fără răspuns)'}${event.tentative ? ' (poate)' : ''}`;
  }

  /** What OpenAI may know when he asks something. */
  forModel(): object[] {
    return this.events.slice(0, 60).map((event) => ({
      day: localTime(event.start, this.timeZone).date,
      time: event.allDay ? 'all day' : this.hours(event),
      title: redact(this.title(event)),
      location: event.confidential || !event.location ? null : redact(event.location),
      answered: event.tentative ? 'maybe' : event.answered,
    }));
  }

  lastDay(days: number): string {
    return addDays(localTime(this.now(), this.timeZone).date, days);
  }

  private title(event: CalendarEvent): string {
    return event.confidential ? 'Programare personală' : event.title;
  }

  private hours(event: CalendarEvent): string {
    return `${localTime(event.start, this.timeZone).time}–${localTime(event.end, this.timeZone).time}`;
  }
}
