import type {UIMessage} from 'ai';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {pruneOlderTurnToolPayloads} from '../../ui/features/ai/components/RootAIChat/clientChatTransport.js';
import {
  type AiRateLimitRetryState,
  computeRateLimitBackoffMs,
  createRateLimitAwareFetch,
  formatRateLimitRetryLabel,
  parseProviderRetryHint,
  resetRateLimitPacerForTests,
} from './rate-limit.js';

describe('rate-limit', () => {
  beforeEach(() => {
    resetRateLimitPacerForTests();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetRateLimitPacerForTests();
  });

  test('parses GCP google.rpc.RetryInfo, Retry-After headers, and text hints', () => {
    const vertexBody = JSON.stringify({
      error: {
        code: 429,
        message: 'Resource exhausted.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '14.5s',
          },
        ],
      },
    });
    expect(parseProviderRetryHint(new Headers(), vertexBody)).toBe(14_500);

    expect(parseProviderRetryHint(new Headers({'retry-after': '8'}), '')).toBe(
      8_000
    );
    expect(
      parseProviderRetryHint(new Headers({'retry-after-ms': '2750'}), '')
    ).toBe(2_750);
    expect(
      parseProviderRetryHint(
        new Headers(),
        'Quota exceeded, please retry in 11.2s.'
      )
    ).toBe(11_200);
  });

  test('fails fast on hard daily quota exhaustion instead of sleeping', () => {
    const dailyQuotaBody = JSON.stringify({
      error: {
        code: 429,
        message: 'Quota exceeded.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{quotaId: 'GenerateRequestsPerDayPerProjectPerModel'}],
          },
        ],
      },
    });
    expect(parseProviderRetryHint(new Headers(), dailyQuotaBody)).toBe(
      'non-recoverable'
    );
    expect(
      parseProviderRetryHint(new Headers({'retry-after': '3600'}), '')
    ).toBe('non-recoverable');
  });

  test('retries 429 bursts with jittered backoff, emits UI countdown states, and recovers', async () => {
    const states: Array<AiRateLimitRetryState | null> = [];
    let calls = 0;
    const baseFetch = vi.fn(async () => {
      calls += 1;
      if (calls <= 2) {
        return new Response(
          JSON.stringify({
            error: {
              code: 429,
              message: 'Resource exhausted',
              status: 'RESOURCE_EXHAUSTED',
              details: [{retryDelay: '5s'}],
            },
          }),
          {status: 429, headers: {'content-type': 'application/json'}}
        );
      }
      return new Response('ok', {status: 200});
    });

    const wrappedFetch = createRateLimitAwareFetch({
      baseFetch: baseFetch as unknown as typeof globalThis.fetch,
      modelKey: 'google-vertex:gemini-3-pro',
      minIntervalMs: 0,
      cooldownIntervalMs: 0,
      random: () => 0.5,
      onRetry: (s) => states.push(s ? {...s} : null),
    });

    const promise = wrappedFetch('https://aiplatform.googleapis.com/v1/test');
    await vi.advanceTimersByTimeAsync(20_000);
    const res = await promise;

    expect(res.status).toBe(200);
    expect(calls).toBe(3);
    // Emits waiting -> in-flight on attempt 1, waiting -> in-flight on attempt 2, then null on 200.
    expect(states.length).toBe(5);
    expect(states[0]?.attempt).toBe(1);
    expect(states[0]?.reason).toBe('rate-limit');
    expect(states[0]?.delayMs).toBeGreaterThanOrEqual(5_000);
    expect(
      formatRateLimitRetryLabel(states[0]!, states[0]!.retryAt - 5_000)
    ).toBe('Rate limit reached — retrying in 5s (1/5)…');
    expect(states[1]?.delayMs).toBe(0);
    expect(formatRateLimitRetryLabel(states[1]!)).toBe(
      'Retrying after rate limit (1/5)…'
    );
    expect(states[4]).toBeNull();
  });

  test('aborts immediately during a rate-limit backoff wait when Stop is clicked', async () => {
    const controller = new AbortController();
    let latestState: AiRateLimitRetryState | null = null;
    const baseFetch = vi.fn(
      async () =>
        new Response('Too many requests', {
          status: 429,
          headers: {'retry-after': '30'},
        })
    );

    const wrappedFetch = createRateLimitAwareFetch({
      baseFetch: baseFetch as unknown as typeof globalThis.fetch,
      minIntervalMs: 0,
      cooldownIntervalMs: 0,
      onRetry: (s) => {
        latestState = s;
      },
    });

    const promise = wrappedFetch('https://aiplatform.googleapis.com/v1/test', {
      signal: controller.signal,
    });
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'AbortError',
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(latestState).not.toBeNull();

    controller.abort();
    await assertion;
    expect(latestState).toBeNull();
  });

  test('computes bounded jittered backoff schedules', () => {
    expect(
      computeRateLimitBackoffMs({
        attempt: 1,
        statusCode: 429,
        random: () => 0.5,
      })
    ).toBe(4_000);
    expect(
      computeRateLimitBackoffMs({
        attempt: 3,
        statusCode: 429,
        hintedDelayMs: 25_000,
        random: () => 0,
      })
    ).toBe(25_000);
  });

  test('prunes bulky HTML from turns 2+ user prompts old while keeping recent turns intact', () => {
    const bigHtml = `<section>${'a'.repeat(2_000)}</section>`;
    const messages: UIMessage[] = [
      {id: 'u1', role: 'user', parts: [{type: 'text', text: 'Create page'}]},
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-frame_create',
            toolCallId: 'tc1',
            state: 'output-available',
            input: {title: 'A', blocks: [{label: 'Hero', html: bigHtml}]},
            output: {created: true},
          } as any,
        ],
      },
      {id: 'u2', role: 'user', parts: [{type: 'text', text: 'Read hero'}]},
      {
        id: 'a2',
        role: 'assistant',
        parts: [
          {
            type: 'tool-frame_get',
            toolCallId: 'tc2',
            state: 'output-available',
            input: {},
            output: {frame: {blocks: [{key: 'hero_1', html: bigHtml}]}},
          } as any,
        ],
      },
      {id: 'u3', role: 'user', parts: [{type: 'text', text: 'Shorten hero'}]},
    ];

    const pruned = pruneOlderTurnToolPayloads(messages);
    // Turn 1 (2 user turns ago) is compacted; Turn 2 (1 user turn ago) stays full.
    expect((pruned[1].parts[0] as any).input.blocks[0].html).toContain(
      '[omitted from older turn'
    );
    expect((pruned[3].parts[0] as any).output.frame.blocks[0].html).toBe(
      bigHtml
    );
    // Original UI transcript is untouched.
    expect((messages[1].parts[0] as any).input.blocks[0].html).toBe(bigHtml);
  });
});
