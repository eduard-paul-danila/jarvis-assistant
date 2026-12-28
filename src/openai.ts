import { requestJson } from './http.ts';

export interface ModelRequest {
  system: string;
  user: string;
  schema?: { name: string; schema: object };
  maxTokens: number;
}

export interface Model {
  complete(request: ModelRequest): Promise<{ text: string; tokens: number }>;
}

/** Turns speech into text. */
export interface Hearing {
  /** The context helps with names; over silence the model may simply repeat it. */
  transcribe(audio: Blob, context: string): Promise<{ text: string; tokens: number }>;
}

/** The model gets text and returns text. It has no tools, so it cannot do anything. */
export class OpenAi implements Model, Hearing {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly hearingModel: string;

  constructor(apiKey: string, model: string, hearingModel: string) {
    this.apiKey = apiKey;
    this.model = model;
    this.hearingModel = hearingModel;
  }

  async complete({ system, user, schema, maxTokens }: ModelRequest) {
    const answer = await requestJson<any>('OpenAI', 'https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        store: false,
        max_completion_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        ...(schema && { response_format: { type: 'json_schema', json_schema: { ...schema, strict: true } } }),
      }),
    }, 60_000);
    const text = answer.choices?.[0]?.message?.content;
    if (!text) throw new Error('OpenAI returned no text');
    return { text: text as string, tokens: Number(answer.usage?.total_tokens ?? 0) };
  }

  async transcribe(audio: Blob, context: string) {
    const form = new FormData();
    form.set('model', this.hearingModel);
    form.set('language', 'ro');
    form.set('prompt', context);
    // OpenAI tells the format from the name of the file.
    form.set('file', audio, 'voice.ogg');
    const answer = await requestJson<any>('OpenAI', 'https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { authorization: `Bearer ${this.apiKey}` }, body: form,
    }, 60_000);
    return { text: String(answer.text ?? '').trim(), tokens: Number(answer.usage?.total_tokens ?? 0) };
  }
}
