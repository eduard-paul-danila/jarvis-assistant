import type { Email } from './types.ts';

/** Lower case, without Romanian diacritics, so "rețetă" and "reteta" match the same rule. */
export const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const PURPOSE = '(?:verificare|verification|confirmare|confirmation|securitate|security|autentificare|authentication|conectare|login|log-in|sign-?in|acces|access|activare|activation|one-?time|2fa)';
// The words must stand together: a job advert may well say "clean code, security, access".
const CODE = new RegExp(`\\b${PURPOSE} (?:code|pin)\\b|\\b(?:cod|codul|pin|pin-ul) (?:tau |dvs\\. )?(?:de |pentru |unic )?${PURPOSE}\\b|\\b(?:otp|one-?time (?:code|password|passcode))\\b`);
const CREDENTIALS = [
  /\b(parola|password|passcode)\b/,
  /\b(magic link|login credentials|access details|date(le)? de (acces|conectare))\b/,
];

const SECURITY_SUBJECT = /\b(alerta de securitate|security alert|conectare noua|new (login|sign.?in|device)|dispozitiv(ul)? nou|noul dvs\. dispozitiv)\b/;

const MEDICAL = [
  /\b(analize(le)? (medicale|de laborator)|rezultate(le)? (analize|medicale)|buletin(ul)? de analize|bilet(ul)? de trimitere|scrisoare(a)? medicala|programare(a)? (medicala|la (medic|doctor|clinica)))\b/,
  /\b(spital\w*|policlinic\w*|psihiatr\w*|psiholog\w*|psihoterap\w*|cardiolog\w*|diagnostic(ul)? medical|reteta medicala|psychiatr\w*|psychotherap\w*|medical (results|appointment)|lab results)\b/,
];
const MEDICAL_SENDER = /(medlife|reginamaria|synevo|medicover|bioclinica|sanador|arcadia|spital|clinic|medical|psiho|psihiatr)/;

export const isMedical = (text: string): boolean => MEDICAL.some((rule) => rule.test(fold(text))) || /\b(medic|medicul|doctor\w*|dr|dentist\w*|stomatolog\w*|terapi\w*|terapeut\w*|clinic\w*|analize(le)?|consultati\w*|dermatolog\w*|neurolog\w*|pediatr\w*)\b/.test(fold(text));

export type Confidential = 'secret' | 'security' | 'medical';

/** Decides on this server, before anything is sent out, whether an email must stay here. */
export function confidentialKind(email: Email): Confidential | null {
  const subject = fold(email.subject);
  // Links are cut first: their parameters are full of words like "otp" and "security".
  const body = fold(redact(email.body));
  const text = `${subject}\n${body}`;
  if (MEDICAL_SENDER.test(email.fromAddress.split('@').pop() ?? '') || MEDICAL.some((rule) => rule.test(text))) return 'medical';
  if (SECURITY_SUBJECT.test(subject)) return 'security';
  // Footers mention passwords all the time ("we never ask for your password"), so
  // the body only counts near its start; the subject always counts.
  const opening = `${subject}\n${body.slice(0, 1_500)}`;
  const code = CODE.test(subject) || (CODE.test(opening) && /\b\d{3}[ -]?\d{3}\b|\b\d{4,8}\b/.test(opening));
  return code || CREDENTIALS.some((rule) => rule.test(opening)) ? 'secret' : null;
}

/** Removes what the model has no use for: tracking and sign-in links, card, account and ID numbers. */
export function redact(text: string): string {
  return text
    // Zoom and Teams invitations: the interview matters, its passcode does not.
    .replace(/\b(?:meeting (?:password|passcode)|passcode|parola (?:intalnirii|întâlnirii))\s*:\s*\S+/gi, '[meeting code]')
    .replace(/https?:\/\/[^\s<>()\[\]"']+/gi, shortLink)
    .replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g, '[IBAN]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]')
    .replace(/[\u034f\u200b-\u200f\u2060\ufeff\u00ad]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n\s*\n\s*/g, '\n\n')
    .trim();
}

/** Only the site's name: paths and parameters can sign the reader in. */
function shortLink(url: string): string {
  try {
    return `[link: ${new URL(url).hostname}]`;
  } catch {
    return '[link]';
  }
}

/** Text from the model never carries a link: it could have been planted by an email. */
export const withoutLinks = (text: string): string =>
  text.replace(/\b(?:[a-z][a-z\d+.-]*:\/\/|www\.)\S+/gi, '[link]').replace(/\b(?:[\w-]+\.)+(?!(?:js|ts|net)\/)[a-z]{2,}\/\S*/gi, '[link]');
