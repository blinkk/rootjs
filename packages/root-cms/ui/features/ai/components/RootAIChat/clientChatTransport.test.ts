import type {UIMessage} from 'ai';
import {describe, expect, it} from 'vitest';
import type {SerializedClientModel} from '../../../../../shared/ai/models.js';
import {
  pruneOlderTurnToolPayloads,
  sanitizeReasoningForModel,
} from './clientChatTransport.js';

function makeModel(
  overrides: Partial<SerializedClientModel> = {}
): SerializedClientModel {
  return {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    provider: 'anthropic',
    modelId: 'claude-opus-5-5',
    capabilities: {tools: true, reasoning: true, attachments: true},
    ...overrides,
  };
}

describe('sanitizeReasoningForModel', () => {
  it('keeps signed reasoning parts for the matching provider', () => {
    const messages: UIMessage[] = [
      {id: 'u1', role: 'user', parts: [{type: 'text', text: 'Hello'}]},
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'reasoning',
            text: 'Signed thought',
            providerMetadata: {anthropic: {signature: 'sig_1'}},
          } as any,
          {type: 'text', text: 'Hi!'},
        ],
      },
    ];
    const sanitized = sanitizeReasoningForModel(messages, makeModel());
    expect(sanitized).toBe(messages);
  });

  it('strips unsigned reasoning from a mid-thought stop and appends a stop marker', () => {
    const messages: UIMessage[] = [
      {
        id: 'u1',
        role: 'user',
        parts: [{type: 'text', text: 'Write 5 paragraphs'}],
      },
      {
        id: 'a1',
        role: 'assistant',
        parts: [{type: 'reasoning', text: 'Partial thought...'} as any],
      },
      {
        id: 'u2',
        role: 'user',
        parts: [{type: 'text', text: 'Just 1 sentence instead'}],
      },
    ];
    const sanitized = sanitizeReasoningForModel(messages, makeModel());
    expect(sanitized[1]?.parts).toEqual([
      {type: 'text', text: '[Response stopped by user.]'},
    ]);
  });

  it('strips foreign-provider reasoning signatures when switching to a fallback model', () => {
    const messages: UIMessage[] = [
      {id: 'u1', role: 'user', parts: [{type: 'text', text: 'Hello'}]},
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'reasoning',
            text: 'Anthropic thought',
            providerMetadata: {anthropic: {signature: 'sig_1'}},
          } as any,
          {type: 'text', text: 'Answer from Claude'},
        ],
      },
    ];
    const geminiModel = makeModel({
      id: 'gemini-3-pro',
      provider: 'google-vertex',
      modelId: 'gemini-3-pro',
    });
    const sanitized = sanitizeReasoningForModel(messages, geminiModel);
    expect(sanitized[1]?.parts).toEqual([
      {type: 'text', text: 'Answer from Claude'},
    ]);
  });
});

describe('pruneOlderTurnToolPayloads', () => {
  it('compacts bulky HTML in tool parts from 2+ user turns ago while keeping recent turns intact', () => {
    const longHtml = `<section>${'x'.repeat(2_000)}</section>`;
    const messages: UIMessage[] = [
      {id: 'u1', role: 'user', parts: [{type: 'text', text: 'Turn 1'}]},
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-frame_get',
            toolCallId: 'tc1',
            state: 'output-available',
            input: {},
            output: {frame: {blocks: [{key: 'hero', html: longHtml}]}},
          } as any,
          {type: 'text', text: 'Done 1'},
        ],
      },
      {id: 'u2', role: 'user', parts: [{type: 'text', text: 'Turn 2'}]},
      {
        id: 'a2',
        role: 'assistant',
        parts: [
          {
            type: 'tool-frame_get',
            toolCallId: 'tc2',
            state: 'output-available',
            input: {},
            output: {frame: {blocks: [{key: 'hero', html: longHtml}]}},
          } as any,
          {type: 'text', text: 'Done 2'},
        ],
      },
      {id: 'u3', role: 'user', parts: [{type: 'text', text: 'Turn 3'}]},
    ];
    const pruned = pruneOlderTurnToolPayloads(messages);
    const oldHtml = ((pruned[1]?.parts[0] as any)?.output?.frame?.blocks?.[0]
      ?.html ?? '') as string;
    const recentHtml = ((pruned[3]?.parts[0] as any)?.output?.frame?.blocks?.[0]
      ?.html ?? '') as string;
    expect(oldHtml).toContain('omitted from older turn');
    expect(recentHtml).toBe(longHtml);
  });
});
