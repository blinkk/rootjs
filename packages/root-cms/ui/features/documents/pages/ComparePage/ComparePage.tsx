import {IconRobot} from '@tabler/icons-preact';
import {useCallback, useEffect, useMemo, useState} from 'preact/hooks';
import {useLocation} from 'preact-iso';
import {Layout} from '../../../../app/layout/Layout.js';
import {lazyComponent} from '../../../../app/lazy-component.js';
import {Text} from '../../../../components/Text/Text.js';
import {usePageTitle} from '../../../../hooks/usePageTitle.js';
import {useQueryParam} from '../../../../hooks/useQueryParam.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {notifyErrors} from '../../../../utils/notifications.js';
import {withTimeout} from '../../../../utils/with-timeout.js';
import {testAiEnabled} from '../../../ai/ai.js';
import type {RootAIChatPrompt} from '../../../ai/components/RootAIChat/RootAIChat.js';
import {DocsDiffViewer} from '../../components/DocsDiffViewer/DocsDiffViewer.js';
import {
  type ComputedDocDiff,
  type DocDiffView,
  type DocVersionId,
  loadDocPairDiff,
  loadPublishedToDraftDiffs,
} from '../../doc-diff.js';

/** The AI SDKs are large, so they load when the panel first opens. */
const RootAIChat = lazyComponent(() =>
  import('../../../ai/components/RootAIChat/RootAIChat.js').then(
    (m) => m.RootAIChat
  )
);

const SUGGESTED_PROMPTS = [
  'Summarize these changes',
  'Are there any unintentional or risky changes?',
];

/**
 * Full-page document comparison view (`/cms/compare`).
 *
 * Supports comparing any two versions via `?left=<doc>@<ver>&right=<doc>@<ver>`
 * as well as multi-doc published-to-draft comparisons via
 * `?docs=<doc1>,<doc2>`. Syncs the active diff view (`?view=changes|visual|json`)
 * and selected doc (`?doc=<docId>`) with URL query parameters, and opens a
 * Root AI side panel when the user requests an AI summary.
 */
export function ComparePage() {
  const {query} = useLocation();
  const [viewParam, setViewParam] = useQueryParam<string>('view', '', {
    replace: true,
  });
  const [selectedDocParam, setSelectedDocParam] = useQueryParam<string>(
    'doc',
    '',
    {replace: true}
  );

  const aiEnabled = testAiEnabled();
  const [aiVisible, setAiVisible] = useState(false);
  const [aiPrompt, setAiPrompt] = useState<RootAIChatPrompt | undefined>();

  const closeAi = useCallback(() => {
    setAiPrompt(undefined);
    setAiVisible(false);
  }, []);

  const docsParam = useMemo(() => {
    const raw = String(query.docs || '').trim();
    if (!raw) {
      return [];
    }
    return Array.from(
      new Set(
        raw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      )
    );
  }, [query.docs]);

  const leftVersionId = useMemo(
    () => parseParam(String(query.left || '')),
    [query.left]
  );
  const rightVersionId = useMemo(
    () => parseParam(String(query.right || '')),
    [query.right]
  );

  const isMultiDocsMode = docsParam.length > 0;
  const isPairMode = Boolean(
    !isMultiDocsMode && leftVersionId && rightVersionId
  );
  const validParams = isMultiDocsMode || isPairMode;

  const pageTitle = useMemo(() => {
    if (isMultiDocsMode) {
      return docsParam.length === 1
        ? `Compare: ${docsParam[0]}`
        : `Compare (${docsParam.length} docs)`;
    }
    if (leftVersionId) {
      return `Compare: ${leftVersionId.docId}`;
    }
    return 'Compare';
  }, [isMultiDocsMode, docsParam, leftVersionId]);
  usePageTitle(pageTitle);

  const controlledView: DocDiffView | undefined =
    viewParam === 'changes' || viewParam === 'visual' || viewParam === 'json'
      ? viewParam
      : undefined;

  const [loading, setLoading] = useState<boolean>(validParams);
  const [diffs, setDiffs] = useState<ComputedDocDiff[]>([]);

  const loadKey = isMultiDocsMode
    ? `docs:${docsParam.join(',')}`
    : isPairMode
      ? `pair:${leftVersionId!.docId}@${leftVersionId!.versionId}->${rightVersionId!.docId}@${rightVersionId!.versionId}`
      : '';

  useEffect(() => {
    if (!validParams || !loadKey) {
      setDiffs([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    async function load() {
      setLoading(true);
      await notifyErrors(async () => {
        if (isMultiDocsMode) {
          const loaded = await withTimeout(
            loadPublishedToDraftDiffs(docsParam),
            undefined,
            'loading document diffs'
          );
          if (!cancelled) {
            setDiffs(loaded);
          }
        } else if (leftVersionId && rightVersionId) {
          const loaded = await withTimeout(
            loadDocPairDiff(leftVersionId, rightVersionId),
            undefined,
            'loading doc versions'
          );
          if (!cancelled) {
            setDiffs([loaded]);
          }
        }
      });
      if (!cancelled) {
        setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [validParams, loadKey]);

  const beforeVersion = isMultiDocsMode
    ? 'published'
    : String(leftVersionId?.versionId || 'published');
  const afterVersion = isMultiDocsMode
    ? 'draft'
    : String(rightVersionId?.versionId || 'draft');

  const singleDocContext = useMemo(() => {
    if (diffs.length !== 1) {
      return undefined;
    }
    const only = diffs[0];
    if (only.rightDocId && only.rightDocId !== only.docId) {
      return undefined;
    }
    return {docId: only.docId};
  }, [diffs]);

  const summarizeQuery = useMemo(() => {
    if (isMultiDocsMode && docsParam.length > 1) {
      return (
        'Summarize the changes between the "published" and "draft" versions ' +
        `of these docs (${docsParam.join(', ')}) as a short bulleted list, ` +
        'grouped by doc. Point out anything that looks unintentional.'
      );
    }
    const leftDoc = isMultiDocsMode
      ? docsParam[0] || ''
      : leftVersionId?.docId || '';
    const rightDoc = isMultiDocsMode
      ? docsParam[0] || ''
      : rightVersionId?.docId || '';
    if (leftDoc && rightDoc && leftDoc !== rightDoc) {
      return (
        `Summarize the differences between "${leftDoc}" (version ` +
        `"${beforeVersion}") and "${rightDoc}" (version "${afterVersion}") ` +
        'as a short bulleted list.'
      );
    }
    return (
      `Summarize the changes to "${leftDoc}" between version ` +
      `"${beforeVersion}" (before) and version "${afterVersion}" (after) as ` +
      'a short bulleted list. Point out anything that looks unintentional.'
    );
  }, [
    isMultiDocsMode,
    docsParam,
    leftVersionId,
    rightVersionId,
    beforeVersion,
    afterVersion,
  ]);

  function handleSummarize() {
    setAiPrompt({id: Date.now(), text: summarizeQuery});
    setAiVisible(true);
  }

  const numChanged = diffs.filter((doc) => doc.status !== 'unchanged').length;
  const isSidebarLayout = diffs.length > 1;
  const summary = isSidebarLayout ? (
    <Text size="body-sm" color="gray">
      {numChanged} of {diffs.length} docs changed, comparing{' '}
      <b>{beforeVersion}</b> to <b>{afterVersion}</b>.
    </Text>
  ) : undefined;

  const actions = aiEnabled ? (
    <Button
      className="ComparePage__aiSummary"
      size={isSidebarLayout ? 'xs' : 'sm'}
      icon={<IconRobot />}
      onClick={handleSummarize}
    >
      AI summary
    </Button>
  ) : undefined;

  return (
    <Layout>
      {/* Only the compare view and the AI panel scroll, not the outer layout. */}
      <div className="ComparePage__layout relative flex overflow-hidden">
        <div className="ComparePage min-w-0 flex-1 overflow-auto bg-page p-page">
          {!validParams ? (
            <div className="ComparePage__error text-base text-muted">
              Invalid params, double check query params.
            </div>
          ) : loading ? (
            <div className="ComparePage__loading py-8">
              <Spinner size="lg" className="text-muted" />
            </div>
          ) : (
            <DocsDiffViewer
              className="ComparePage__viewer"
              docs={diffs}
              beforeVersion={beforeVersion}
              afterVersion={afterVersion}
              summary={summary}
              actions={actions}
              selectedDocId={isSidebarLayout ? selectedDocParam : undefined}
              onSelectedDocIdChange={
                isSidebarLayout ? setSelectedDocParam : undefined
              }
              view={controlledView}
              onViewChange={(next) => setViewParam(next)}
              deferVisualLoad={isSidebarLayout && controlledView !== 'visual'}
            />
          )}
        </div>
        {aiEnabled && aiVisible && (
          <div className="ComparePage__ai overflow-hidden bg-surface max-md:absolute max-md:inset-0 max-md:z-(--cms-z-sticky) md:w-105 md:shrink-0 md:border-0 md:border-l md:border-solid md:border-border">
            <RootAIChat
              variant="panel"
              docContext={singleDocContext}
              prompt={aiPrompt}
              suggestedPrompts={SUGGESTED_PROMPTS}
              onClose={closeAi}
            />
          </div>
        )}
      </div>
    </Layout>
  );
}

function parseParam(value: string): DocVersionId | null {
  const [docId, versionId] = String(value).split('@');
  if (docId && versionId) {
    return {docId, versionId};
  }
  return null;
}
