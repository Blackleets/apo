import type { ApoDiagnosisReport, ApoEvent, ApoRun } from '@apo/shared';

export interface DiagnosisProviderInput {
  run: ApoRun;
  events: ApoEvent[];
  baseReport: ApoDiagnosisReport;
}

export interface DiagnosisProvider {
  name: string;
  enrich(input: DiagnosisProviderInput): Promise<Partial<ApoDiagnosisReport> | null>;
}

export class NoopDiagnosisProvider implements DiagnosisProvider {
  name = 'rules-only';

  async enrich(): Promise<null> {
    return null;
  }
}

export interface OpenAICompatibleConfig {
  baseUrl: string;
  credential: string;
  model: string;
}

export class OpenAICompatibleDiagnosisProvider implements DiagnosisProvider {
  name = 'openai-compatible';

  constructor(private readonly config: OpenAICompatibleConfig) {}

  async enrich(input: DiagnosisProviderInput): Promise<Partial<ApoDiagnosisReport> | null> {
    const response = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ['authorization']: 'Bearer ' + this.config.credential
      },
      body: JSON.stringify({
        model: this.config.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You diagnose autonomous agent runs. Never request chain-of-thought. Return strict JSON with keys: summary, what_happened, why_it_happened, deviation_point, failure_cause, prevention_rule, recommendations.'
          },
          {
            role: 'user',
            content: JSON.stringify({
              run: input.run,
              base_report: input.baseReport,
              events: input.events.map((event) => ({
                id: event.id,
                parent_event_id: event.parent_event_id,
                event_type: event.event_type,
                status: event.status,
                reasoning_summary: event.reasoning_summary,
                payload: event.payload,
                timestamp: event.timestamp
              }))
            })
          }
        ]
      })
    });

    if (!response.ok) {
      throw new Error(`Diagnosis provider failed with ${response.status}`);
    }

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };

    const content = body.choices?.[0]?.message?.content;
    if (!content) return null;

    return JSON.parse(content) as Partial<ApoDiagnosisReport>;
  }
}
