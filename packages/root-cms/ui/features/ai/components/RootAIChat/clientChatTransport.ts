/**
 * A Vercel AI SDK `ChatTransport` that streams **directly from the browser** to
 * the configured model provider, instead of POSTing to a server endpoint and
 * proxying an SSE response back (which did not work on App Engine / Firebase
 * Hosting).
 *
 * `sendMessages` runs `streamText` in the browser and returns its UI message
 * stream straight to `useChat`. Read tools run inside that loop (their
 * `execute` blocks hit Firestore via the web SDK); write tools have no
 * `execute`, so they surface through `useChat`'s `onToolCall` for the approval
 * flow. There is nothing to reconnect to, so `reconnectToStream` returns null.
 *
 * The per-turn system prompt + the selected model's connection config (incl.
 * the API key) come from a non-streaming server "prepare" endpoint via
 * `loadTurnConfig`.
 */
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  type ChatTransport,
  type ToolSet,
  type UIMessage,
  type UIMessageChunk,
} from 'ai';
import {formatAiErrorMessage} from '../../../../../shared/ai/errors.js';
import {
  expandSkillInvocations,
  type SerializedAiSkill,
  type SerializedAiTool,
} from '../../../../../shared/ai/extensions.js';
import {
  resolveLanguageModel,
  withBrowserHeaders,
  type SerializedClientModel,
} from '../../../../../shared/ai/models.js';
import {sanitizeDanglingToolCalls} from '../../../../../shared/ai/prompt-utils.js';
import type {AiRateLimitRetryState} from '../../../../../shared/ai/rate-limit.js';

/** Per-turn config returned by a `prepare` endpoint. */
export interface ClientTurnConfig {
  /** Selected model connection config (provider, model id, API key, headers). */
  model: SerializedClientModel;
  /** Fully assembled system prompt (includes ROOT.md). */
  system: string;
  /** Maximum tool-loop steps before stopping. */
  maxSteps: number;
  /** Custom tools registered by the project or its plugins. */
  tools?: SerializedAiTool[];
  /** Skills the user can invoke with `/<name>`. */
  skills?: SerializedAiSkill[];
}

export interface ClientChatTransportOptions {
  /**
   * Loads the per-turn config (system prompt + model connection config) from
   * the server. Called at the start of every `sendMessages`. Implementations
   * may cache when the inputs (model/mode/doc) have not changed.
   */
  loadTurnConfig: (abortSignal?: AbortSignal) => Promise<ClientTurnConfig>;
  /**
   * Builds the tool set for the turn. Read tools carry a client-side `execute`;
   * write tools are schema-only and surface via `onToolCall`. Return `{}` to
   * disable tools. `model` is provided so callers can honor model capabilities.
   */
  buildTools: (model: SerializedClientModel, turn: ClientTurnConfig) => ToolSet;
  /**
   * Called once the stream finishes with the final message list (used to
   * persist chat history). Errors thrown here are swallowed by the SDK, so
   * handle persistence failures internally.
   */
  onFinish?: (messages: UIMessage[]) => void | Promise<void>;
  /**
   * Optional listener notified while waiting out a provider rate limit (HTTP 429)
   * or overload (503/529) so the UI can display a live retry countdown.
   */
  onRetryStatus?: (state: AiRateLimitRetryState | null) => void;
}

const STALE_TOOL_PAYLOAD_OMITTED =
  '[omitted from older turn to conserve token quota — call frame_get or component_inspect if current markup is needed]';
const MAX_STALE_TOOL_STRING_CHARS = 1_200;

/**
 * Recursively trims multi-kilobyte HTML/CSS/source strings inside a stale tool
 * payload from 2+ user turns ago so iterative chats don't exhaust TPM quotas.
 */
function trimBulkyToolObject(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => trimBulkyToolObject(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        (k === 'html' ||
          k === 'defaultHtml' ||
          k === 'css' ||
          k === 'content') &&
        typeof v === 'string' &&
        v.length > MAX_STALE_TOOL_STRING_CHARS
      ) {
        out[k] = STALE_TOOL_PAYLOAD_OMITTED;
      } else {
        out[k] = trimBulkyToolObject(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Non-destructively compacts bulky tool payloads on messages older than the
 * most recent two user turns before converting history for the model.
 */
export function pruneOlderTurnToolPayloads(messages: UIMessage[]): UIMessage[] {
  const userIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]?.role === 'user') {
      userIndices.push(i);
    }
  }
  // Keep the active user turn and the full preceding user+assistant turn intact.
  if (userIndices.length <= 2) {
    return messages;
  }
  const keepFullFromIndex = userIndices[userIndices.length - 2];
  return messages.map((msg, idx) => {
    if (idx >= keepFullFromIndex || msg.role !== 'assistant') {
      return msg;
    }
    const parts = (msg.parts || []) as any[];
    let mutated = false;
    const nextParts = parts.map((part) => {
      if (!part || typeof part !== 'object') {
        return part;
      }
      const isTool =
        (typeof part.type === 'string' && part.type.startsWith('tool-')) ||
        part.type === 'dynamic-tool';
      if (!isTool) {
        return part;
      }
      mutated = true;
      return {
        ...part,
        ...(part.input ? {input: trimBulkyToolObject(part.input)} : {}),
        ...(part.output ? {output: trimBulkyToolObject(part.output)} : {}),
      };
    });
    return mutated ? {...msg, parts: nextParts} : msg;
  });
}

/**
 * Returns whether a persisted `reasoning` part carries the cryptographic
 * signature required by `model` to replay it on subsequent turns. Unsigned
 * reasoning blocks (e.g. from a turn stopped mid-thought, or from another
 * provider before switching models) must be stripped before conversion.
 */
function hasCompatibleReasoningMetadata(
  part: any,
  model: SerializedClientModel
): boolean {
  if (!model.capabilities.reasoning) {
    return false;
  }
  const meta = part?.providerMetadata;
  if (model.provider === 'anthropic') {
    return Boolean(meta?.anthropic?.signature || meta?.anthropic?.redactedData);
  }
  if (model.provider === 'google' || model.provider === 'google-vertex') {
    return Boolean(meta?.google?.thoughtSignature);
  }
  return Boolean(part?.text);
}

/**
 * Strips incompatible or unsigned `reasoning` parts before handing history to
 * the model, and marks assistant turns that were stopped mid-thought before
 * producing any text or tool call so the model does not merge a cancelled user
 * prompt into the next turn.
 */
export function sanitizeReasoningForModel(
  messages: UIMessage[],
  model: SerializedClientModel
): UIMessage[] {
  let changed = false;
  const next = messages.map((msg) => {
    if (msg.role !== 'assistant' || !Array.isArray(msg.parts)) {
      return msg;
    }
    const parts = msg.parts as any[];
    const hadParts = parts.length > 0;
    let filteredChanged = false;
    const filtered = parts.filter((part) => {
      if (part?.type !== 'reasoning') {
        return true;
      }
      const keep = hasCompatibleReasoningMetadata(part, model);
      if (!keep) {
        filteredChanged = true;
      }
      return keep;
    });
    const hasSubstantiveOutput = filtered.some(
      (part) =>
        (part?.type === 'text' && Boolean(part.text?.trim())) ||
        part?.type === 'file' ||
        (typeof part?.type === 'string' && part.type.startsWith('tool-')) ||
        part?.type === 'dynamic-tool'
    );
    if (hadParts && !hasSubstantiveOutput) {
      changed = true;
      return {
        ...msg,
        parts: [
          ...filtered,
          {type: 'text', text: '[Response stopped by user.]'},
        ],
      } as UIMessage;
    }
    if (!filteredChanged) {
      return msg;
    }
    changed = true;
    return {...msg, parts: filtered};
  });
  return changed ? next : messages;
}

/**
 * Builds provider-specific streaming options so reasoning summaries and Vertex
 * function-call arguments stream incrementally instead of buffering silently.
 */
function buildProviderOptions(
  model: SerializedClientModel
): Record<string, Record<string, any>> | undefined {
  if (model.provider !== 'google' && model.provider !== 'google-vertex') {
    return undefined;
  }
  const modelName = (model.modelId || model.id).split('/').pop() || '';
  const isVertexGemini3Plus =
    model.provider === 'google-vertex' && /^gemini-[3-9]/i.test(modelName);
  const googleOptions: Record<string, unknown> = {};
  if (model.capabilities.reasoning) {
    googleOptions.thinkingConfig = {includeThoughts: true};
  }
  if (isVertexGemini3Plus) {
    googleOptions.streamFunctionCallArguments = true;
  }
  return Object.keys(googleOptions).length > 0
    ? {google: googleOptions}
    : undefined;
}

/**
 * Creates a `ChatTransport` that streams from the browser via `streamText`.
 */
export function createClientChatTransport(
  options: ClientChatTransportOptions
): ChatTransport<UIMessage> {
  return {
    async sendMessages({
      messages,
      abortSignal,
    }): Promise<ReadableStream<UIMessageChunk>> {
      options.onRetryStatus?.(null);
      const turn = await options.loadTurnConfig(abortSignal);
      const tools = options.buildTools(turn.model, turn);
      const languageModel = await resolveLanguageModel(
        withBrowserHeaders(turn.model),
        {onRetry: options.onRetryStatus}
      );

      // Heal any tool calls left unresolved by an abandoned turn (e.g. the
      // user closed the chat mid-approval) so every `tool_use` keeps a
      // matching `tool_result` when the history is converted for the model.
      // `/skill` invocations are expanded into the skill's instructions for
      // the model only, so the transcript keeps what the user typed.
      const sanitized = sanitizeReasoningForModel(
        pruneOlderTurnToolPayloads(
          expandSkillInvocations(
            sanitizeDanglingToolCalls(messages),
            turn.skills
          )
        ),
        turn.model
      );
      const modelMessages = await convertToModelMessages(sanitized, {tools});
      const providerOptions = buildProviderOptions(turn.model);

      const result = streamText({
        model: languageModel,
        instructions: turn.system,
        messages: modelMessages,
        tools,
        // `createRateLimitAwareFetch` handles 429/5xx retries with jitter,
        // `RetryInfo` parsing, and live UI countdowns.
        maxRetries: 0,
        ...(turn.model.capabilities.reasoning ? {reasoning: 'medium'} : {}),
        ...(providerOptions ? {providerOptions} : {}),
        timeout: {
          firstChunkMs: 180_000,
          chunkMs: 60_000,
          stepMs: 360_000,
        },
        stopWhen: stepCountIs(turn.maxSteps),
        abortSignal,
      });

      return result.toUIMessageStream({
        sendReasoning: turn.model.capabilities.reasoning,
        originalMessages: messages,
        // The SDK masks stream errors as "An error occurred." by default to
        // avoid leaking server details. Everything here already runs in the
        // browser, so surface the provider's message (e.g. "high demand")
        // instead and let the user decide whether to retry.
        onError: (err) => {
          options.onRetryStatus?.(null);
          console.error('Root AI request failed:', err);
          return formatAiErrorMessage(err);
        },
        onFinish: ({messages: finalMessages}) => {
          options.onRetryStatus?.(null);
          if (options.onFinish) {
            void options.onFinish(finalMessages);
          }
        },
      });
    },

    // Client-side streaming has no resumable server stream to reconnect to.
    async reconnectToStream(): Promise<ReadableStream<UIMessageChunk> | null> {
      return null;
    },
  };
}
