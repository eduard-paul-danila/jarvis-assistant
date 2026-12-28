import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Task, TaskDraft } from './tasks.ts';
import type { Item } from './types.ts';

/** An email he sent and the answer he is waiting for. The text of the email is not kept. */
export interface Chase {
  id: string;
  version: string;
  messageId: string;
  sentAt: number;
  status: 'waiting' | 'settled';
  remindAt: number | null;
  person: string;
  address: string;
  company: string | null;
  topic: string;
}

type TaskRow = { id: number; task: string; remind_at: number | null };

/** One small SQLite file. Email bodies are never written to it. */
export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        received_at INTEGER NOT NULL,
        item TEXT NOT NULL,
        alert TEXT NOT NULL CHECK (alert IN ('none', 'waiting', 'sent')),
        reported INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS items_received ON items (received_at);
      CREATE TABLE IF NOT EXISTS failures (id TEXT PRIMARY KEY, attempts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'done', 'deleted')),
        remind_at INTEGER,
        changed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chases (
        id TEXT PRIMARY KEY,
        chase TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('waiting', 'settled')),
        sent_at INTEGER NOT NULL,
        remind_at INTEGER
      );
    `);
  }

  has(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM items WHERE id = ?').get(id) !== undefined;
  }

  save(item: Item, alert: boolean): void {
    this.db
      .prepare('INSERT INTO items (id, received_at, item, alert) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .run(item.id, item.receivedAt, JSON.stringify(item), alert ? 'waiting' : 'none');
    this.db.prepare('DELETE FROM failures WHERE id = ?').run(item.id);
  }

  recordFailure(id: string): number {
    const row = this.db
      .prepare('INSERT INTO failures VALUES (?, 1) ON CONFLICT (id) DO UPDATE SET attempts = attempts + 1 RETURNING attempts')
      .get(id) as { attempts: number };
    return row.attempts;
  }

  waitingAlerts(): Item[] {
    return this.items("SELECT item FROM items WHERE alert = 'waiting' ORDER BY received_at");
  }

  alertSent(id: string): void {
    this.db.prepare("UPDATE items SET alert = 'sent' WHERE id = ?").run(id);
  }

  unreported(): Item[] {
    return this.items('SELECT item FROM items WHERE reported = 0 ORDER BY received_at');
  }

  markReported(items: Item[]): void {
    const update = this.db.prepare('UPDATE items SET reported = 1 WHERE id = ?');
    for (const item of items) update.run(item.id);
  }

  since(ms: number): Item[] {
    return this.items('SELECT item FROM items WHERE received_at >= ? ORDER BY received_at', ms);
  }

  item(id: string): Item | null {
    const row = this.db.prepare('SELECT item FROM items WHERE id = ?').get(id) as { item: string } | undefined;
    return row ? JSON.parse(row.item) : null;
  }

  addTask({ text, date, time, remindBefore, repeat, source }: TaskDraft, remindAt: number | null, now: number): Task {
    const task = { text, date, time, remindBefore, repeat, source };
    const { lastInsertRowid } = this.db.prepare("INSERT INTO tasks (task, status, remind_at, changed_at) VALUES (?, 'open', ?, ?)").run(JSON.stringify(task), remindAt, now);
    return { ...task, id: Number(lastInsertRowid) };
  }

  /** Also opens the task again if it was closed. */
  saveTask({ id, ...task }: Task, remindAt: number | null): void {
    this.db.prepare("UPDATE tasks SET task = ?, status = 'open', remind_at = ? WHERE id = ?").run(JSON.stringify(task), remindAt, id);
  }

  /** Only if nothing changed while the reminder was on its way. */
  reminded(id: number, at: number): void {
    this.db.prepare('UPDATE tasks SET remind_at = NULL WHERE id = ? AND remind_at = ?').run(id, at);
  }

  closeTask(id: number, status: 'done' | 'deleted', now: number): void {
    this.db.prepare('UPDATE tasks SET status = ?, remind_at = NULL, changed_at = ? WHERE id = ?').run(status, now, id);
  }

  task(id: number, status: 'open' | 'deleted'): Task | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ? AND status = ?').get(id, status) as TaskRow | undefined;
    return row ? toTask(row) : null;
  }

  reminder(id: number): number | null {
    return (this.db.prepare('SELECT remind_at FROM tasks WHERE id = ?').get(id) as TaskRow | undefined)?.remind_at ?? null;
  }

  /** By date and hour; tasks without a date come last. */
  openTasks(): Task[] {
    const key = (task: Task) => `${task.date ?? '9999'} ${task.time ?? '00:00'}`;
    return (this.db.prepare("SELECT * FROM tasks WHERE status = 'open' ORDER BY id").all() as TaskRow[]).map(toTask).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id - b.id));
  }

  dueTasks(now: number): { task: Task; at: number }[] {
    return (this.db.prepare("SELECT * FROM tasks WHERE status = 'open' AND remind_at <= ? ORDER BY remind_at").all(now) as TaskRow[]).map((row) => ({ task: toTask(row), at: row.remind_at! }));
  }

  chase(id: string): Chase | null {
    return this.chases('WHERE id = ?', id)[0] ?? null;
  }

  saveChase(chase: Chase): void {
    this.db
      .prepare('INSERT INTO chases VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET chase = excluded.chase, status = excluded.status, sent_at = excluded.sent_at, remind_at = excluded.remind_at')
      .run(chase.id, JSON.stringify(chase), chase.status, chase.sentAt, chase.remindAt);
  }

  waitingChases(): Chase[] {
    return this.chases("WHERE status = 'waiting' ORDER BY sent_at DESC");
  }

  /** The newest first: they are the most likely to get an answer. */
  dueChases(now: number): Chase[] {
    return this.chases("WHERE status = 'waiting' AND remind_at <= ? ORDER BY sent_at DESC", now);
  }

  deleteChasesBefore(ms: number): void {
    this.db.prepare('DELETE FROM chases WHERE sent_at < ?').run(ms);
  }

  transaction(work: () => void): void {
    this.db.exec('BEGIN');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  deleteOlderThan(ms: number): void {
    this.db.prepare("DELETE FROM state WHERE key LIKE 'reminded:%' AND CAST(value AS INTEGER) < ?").run(ms);
    this.db.prepare("DELETE FROM tasks WHERE status <> 'open' AND changed_at < ?").run(ms);
    this.db.prepare('DELETE FROM items WHERE received_at < ?').run(ms);
  }

  get(key: string): string | null {
    return (this.db.prepare('SELECT value FROM state WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }

  set(key: string, value: string): void {
    this.db.prepare('INSERT INTO state VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  close(): void {
    this.db.close();
  }

  private chases(where: string, ...values: (string | number)[]): Chase[] {
    return (this.db.prepare(`SELECT chase FROM chases ${where}`).all(...values) as { chase: string }[]).map((row) => JSON.parse(row.chase));
  }

  private items(sql: string, ...values: number[]): Item[] {
    return (this.db.prepare(sql).all(...values) as { item: string }[]).map((row) => JSON.parse(row.item));
  }
}

const toTask = (row: TaskRow): Task => ({ ...JSON.parse(row.task), id: row.id });
