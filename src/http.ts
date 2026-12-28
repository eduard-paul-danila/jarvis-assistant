import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

// Node gives up on an address after 250 ms, which a slow moment is enough to miss.
setDefaultAutoSelectFamilyAttemptTimeout(5_000);

export class HttpError extends Error {
  readonly status: number;
  constructor(service: string, status: number, detail = '') {
    super(`${service} answered ${status}${detail ? `: ${detail}` : ''}`);
    this.status = status;
  }
}

/** No answer at all, as opposed to a refusal. */
export class UnreachableError extends Error {}

/** JSON over fetch. Errors never contain the URL: Telegram puts the bot token in it. */
export async function requestJson<T>(service: string, url: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  const response = await reach(service, () => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }));
  const body = (await response.json().catch(() => null)) as any;
  if (!response.ok) {
    const code = body?.error?.code ?? body?.error?.status ?? body?.error ?? body?.error_code ?? '';
    throw new HttpError(service, response.status, typeof code === 'object' ? '' : String(code));
  }
  return body as T;
}

/** A file. Like above, the URL stays out of the errors. */
export async function requestFile(service: string, url: string, timeoutMs = 30_000): Promise<Blob> {
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await reach(service, () => fetch(url, { signal }));
  if (!response.ok) throw new HttpError(service, response.status);
  return reach(service, () => response.blob());
}

async function reach<T>(service: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new UnreachableError(`${service} could not be reached (${(error as any).cause?.code ?? (error as Error).name})`);
  }
}
