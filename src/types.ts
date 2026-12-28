export interface Email {
  id: string;
  receivedAt: number;
  fromName: string;
  fromAddress: string;
  subject: string;
  body: string;
  labels: string[];
  /** Gmail checked the sender's domain (DMARC). False means the address may be forged. */
  verifiedSender: boolean;
}

export const CATEGORIES = ['recruiter', 'interview', 'application', 'payment', 'security', 'personal', 'job_alert', 'newsletter', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export const IMPORTANCES = ['urgent', 'important', 'normal', 'noise'] as const;
export type Importance = (typeof IMPORTANCES)[number];

export interface Triage {
  category: Category;
  importance: Importance;
  summary: string;
  action: string | null;
  deadline: string | null;
  company: string | null;
}

export type Source = 'gmail' | 'linkedin';

/** What Jarvis keeps about an email. The body is never stored. */
export interface Item extends Triage {
  id: string;
  receivedAt: number;
  source: Source;
  from: string;
  subject: string;
  link: string | null;
  /** Kept away from OpenAI, Telegram details and the export. */
  confidential: boolean;
  verifiedSender: boolean;
}
