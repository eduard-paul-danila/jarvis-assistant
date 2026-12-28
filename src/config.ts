import { readFileSync } from 'node:fs';

export interface Secrets {
  google: { clientId: string; clientSecret: string; refreshToken: string };
  openaiApiKey: string;
  telegram: { botToken: string; ownerId: number };
}

const number = (name: string, fallback: number): number => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`);
  return value;
};

export const config = {
  /** Used in the instructions for the model and to sign the drafts. */
  ownerName: process.env.OWNER_NAME?.trim() || 'Alex',
  /** Tells the model what matters in this inbox. */
  ownerAbout: process.env.OWNER_ABOUT?.trim() || 'a software engineer in Romania who is looking for a job',
  secretsFile: process.env.SECRETS_FILE ?? 'secrets/jarvis.json',
  dataDir: process.env.DATA_DIR ?? 'data',
  timeZone: process.env.TIME_ZONE ?? 'Europe/Bucharest',
  model: process.env.OPENAI_MODEL ?? 'gpt-4.1-mini',
  hearingModel: process.env.OPENAI_HEARING_MODEL ?? 'gpt-4o-mini-transcribe',
  tokensPerDay: number('TOKENS_PER_DAY', 300_000),
  pollMinutes: number('POLL_MINUTES', 5),
  morningHour: number('MORNING_HOUR', 8),
  eveningHour: number('EVENING_HOUR', 20),
  quietFromHour: number('QUIET_FROM_HOUR', 22),
};

export function loadSecrets(path = config.secretsFile): Secrets {
  let secrets: Secrets;
  try {
    secrets = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // The parser's own message can quote the file, so it is not passed on.
    throw new Error(`Cannot read ${path}. Run the setup first.`);
  }
  if (!secrets.google?.refreshToken || !secrets.openaiApiKey || !secrets.telegram?.botToken || !secrets.telegram.ownerId) {
    throw new Error(`${path} is incomplete. Run the setup again.`);
  }
  return secrets;
}
