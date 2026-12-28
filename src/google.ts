import type { Secrets } from './config.ts';
import { requestJson } from './http.ts';

/** Both only read: Google itself refuses any change. */
export const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'];

/** Turns the permanent Google permission into the short-lived tokens its APIs want. */
export class GoogleAccess {
  private readonly google: Secrets['google'];
  private token = { value: '', expiresAt: 0 };

  constructor(google: Secrets['google']) {
    this.google = google;
  }

  async get<T>(service: string, url: string): Promise<T> {
    return requestJson<T>(service, url, { headers: { authorization: `Bearer ${await this.accessToken()}` } });
  }

  private async accessToken(): Promise<string> {
    if (Date.now() < this.token.expiresAt) return this.token.value;
    const answer = await requestJson<{ access_token: string; expires_in: number }>('Google sign-in', 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: this.google.clientId,
        client_secret: this.google.clientSecret,
        refresh_token: this.google.refreshToken,
      }),
    });
    this.token = { value: answer.access_token, expiresAt: Date.now() + (answer.expires_in - 60) * 1000 };
    return this.token.value;
  }
}
