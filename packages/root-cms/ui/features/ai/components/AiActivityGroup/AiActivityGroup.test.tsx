import {cleanup, fireEvent, render} from '@testing-library/preact';
import {afterEach, describe, expect, it} from 'vitest';
import {AiActivityGroup, segmentAssistantParts} from './AiActivityGroup.js';

describe('AiActivityGroup', () => {
  afterEach(() => {
    cleanup();
  });

  it('groups consecutive reasoning, step-start, and tool parts into one activity segment', () => {
    const segments = segmentAssistantParts([
      {type: 'step-start'},
      {type: 'reasoning', text: 'Checking docs list'},
      {
        type: 'tool-docs_list',
        toolCallId: 't1',
        state: 'output-available',
        input: {collectionId: 'Docs'},
        output: {docs: []},
      },
      {type: 'step-start'},
      {type: 'reasoning', text: 'Reading schemas doc'},
      {
        type: 'tool-doc_get',
        toolCallId: 't2',
        state: 'output-available',
        input: {docId: 'Docs/cms'},
        output: {},
      },
      {type: 'step-start'},
      {type: 'reasoning', text: 'Drafting response'},
      {type: 'text', text: 'Updated the CTA link.'},
    ]);

    expect(segments).toHaveLength(2);
    expect(segments[0]?.kind).toBe('activity');
    expect(segments[1]?.kind).toBe('part');
  });

  it('hoists pending approval tool calls out of the collapsed activity group', () => {
    const segments = segmentAssistantParts(
      [
        {type: 'reasoning', text: 'Planning update'},
        {
          type: 'tool-doc_updateField',
          toolCallId: 'approve-1',
          state: 'input-available',
          input: {path: 'meta.title'},
        },
      ],
      {
        shouldHoistToolPart: (part) => part.toolCallId === 'approve-1',
      }
    );

    expect(segments).toHaveLength(2);
    expect(segments[0]?.kind).toBe('activity');
    expect(segments[1]?.kind).toBe('part');
  });

  it('shows a single live focus line mid-turn and collapses into one summary line when done', () => {
    const parts = [
      {type: 'reasoning', text: 'First thought', state: 'done'},
      {
        type: 'tool-docs_list',
        toolCallId: 't1',
        state: 'output-available',
        input: {collectionId: 'Docs'},
        output: {},
      },
      {
        type: 'tool-doc_get',
        toolCallId: 't2',
        state: 'input-available',
        input: {docId: 'Docs/cms'},
      },
    ];

    const live = render(
      <AiActivityGroup parts={parts} isActive elapsed="5s" />
    );
    expect(live.getByText('Reading Docs/cms…')).not.toBeNull();
    expect(live.getByText('1 step')).not.toBeNull();
    expect(live.getByText('5s')).not.toBeNull();
    live.unmount();

    const completedParts = [
      parts[0],
      parts[1],
      {type: 'reasoning', text: 'Second thought', state: 'done'},
      {
        ...parts[2],
        state: 'output-available',
        output: {id: 'Docs/cms'},
      },
    ];
    const settled = render(
      <AiActivityGroup
        parts={completedParts}
        isActive={false}
        inspectableTools
      />
    );

    expect(
      settled.getByText('Thought · Listed Docs, Read Docs/cms')
    ).not.toBeNull();
    expect(settled.getByText('2 steps')).not.toBeNull();

    // Expand the timeline on click to reveal thoughts and individual tool rows.
    fireEvent.click(
      settled.getByRole('button', {
        name: /Thought · Listed Docs, Read Docs\/cms/i,
      })
    );
    expect(settled.getByText('First thought')).not.toBeNull();
    expect(settled.getByText('Second thought')).not.toBeNull();
    expect(settled.getByText('Listed Docs')).not.toBeNull();
    expect(settled.getByText('Read Docs/cms')).not.toBeNull();
  });
});
