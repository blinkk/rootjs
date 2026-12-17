/**
 * Browser- and Node-safe rate-limit resilience (`HTTP 429` / `503` / `529`) and
 * per-model request pacing for Root AI.
 *
 * Google Cloud / Vertex AI projects frequently hit short-window Dynamic Shared
 * Quota (DSQ), RPM, or TPM spikes during multi-step tool loops (where 4–6 LLM
 * calls run back-to-back within seconds). The Vercel AI SDK's stock retry loop
 * only waits `2s + 4s = 6s` with zero jitter before failing the entire turn and
 * losing in-flight progress, and emits no status events to the UI while waiting.
 *
 * `createRateLimitAwareFetch` wraps `fetch` at the language/image model layer:
 * 1. Smooths rapid back-to-back requests to the same model (widening spacing
 *    automatically for 60s after any `429` so subsequent tool steps stay under
 *    the project's QPS/RPM ceiling).
 * 2. Parses `Retry-After`, `retry-after-ms`, Google RPC `RetryInfo` JSON
 *    (`retryDelay: "18s"`), and provider message hints, failing fast on hard
 *    daily quota exhaustion (`PerDay` / `Retry-After > 90s`).
 * 3. Applies jittered exponential backoff up to ~90s total across 5 retries so
 *    60-second GCP RPM/TPM windows recover mid-turn without losing progress.
 * 4. Notifies optional UI listeners (`onRetry`) so the user sees a live
 *    countdown instead of a frozen "Thinking…" state.
 */

/** Live retry state emitted to UI surfaces while waiting out a rate limit. */
export interface AiRateLimitRetryState {
  /** 1-based retry attempt currently waiting or executing. */
  attempt: number;
  /** Maximum retry attempts configured before surfacing an error. */
  maxRetries: number;
  /** Milliseconds waited before this retry fires (`0` once the retry is sent). */
  delayMs: number;
  /** Epoch ms when the retry fetch will fire (`Date.now() + delayMs`). */
  retryAt: number;
  /** HTTP status code that triggered the retry (`429`, `503`, `529`, etc.). */
  statusCode: number;
  /** Categorized reason shown in the UI status indicator. */
  reason: 'rate-limit' | 'overloaded';
}

/** Options for {@link createRateLimitAwareFetch}. */
export interface RateLimitFetchOptions {
  /** Underlying fetch implementation (defaults to `globalThis.fetch`). */
  baseFetch?: typeof globalThis.fetch;
  /** Stable key (`<provider>:<modelId>`) used for per-model burst pacing. */
  modelKey?: string;
  /** Maximum retry attempts on transient 429/5xx responses (defaults to `5`). */
  maxRetries?: number;
  /** Minimum baseline spacing in ms between calls to `modelKey` (defaults to `300`). */
  minIntervalMs?: number;
  /** Cooldown spacing in ms applied for 60s after a `429` on `modelKey` (defaults to `2000`). */
  cooldownIntervalMs?: number;
  /** Invoked when a retry wait starts, when the retry fires, and (`null`) when cleared. */
  onRetry?: (state: AiRateLimitRetryState | null) => void;
  /** Injectable random source `[0, 1)` for deterministic tests. */
  random?: () => number;
}

/** HTTP status codes retried automatically by `createRateLimitAwareFetch`. */
const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504, 529]);

/** Base delay schedule (ms) for 429 rate-limit windows (~96s total budget). */
const RATE_LIMIT_BASE_DELAYS_MS = [4_000, 8_000, 16_000, 28_000, 40_000];

/** Base delay schedule (ms) for 502/503/504/529 overload bursts. */
const OVERLOAD_BASE_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 24_000];

/** Maximum single-attempt wait (ms); larger `Retry-After` hints indicate hard quota exhaustion. */
const MAX_SINGLE_RETRY_WAIT_MS = 65_000;
const HARD_QUOTA_RETRY_AFTER_THRESHOLD_MS = 90_000;

/** Duration (ms) to keep widened request spacing on a model after a 429. */
const COOLDOWN_WINDOW_MS = 60_000;

/** Hard/daily quota patterns that will not recover within a 1-minute retry window. */
const NON_RECOVERABLE_QUOTA_RE =
  /per[_-\s]?day|daily\s+(?:limit|quota)|billing\s+not\s+enabled|exceeded\s+your\s+current\s+quota,\s+please\s+check\s+your\s+plan/i;

interface ModelPaceEntry {
  chain: Promise<void>;
  nextAllowedAt: number;
  cooldownUntil: number;
}

const modelPacerMap = new Map<string, ModelPaceEntry>();

/** Clears module-level per-model pacing state (for unit tests). */
export function resetRateLimitPacerForTests(): void {
  modelPacerMap.clear();
}

/** Parses a duration string like `"18.5s"` or `"500ms"` into milliseconds. */
function parseDurationStringMs(raw: string): number | null {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds)?$/i);
  if (!match) {
    return null;
  }
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  const unit = (match[2] || 's').toLowerCase();
  return unit === 'ms' ? Math.round(value) : Math.round(value * 1000);
}

/**
 * Extracts a provider-suggested retry delay (in ms) from HTTP headers or a
 * JSON/text error payload (including Google Cloud `google.rpc.RetryInfo`), or
 * returns `'non-recoverable'` when the response indicates a daily/hard quota.
 */
export function parseProviderRetryHint(
  headers: Headers | undefined,
  bodyText: string,
  now = Date.now()
): number | 'non-recoverable' | null {
  if (bodyText && NON_RECOVERABLE_QUOTA_RE.test(bodyText)) {
    return 'non-recoverable';
  }

  let hintedMs: number | null = null;
  const retryAfterMsHeader = headers?.get('retry-after-ms');
  if (retryAfterMsHeader) {
    const parsed = Number.parseFloat(retryAfterMsHeader);
    if (Number.isFinite(parsed) && parsed >= 0) {
      hintedMs = Math.round(parsed);
    }
  }

  const retryAfterHeader = headers?.get('retry-after');
  if (hintedMs === null && retryAfterHeader) {
    const seconds = Number.parseFloat(retryAfterHeader);
    if (
      Number.isFinite(seconds) &&
      seconds >= 0 &&
      /^\d+(\.\d+)?$/.test(retryAfterHeader.trim())
    ) {
      hintedMs = Math.round(seconds * 1000);
    } else {
      const dateMs = Date.parse(retryAfterHeader) - now;
      if (Number.isFinite(dateMs) && dateMs >= 0) {
        hintedMs = Math.round(dateMs);
      }
    }
  }

  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as {
        error?: {details?: Array<Record<string, unknown>>; message?: string};
      };
      const details = parsed?.error?.details;
      if (Array.isArray(details)) {
        for (const item of details) {
          if (!item || typeof item !== 'object') {
            continue;
          }
          // Inspect Google RPC `QuotaFailure` violations for daily/hard quotas.
          if (Array.isArray(item.violations)) {
            const serialized = JSON.stringify(item.violations);
            if (NON_RECOVERABLE_QUOTA_RE.test(serialized)) {
              return 'non-recoverable';
            }
          }
          if (hintedMs === null && typeof item.retryDelay === 'string') {
            const delay = parseDurationStringMs(item.retryDelay);
            if (delay !== null) {
              hintedMs = delay;
            }
          }
        }
      }
    } catch {
      // Fall through to plain-text regex extraction.
    }

    if (hintedMs === null) {
      const textMatch = bodyText.match(
        /retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds)\b/i
      );
      if (textMatch) {
        hintedMs = parseDurationStringMs(`${textMatch[1]}${textMatch[2]}`);
      }
    }
  }

  if (hintedMs !== null && hintedMs > HARD_QUOTA_RETRY_AFTER_THRESHOLD_MS) {
    return 'non-recoverable';
  }
  return hintedMs;
}

/**
 * Computes the jittered backoff delay (ms) for `attempt` (1-based), honoring
 * any provider `hintedDelayMs` as a floor up to `MAX_SINGLE_RETRY_WAIT_MS`.
 */
export function computeRateLimitBackoffMs(options: {
  attempt: number;
  statusCode: number;
  hintedDelayMs?: number | null;
  random?: () => number;
}): number {
  const {attempt, statusCode, hintedDelayMs, random = Math.random} = options;
  const schedule =
    statusCode === 429 ? RATE_LIMIT_BASE_DELAYS_MS : OVERLOAD_BASE_DELAYS_MS;
  const base =
    schedule[Math.min(Math.max(0, attempt - 1), schedule.length - 1)];
  // Apply ±20% jitter (`0.8 .. 1.2`) so concurrent callers de-synchronize.
  const jitterMultiplier = 0.8 + random() * 0.4;
  const jittered = Math.round(base * jitterMultiplier);
  const effective =
    typeof hintedDelayMs === 'number' && hintedDelayMs > 0
      ? Math.max(jittered, Math.round(hintedDelayMs + random() * 500))
      : jittered;
  return Math.min(MAX_SINGLE_RETRY_WAIT_MS, Math.max(250, effective));
}

/** Sleeps for `ms` milliseconds, rejecting immediately with `AbortError` if aborted. */
function abortableSleep(
  ms: number,
  signal?: AbortSignal | null
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : new DOMException('The operation was aborted.', 'AbortError')
    );
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException('The operation was aborted.', 'AbortError')
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

/** Marks `modelKey` as having experienced a 429 so subsequent steps widen pacing. */
function markModelRateLimited(modelKey: string | undefined): void {
  if (!modelKey) {
    return;
  }
  const entry = getOrCreatePaceEntry(modelKey);
  entry.cooldownUntil = Math.max(
    entry.cooldownUntil,
    Date.now() + COOLDOWN_WINDOW_MS
  );
}

function getOrCreatePaceEntry(modelKey: string): ModelPaceEntry {
  let entry = modelPacerMap.get(modelKey);
  if (!entry) {
    if (modelPacerMap.size >= 64) {
      const oldestKey = modelPacerMap.keys().next().value;
      if (oldestKey) {
        modelPacerMap.delete(oldestKey);
      }
    }
    entry = {chain: Promise.resolve(), nextAllowedAt: 0, cooldownUntil: 0};
    modelPacerMap.set(modelKey, entry);
  }
  return entry;
}

/** Staggers rapid back-to-back calls to `modelKey` so multi-step bursts don't spike QPS. */
async function paceModelRequest(
  modelKey: string | undefined,
  minIntervalMs: number,
  cooldownIntervalMs: number,
  signal?: AbortSignal | null
): Promise<void> {
  if (!modelKey || (minIntervalMs <= 0 && cooldownIntervalMs <= 0)) {
    return;
  }
  const entry = getOrCreatePaceEntry(modelKey);
  let releaseGate!: () => void;
  const prevChain = entry.chain;
  entry.chain = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  try {
    await prevChain;
    const now = Date.now();
    const waitMs = Math.max(0, entry.nextAllowedAt - now);
    if (waitMs > 0) {
      await abortableSleep(waitMs, signal);
    }
    const afterWait = Date.now();
    const interval =
      afterWait < entry.cooldownUntil ? cooldownIntervalMs : minIntervalMs;
    entry.nextAllowedAt = afterWait + interval;
  } finally {
    releaseGate();
  }
}

/**
 * Formats a concise single-line countdown label for {@link AiRateLimitRetryState}.
 */
export function formatRateLimitRetryLabel(
  state: AiRateLimitRetryState,
  now = Date.now()
): string {
  const remainingSec =
    state.delayMs > 0
      ? Math.max(0, Math.ceil((state.retryAt - now) / 1000))
      : 0;
  const attemptTag = `${state.attempt}/${state.maxRetries}`;
  if (remainingSec > 0) {
    return state.reason === 'rate-limit'
      ? `Rate limit reached — retrying in ${remainingSec}s (${attemptTag})…`
      : `Model busy — retrying in ${remainingSec}s (${attemptTag})…`;
  }
  return state.reason === 'rate-limit'
    ? `Retrying after rate limit (${attemptTag})…`
    : `Retrying request (${attemptTag})…`;
}

/**
 * Wraps `fetch` with per-model burst pacing and patient, jittered retry backoff
 * on `429` / `502` / `503` / `504` / `529` provider responses.
 */
export function createRateLimitAwareFetch(
  options: RateLimitFetchOptions = {}
): typeof globalThis.fetch {
  const {
    baseFetch = globalThis.fetch,
    modelKey,
    maxRetries = 5,
    minIntervalMs = 300,
    cooldownIntervalMs = 2_000,
    onRetry,
    random = Math.random,
  } = options;

  return async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);

    await paceModelRequest(modelKey, minIntervalMs, cooldownIntervalMs, signal);

    let attempt = 0;
    try {
      while (true) {
        const res = await baseFetch(input, init);
        if (!RETRYABLE_STATUS_CODES.has(res.status) || attempt >= maxRetries) {
          onRetry?.(null);
          return res;
        }

        if (res.status === 429) {
          markModelRateLimited(modelKey);
        }

        let bodyText = '';
        try {
          bodyText = await res.clone().text();
        } catch {
          // Body inspection is best-effort; fall back to status + headers.
        }

        const hint = parseProviderRetryHint(res.headers, bodyText);
        if (hint === 'non-recoverable') {
          onRetry?.(null);
          return res;
        }

        attempt += 1;
        const delayMs = computeRateLimitBackoffMs({
          attempt,
          statusCode: res.status,
          hintedDelayMs: hint,
          random,
        });
        const reason: AiRateLimitRetryState['reason'] =
          res.status === 429 ? 'rate-limit' : 'overloaded';
        const retryAt = Date.now() + delayMs;

        // Release the discarded error response stream before sleeping.
        res.body?.cancel().catch(() => {});

        onRetry?.({
          attempt,
          maxRetries,
          delayMs,
          retryAt,
          statusCode: res.status,
          reason,
        });

        await abortableSleep(delayMs, signal);

        onRetry?.({
          attempt,
          maxRetries,
          delayMs: 0,
          retryAt,
          statusCode: res.status,
          reason,
        });
      }
    } catch (err) {
      onRetry?.(null);
      throw err;
    }
  };
}
