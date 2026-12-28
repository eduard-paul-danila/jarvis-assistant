import type { GoogleAccess } from './google.ts';
import type { Email } from './types.ts';

export interface Mailbox {
  listIds(sinceMs: number): Promise<string[]>;
  read(id: string): Promise<Email>;
  /** Conversations in which he wrote. The version changes with every new message. */
  sentThreads(sinceMs: number): Promise<{ id: string; version: string }[]>;
  thread(id: string): Promise<Message[]>;
  /** The latest emails from one address. */
  from(address: string, sinceMs: number): Promise<Message[]>;
}

/** One message of a conversation, his own included. */
export interface Message {
  id: string;
  at: number;
  mine: boolean;
  /** An out-of-office reply or another automatic answer. */
  automatic: boolean;
  fromAddress: string;
  to: { name: string; address: string }[];
  subject: string;
  body: string;
}

interface Part {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
}

interface RawMessage {
  id: string;
  internalDate: string;
  labelIds?: string[];
  payload: Part;
}

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** Reads Gmail with the gmail.readonly permission: Google itself refuses any change. */
export class Gmail implements Mailbox {
  private readonly google: GoogleAccess;

  constructor(google: GoogleAccess) {
    this.google = google;
  }

  async listIds(sinceMs: number): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({ q: `in:inbox after:${Math.floor(sinceMs / 1000)}`, maxResults: '100' });
      if (pageToken) query.set('pageToken', pageToken);
      const page = await this.get<{ messages?: { id: string }[]; nextPageToken?: string }>(`/messages?${query}`);
      ids.push(...(page.messages ?? []).map((message) => message.id));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return ids;
  }

  async read(id: string): Promise<Email> {
    return parseMessage(await this.get<RawMessage>(`/messages/${encodeURIComponent(id)}?format=full`));
  }

  async sentThreads(sinceMs: number): Promise<{ id: string; version: string }[]> {
    const threads: { id: string; version: string }[] = [];
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({ q: `in:sent after:${Math.floor(sinceMs / 1000)}`, maxResults: '100' });
      if (pageToken) query.set('pageToken', pageToken);
      const page = await this.get<{ threads?: { id: string; historyId: string }[]; nextPageToken?: string }>(`/threads?${query}`);
      threads.push(...(page.threads ?? []).map(({ id, historyId }) => ({ id, version: historyId })));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return threads;
  }

  async thread(id: string): Promise<Message[]> {
    const { messages = [] } = await this.get<{ messages?: RawMessage[] }>(`/threads/${encodeURIComponent(id)}?format=full`);
    return messages.filter(({ labelIds = [] }) => !labelIds.includes('DRAFT') && !labelIds.includes('TRASH')).map(parseConversationMessage).sort((a, b) => a.at - b.at);
  }

  async from(address: string, sinceMs: number): Promise<Message[]> {
    // The address goes into a search, where spaces and brackets have a meaning.
    if (!/^[\w.+-]+@[\w.-]+$/.test(address)) return [];
    const query = new URLSearchParams({ q: `from:${address} after:${Math.floor(sinceMs / 1000) + 1}`, maxResults: '5' });
    const { messages = [] } = await this.get<{ messages?: { id: string }[] }>(`/messages?${query}`);
    return Promise.all(messages.map(async ({ id }) => parseConversationMessage(await this.get<RawMessage>(`/messages/${encodeURIComponent(id)}?format=full`))));
  }

  private get<T>(path: string): Promise<T> {
    return this.google.get<T>('Gmail', API + path);
  }
}

export function parseMessage(raw: RawMessage): Email {
  const headers = raw.payload.headers ?? [];
  const header = (name: string) => headers.find((h) => h.name.toLowerCase() === name)?.value ?? '';
  const from = parseAddress(header('from'));
  // Gmail puts its own result first. Later ones could have been written by the sender.
  const authentication = header('authentication-results');
  return {
    id: raw.id,
    receivedAt: Number(raw.internalDate),
    fromName: from.name,
    fromAddress: from.address,
    subject: header('subject'),
    body: bodyText(raw.payload),
    labels: raw.labelIds ?? [],
    verifiedSender: /^\s*mx\.google\.com\s*;/i.test(authentication) && /\bdmarc=pass\b/i.test(authentication),
  };
}

export function parseConversationMessage(raw: RawMessage): Message {
  const { id, receivedAt, fromAddress, subject, body, labels } = parseMessage(raw);
  const header = (name: string) => raw.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';
  return {
    id, at: receivedAt, fromAddress, subject, body,
    mine: labels.includes('SENT'),
    automatic: /^auto-replied/i.test(header('auto-submitted').trim()) || /^\s*(automatic reply|out of office|autoreply|r[aă]spuns automat)/i.test(subject),
    // A comma inside quotes belongs to the name: "Pop, Elena" <elena@firma.example>
    to: (header('to').match(/(?:"(?:\\.|[^"])*"|[^,"])+/g) ?? []).map(parseAddress).filter(({ address }) => address.includes('@')),
  };
}

function parseAddress(value: string): { name: string; address: string } {
  const match = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(value);
  const address = (match ? match[2] : value).trim().toLowerCase();
  return { name: (match?.[1] ?? '').replace(/^"|"$/g, '').replace(/\\(.)/g, '$1') || address, address };
}

function bodyText(root: Part): string {
  const find = (part: Part, type: string): Part | undefined => {
    if (part.mimeType === type && part.body?.data && !part.filename) return part;
    for (const child of part.parts ?? []) {
      const found = find(child, type);
      if (found) return found;
    }
    return undefined;
  };
  const plain = find(root, 'text/plain');
  const plainText = plain ? decode(plain).trim() : '';
  if (plainText) return plainText;
  const html = find(root, 'text/html');
  return html ? htmlToText(decode(html)) : '';
}

function decode(part: Part): string {
  const bytes = Buffer.from(part.body!.data!, 'base64url');
  const type = part.headers?.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
  const charset = /charset="?([^";\s]+)/i.exec(type)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(x?)([\da-f]+);/gi, (_, hex, code) => {
      const point = parseInt(code, hex ? 16 : 10);
      return point <= 0x10ffff ? String.fromCodePoint(point) : '';
    })
    .replace(/&(\w+);/g, (whole, name) => ENTITIES[name] ?? whole)
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}
