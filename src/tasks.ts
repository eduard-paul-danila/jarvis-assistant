import { addDays, localTime, weekday, zonedTime } from './clock.ts';
import type { Store } from './store.ts';

export type Repeat = { kind: 'weekly'; days: number[] } | { kind: 'monthly'; day: number };

export interface TaskDraft {
  text: string;
  date: string | null;
  time: string | null;
  /** Minutes between the reminder and the time of the task. */
  remindBefore: number;
  repeat: Repeat | null;
  /** The email or the repeating task it comes from. */
  source: string | null;
}

export interface Task extends TaskDraft {
  id: number;
}

const MINUTE = 60_000;
/** When to remind about a task that has a day but no hour. */
const DEFAULT_TIMES = ['09:00', '13:00', '18:00', '21:00'];

export class TaskBook {
  private readonly store: Store;
  private readonly now: () => number;
  readonly timeZone: string;

  constructor(store: Store, now: () => number, timeZone: string) {
    this.store = store;
    this.now = now;
    this.timeZone = timeZone;
  }

  get today(): string {
    return localTime(this.now(), this.timeZone).date;
  }

  /** Null when the moment has already passed: the caller asks for another one. */
  add(draft: TaskDraft): Task | null {
    const ready = this.schedule(draft);
    return ready && this.store.addTask(ready, this.reminderFor(ready), this.now());
  }

  move(task: Task, change: Partial<TaskDraft>): Task | null {
    const ready = this.schedule({ ...task, ...change });
    if (!ready) return null;
    const moved = { ...ready, id: task.id };
    this.store.saveTask(moved, this.reminderFor(moved));
    return moved;
  }

  /** Finishing a repeating task only skips to its next date, which is returned. */
  finish(task: Task): Task | null {
    if (task.repeat) return this.advance(task);
    this.store.closeTask(task.id, 'done', this.now());
    return null;
  }

  remove(task: Task): void {
    this.store.closeTask(task.id, 'deleted', this.now());
  }

  restore(id: number): Task | null {
    const deleted = this.store.task(id, 'deleted');
    if (!deleted) return null;
    const task = { ...deleted, ...this.schedule(deleted) };
    this.store.saveTask(task, this.reminderFor(task));
    return task;
  }

  snooze(task: Task, minutes: number): number {
    const at = this.now() + minutes * MINUTE;
    this.store.saveTask(task, at);
    return at;
  }

  /** The next reminder, as it would be set now. */
  reminderFor(task: TaskDraft): number | null {
    if (!task.date) return null;
    if (task.time) {
      const due = zonedTime(task.date, task.time, this.timeZone);
      const early = due - task.remindBefore * MINUTE;
      if (early > this.now()) return early;
      return due > this.now() ? due : null;
    }
    return DEFAULT_TIMES.map((time) => zonedTime(task.date!, time, this.timeZone)).find((at) => at > this.now()) ?? null;
  }

  /** Tasks whose reminder must be sent now. */
  due(): { task: Task; at: number }[] {
    for (const { task, at } of this.store.dueTasks(this.now())) {
      if (!task.repeat) continue;
      // Each date of a repeating task becomes a task of its own, so it can be
      // finished or postponed without touching the rest of the series.
      this.store.transaction(() => {
        const source = `repeat:${task.id}`;
        for (const old of this.store.openTasks()) if (old.source === source) this.store.closeTask(old.id, 'done', this.now());
        this.store.addTask({ ...task, repeat: null, source }, at, this.now());
        this.advance(task);
      });
    }
    return this.store.dueTasks(this.now());
  }

  private advance(task: Task): Task {
    let next = task;
    do next = { ...next, date: nextDate(task.repeat!, addDays(next.date!, 1)) };
    while (this.reminderFor(next) === null);
    this.store.saveTask(next, this.reminderFor(next));
    return next;
  }

  private schedule(draft: TaskDraft): TaskDraft | null {
    if (draft.repeat) {
      let date = nextDate(draft.repeat, draft.date && draft.date > this.today ? draft.date : this.today);
      while (this.reminderFor({ ...draft, date }) === null) date = nextDate(draft.repeat, addDays(date, 1));
      return { ...draft, date };
    }
    if (!draft.date) return { ...draft, time: null };
    const past = draft.time ? zonedTime(draft.date, draft.time, this.timeZone) <= this.now() : draft.date < this.today;
    return past ? null : draft;
  }
}

/** The first date of the series that is not before `from`. */
export function nextDate(repeat: Repeat, from: string): string {
  for (let date = from; ; date = addDays(date, 1)) {
    if (repeat.kind === 'weekly' ? repeat.days.includes(weekday(date)) : Number(date.slice(8)) === Math.min(repeat.day, daysInMonth(date))) return date;
  }
}

const daysInMonth = (date: string): number => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
