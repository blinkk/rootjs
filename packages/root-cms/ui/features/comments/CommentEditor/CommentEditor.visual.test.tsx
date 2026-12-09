import '../../../styles/tailwind.out.css';
import '../../../styles/global.css';
import '../../../styles/theme.css';

import {IS_APPLE} from '@lexical/utils';
import {cleanup, render, screen, waitFor} from '@testing-library/preact';
import {userEvent} from '@testing-library/user-event';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {page} from 'vitest/browser';
import {
  extractRichTextMentions,
  RichTextData,
} from '../../../../shared/richtext.js';
import {CommentEditor} from './CommentEditor.js';

vi.mock('../../users/useProjectUsers.js', () => ({
  useProjectUsers: () => ({
    loading: false,
    users: [
      {email: 'alex@example.com', displayName: 'Alex Example'},
      {email: 'blake@example.com', displayName: 'Blake Example'},
      {email: 'casey@example.com'},
    ],
  }),
}));

vi.mock('../../users/useUserProfile.js', () => ({
  useUserProfile: () => ({profile: null, loading: false}),
  useUserProfiles: () => ({profiles: new Map(), loading: false}),
  useAllUserProfiles: () => ({profiles: [], loading: false}),
}));

// Globals are restored after the run so other test files aren't affected.
const originalRootCtx = window.__ROOT_CTX;

beforeAll(() => {
  window.__ROOT_CTX = {
    experiments: {},
    rootConfig: {projectId: 'test-project'},
  } as any;
});

afterAll(() => {
  window.__ROOT_CTX = originalRootCtx;
});

afterEach(() => {
  cleanup();
});

describe('CommentEditor', () => {
  it('autocompletes @mentions of project users', async () => {
    page.viewport(800, 600);
    const user = userEvent.setup();
    let value: RichTextData | null = null;
    render(
      <div style={{padding: '20px'}}>
        <CommentEditor
          variant="minimal"
          placeholder="Comment…"
          onChange={(next) => {
            value = next;
          }}
        />
      </div>
    );

    const editor = document.querySelector<HTMLElement>(
      '.LexicalEditor__editor'
    )!;
    await user.click(editor);
    await user.keyboard('cc @ale');

    const listbox = await screen.findByRole('listbox', {
      name: 'User mention suggestions',
    });
    const options = listbox.querySelectorAll('[role="option"]');
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain('Alex Example');

    await user.keyboard('{Enter}');

    await waitFor(() => {
      const mention = editor.querySelector<HTMLElement>('.MentionNode');
      expect(mention).not.toBeNull();
      expect(mention!.getAttribute('data-mention')).toBe('alex@example.com');
      expect(mention!.textContent).toBe('@Alex Example');
    });
    expect(
      screen.queryByRole('listbox', {name: 'User mention suggestions'})
    ).toBeNull();

    await user.keyboard('please review');
    await waitFor(() => {
      expect(extractRichTextMentions(value)).toEqual(['alex@example.com']);
    });
    const text = (value!.blocks[0] as any).data.text as string;
    expect(text).toContain(
      '<a href="mailto:alex@example.com" data-mention="alex@example.com">@Alex Example</a>'
    );
    expect(text).toContain('please review');
  });

  it('does not open the menu for emails typed inline', async () => {
    const user = userEvent.setup();
    render(<CommentEditor variant="minimal" placeholder="Comment…" />);
    const editor = document.querySelector<HTMLElement>(
      '.LexicalEditor__editor'
    )!;
    await user.click(editor);
    await user.keyboard('mail me@example.com');
    expect(
      screen.queryByRole('listbox', {name: 'User mention suggestions'})
    ).toBeNull();
  });

  it('auto-formats markdown lists, inline styles, and links', async () => {
    const user = userEvent.setup();
    let value: RichTextData | null = null;
    render(
      <CommentEditor
        variant="minimal"
        placeholder="Description…"
        onChange={(next) => {
          value = next;
        }}
      />
    );
    const editor = document.querySelector<HTMLElement>(
      '.LexicalEditor__editor'
    )!;
    await user.click(editor);
    // Double `[` escapes the literal bracket in user-event's keyboard syntax.
    await user.keyboard(
      '- lorem **bold** [[Root.js](https://rootjs.dev){Enter}second item'
    );

    await waitFor(() => {
      const items = editor.querySelectorAll('ul > li');
      expect(items).toHaveLength(2);
      expect(
        items[0].querySelector('strong, .LexicalTheme__textBold')?.textContent
      ).toBe('bold');
      const link = items[0].querySelector('a');
      expect(link?.getAttribute('href')).toBe('https://rootjs.dev');
      expect(link?.textContent).toBe('Root.js');
      expect(items[1].textContent).toBe('second item');
    });

    await waitFor(() => {
      expect(value?.blocks).toEqual([
        {
          type: 'unorderedList',
          data: {
            style: 'unordered',
            items: [
              {
                content:
                  'lorem <b>bold</b> <a href="https://rootjs.dev">Root.js</a>',
              },
              {content: 'second item'},
            ],
          },
        },
      ]);
    });
  });

  it('undoes markdown auto-formatting back to literal text', async () => {
    const user = userEvent.setup();
    const undoKey = IS_APPLE ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}';
    let value: RichTextData | null = null;
    render(
      <CommentEditor
        variant="minimal"
        placeholder="Description…"
        onChange={(next) => {
          value = next;
        }}
      />
    );
    const editor = document.querySelector<HTMLElement>(
      '.LexicalEditor__editor'
    )!;
    await user.click(editor);

    // Typing `- ` converts to a bullet list; undo restores literal `- `.
    await user.keyboard('- ');
    await waitFor(() => {
      expect(editor.querySelector('ul > li')).not.toBeNull();
    });

    await user.keyboard(undoKey);
    await waitFor(() => {
      expect(editor.querySelector('ul')).toBeNull();
      expect(editor.textContent).toBe('- ');
    });

    // Continuing to type after undo keeps plain text instead of re-converting.
    await user.keyboard('lorem ipsum');
    await waitFor(() => {
      expect(editor.querySelector('ul')).toBeNull();
      expect(value?.blocks).toEqual([
        {type: 'paragraph', data: {text: '- lorem ipsum'}},
      ]);
    });
  });
});
