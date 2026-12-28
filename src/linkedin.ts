import type { Email } from './types.ts';

export type LinkedInKind = 'message' | 'invitation' | 'noise';

const MESSAGES = new Set(['messaging-digest-noreply@linkedin.com', 'inmail-hit-reply@linkedin.com', 'hit-reply@linkedin.com']);

export const isLinkedIn = (email: Email): boolean => /@(?:[\w-]+\.)*linkedin\.com$/.test(email.fromAddress);

/**
 * LinkedIn has no API for private messages, and a robot signed in to the account
 * would break its rules. Its own emails are enough: recruiter messages arrive with
 * the full text, messages from connections only with the sender's name.
 */
export function linkedInKind(email: Email): LinkedInKind | null {
  if (!isLinkedIn(email)) return null;
  if (MESSAGES.has(email.fromAddress)) return 'message';
  // Answers to applications and account warnings go through the normal path.
  if (/^(jobs-noreply|security-noreply)@/.test(email.fromAddress)) return null;
  if (/^(invitations|notifications-noreply)@/.test(email.fromAddress) && /\b(invita|invitation)/i.test(email.subject)) return 'invitation';
  return 'noise';
}

export interface LinkedInMessage {
  sender: string;
  headline: string | null;
  /** Null when LinkedIn only says that a message exists. */
  text: string | null;
  link: string | null;
}

export function parseLinkedInMessage(email: Email): LinkedInMessage {
  const sender = email.fromName.replace(/\s*\(?\b(prin|via) LinkedIn\)?\s*$/i, '').trim();
  const content = email.body.split(/^-{20,}\s*$/m)[0];
  const thread = /https:\/\/www\.linkedin\.com\/(?:comm\/)?(messaging\/thread\/[\w=%-]+)/.exec(content)?.[1];
  const link = thread ? `https://www.linkedin.com/${thread}/` : null;

  if (email.fromAddress.startsWith('messaging-digest-')) {
    const line = content.split('\n').find((l) => sender && l.startsWith(`${sender} (`));
    return { sender, headline: line ? line.slice(sender.length + 2).replace(/\)\s*$/, '') : null, text: null, link };
  }
  const afterReplyLink = content.split(/https:\/\/www\.linkedin\.com\/(?:comm\/)?messaging\/thread\/\S+/)[1]?.trim();
  return { sender, headline: null, text: afterReplyLink || null, link };
}
