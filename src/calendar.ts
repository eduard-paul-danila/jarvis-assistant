import { addDays, localTime, zonedTime } from './clock.ts';
import type { GoogleAccess } from './google.ts';
import { isMedical } from './privacy.ts';

export interface CalendarEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location: string | null;
  /** Only for meetings he organises or accepted: anyone can put an invitation in his calendar. */
  link: string | null;
  answered: boolean;
  /** He answered "maybe". */
  tentative: boolean;
  /** Medical: its title goes neither to OpenAI nor to the phone's lock screen. */
  confidential: boolean;
}

export interface CalendarSource {
  list(from: number, to: number): Promise<CalendarEvent[]>;
}

interface RawEvent {
  id: string;
  status?: string;
  eventType?: string;
  summary?: string;
  location?: string;
  hangoutLink?: string;
  /** Where Teams and Zoom put their link. */
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  start: { date?: string; dateTime?: string };
  end: { date?: string; dateTime?: string };
  organizer?: { self?: boolean };
  attendees?: { self?: boolean; responseStatus?: string }[];
}

const MEETING = /https:\/\/(?:meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|(?:[\w-]+\.)?zoom\.us)\/[^\s<>"]+/i;
// Descriptions and other guests are not even asked for.
const FIELDS = 'nextPageToken,items(id,status,eventType,summary,location,hangoutLink,conferenceData(entryPoints(entryPointType,uri)),start,end,organizer(self),attendees(self,responseStatus))';

export class GoogleCalendar implements CalendarSource {
  private readonly google: GoogleAccess;
  private readonly timeZone: string;

  constructor(google: GoogleAccess, timeZone: string) {
    this.google = google;
    this.timeZone = timeZone;
  }

  async list(from: number, to: number): Promise<CalendarEvent[]> {
    const events: CalendarEvent[] = [];
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({
        timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', maxAttendees: '1', fields: FIELDS,
      });
      if (pageToken) query.set('pageToken', pageToken);
      const page = await this.google.get<{ items?: RawEvent[]; nextPageToken?: string }>('Calendar', `https://www.googleapis.com/calendar/v3/calendars/primary/events?${query}`);
      for (const raw of page.items ?? []) {
        const event = parseEvent(raw, this.timeZone);
        if (event) events.push(event);
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
    return events;
  }
}

/** Null for what he declined or what is not an event. */
export function parseEvent(raw: RawEvent, timeZone: string): CalendarEvent | null {
  const answer = raw.attendees?.find((attendee) => attendee.self)?.responseStatus;
  if (raw.status === 'cancelled' || answer === 'declined' || raw.eventType === 'workingLocation') return null;
  const allDay = !raw.start.dateTime;
  const moment = (when: RawEvent['start']) => (when.dateTime ? Date.parse(when.dateTime) : zonedTime(when.date!, '00:00', timeZone));
  const answered = raw.organizer?.self === true || !raw.attendees || (answer !== undefined && answer !== 'needsAction');
  const clean = (text = '') => text.replace(/\s+/g, ' ').trim();
  const title = clean(raw.summary).slice(0, 150) || 'Eveniment fără titlu';
  const location = clean(raw.location);
  const video = raw.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === 'video')?.uri ?? '';
  const link = raw.hangoutLink ?? MEETING.exec(video)?.[0] ?? MEETING.exec(location)?.[0] ?? null;
  return {
    id: raw.id, title, start: moment(raw.start), end: moment(raw.end), allDay, answered, tentative: answer === 'tentative',
    location: location && !/https?:/i.test(location) ? location.slice(0, 200) : null,
    link: answered ? link : null,
    confidential: isMedical(`${title}\n${location}`),
  };
}

/** The days an event covers; an all-day event ends at the midnight after its last day. */
export function covers(event: CalendarEvent, date: string, timeZone: string): boolean {
  const first = localTime(event.start, timeZone).date;
  const last = localTime(Math.max(event.start, event.end - 1), timeZone).date;
  return first <= date && date <= last;
}

export const startOfDay = (date: string, timeZone: string, plusDays = 0): number => zonedTime(addDays(date, plusDays), '00:00', timeZone);
