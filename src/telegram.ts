import { HttpError, requestFile, requestJson, UnreachableError } from './http.ts';

export type Buttons = { text: string; data: string }[][];

export interface Messenger {
  send(text: string, buttons?: Buttons): Promise<void>;
  edit(messageId: number, text: string, buttons?: Buttons): Promise<void>;
  voice(fileId: string): Promise<Blob>;
}

export interface Voice {
  file_id: string;
  /** In seconds. */
  duration: number;
}

export interface TelegramUpdate {
  update_id: number;
  message?: { text?: string; voice?: Voice; chat: { id: number; type: string }; from?: { id: number } };
  callback_query?: { id: string; data?: string; from: { id: number }; message?: { message_id: number; chat: { id: number; type: string } } };
}

const LIMIT = 4_000;

export class Telegram implements Messenger {
  private readonly token: string;
  readonly ownerId: number;

  constructor(token: string, ownerId: number) {
    this.token = token;
    this.ownerId = ownerId;
  }

  async send(text: string, buttons: Buttons = []): Promise<void> {
    const chunks = split(text, LIMIT);
    for (const [i, chunk] of chunks.entries()) await this.sendChunk(chunk, i === chunks.length - 1 ? buttons : []);
  }

  async edit(messageId: number, text: string, buttons: Buttons = []): Promise<void> {
    try {
      await this.call('editMessageText', { chat_id: this.ownerId, message_id: messageId, text: text.slice(0, LIMIT), link_preview_options: { is_disabled: true }, reply_markup: keyboard(buttons) });
    } catch (error) {
      // Telegram refuses to edit old messages and to save the same text twice.
      if (!(error instanceof HttpError && error.status === 400)) throw error;
      await this.send(text, buttons);
    }
  }

  async voice(fileId: string): Promise<Blob> {
    const { file_path } = await this.call<{ file_path: string }>('getFile', { file_id: fileId });
    return requestFile('Telegram', `https://api.telegram.org/file/bot${this.token}/${file_path}`);
  }

  /** Stops the little clock on the pressed button. */
  async confirmPress(id: string): Promise<void> {
    await this.call('answerCallbackQuery', { callback_query_id: id });
  }

  async showCommands(commands: { command: string; description: string }[]): Promise<void> {
    await this.call('setMyCommands', { commands });
  }

  updates(offset: number, waitSeconds = 50): Promise<TelegramUpdate[]> {
    return this.call('getUpdates', { offset, timeout: waitSeconds, allowed_updates: ['message', 'callback_query'] }, (waitSeconds + 15) * 1000);
  }

  me(): Promise<{ username: string }> {
    return this.call('getMe', {});
  }

  /** Anyone can find a bot by name, so everybody except the owner is ignored. */
  isFromOwner(update: TelegramUpdate): boolean {
    const chat = (update.message ?? update.callback_query?.message)?.chat;
    const from = (update.message ?? update.callback_query)?.from;
    return chat?.type === 'private' && chat.id === this.ownerId && from?.id === this.ownerId;
  }

  private async sendChunk(text: string, buttons: Buttons, retry = true): Promise<void> {
    try {
      // Plain text and no preview: a preview would make Telegram open the link.
      await this.call('sendMessage', { chat_id: this.ownerId, text, link_preview_options: { is_disabled: true }, reply_markup: keyboard(buttons) });
    } catch (error) {
      // After a lost connection the message may arrive twice, which is better than never.
      if (!(retry && (error instanceof UnreachableError || (error instanceof HttpError && error.status === 429)))) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      await this.sendChunk(text, buttons, false);
    }
  }

  private async call<T>(method: string, body: object, timeoutMs?: number): Promise<T> {
    const answer = await requestJson<{ result: T }>('Telegram', `https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }, timeoutMs);
    return answer.result;
  }
}

const keyboard = (buttons: Buttons) => ({ inline_keyboard: buttons.map((row) => row.map(({ text, data }) => ({ text, callback_data: data }))) });

export function split(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const newline = rest.lastIndexOf('\n', limit);
    const at = newline > limit / 2 ? newline : limit;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}
