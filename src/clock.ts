/** Local date and hour in the owner's time zone; the server itself runs on UTC. */
export function localTime(ms: number, timeZone: string): { date: string; hour: number; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(ms).map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), time: `${parts.hour}:${parts.minute}` };
}

/** The moment when the owner's clock shows this date and time. */
export function zonedTime(date: string, time: string, timeZone: string): number {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let ms = wanted;
  // Twice, because the first correction can cross a daylight saving change.
  for (let i = 0; i < 2; i++) {
    const shown = localTime(ms, timeZone);
    ms += wanted - Date.parse(`${shown.date}T${shown.time}:00Z`);
  }
  return ms;
}

export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** 1 is Monday, 7 is Sunday. */
export const weekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

/** Public holidays with a fixed date; Easter moves and is left out. */
const HOLIDAYS = new Set(['01-06', '01-07', '01-24', '05-01', '06-01', '08-15', '11-30', '12-01']);
const isWorkday = (date: string): boolean => weekday(date) < 6 && !HOLIDAYS.has(date.slice(5)) && !isWinterBreak(date.slice(5));
/** Between Christmas and New Year most recruiters are away. */
const isWinterBreak = (day: string): boolean => day >= '12-24' || day <= '01-02';

/** Counts forward, or backward when `days` is negative. */
export function addWorkdays(date: string, days: number): string {
  for (let left = Math.abs(days); left > 0; ) {
    date = addDays(date, Math.sign(days));
    if (isWorkday(date)) left--;
  }
  return date;
}

export function workdaysBetween(from: string, to: string): number {
  let count = 0;
  for (let date = addDays(from, 1); date <= to; date = addDays(date, 1)) if (isWorkday(date)) count++;
  return count;
}

export const DAYS = ['luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă', 'duminică'];
const MONTHS = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'];

export function sayDate(date: string, today: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const full = `${DAYS[weekday(date) - 1]}, ${day} ${MONTHS[month - 1]}${date.slice(0, 4) === today.slice(0, 4) || date < addDays(today, 180) ? '' : ` ${year}`}`;
  if (date === today) return `azi, ${full}`;
  return date === addDays(today, 1) ? `mâine, ${full}` : full;
}

export const isDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
export const isTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
