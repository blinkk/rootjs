import {type ComponentChildren} from 'preact';
import {useCallback, useState} from 'preact/hooks';
import {Heading} from '../../../../components/Heading/Heading.js';
import {Surface} from '../../../../components/Surface/Surface.js';
import {Text} from '../../../../components/Text/Text.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {cn} from '../../../../utils/classes.js';
import {
  type ComputedDocDiff,
  DOC_DIFF_STATUS_LABELS,
  type DocDiffStatus,
  type DocDiffView,
} from '../../doc-diff.js';
import {DocDiffViewer} from '../DocDiffViewer/DocDiffViewer.js';

/** Colors for each document diff status badge. */
const STATUS_CLASSES: Record<DocDiffStatus, string> = {
  added: 'bg-success-soft text-success',
  removed: 'bg-danger-soft text-danger',
  modified: 'bg-warning-soft text-warning',
  unchanged: 'bg-chip text-muted',
  missing: 'bg-danger-soft text-danger',
};

export interface DocsDiffViewerProps {
  className?: string;
  /** Precomputed document diffs to display. */
  docs: ComputedDocDiff[];
  /** Version ID or label for the left (before) side, e.g. `"published"`. */
  beforeVersion: string;
  /** Version ID or label for the right (after) side, e.g. `"draft"`. */
  afterVersion: string;
  /** Optional summary text rendered above the diff surface. */
  summary?: ComponentChildren;
  /** Optional action buttons (e.g. AI summary) rendered in the top header row. */
  actions?: ComponentChildren;
  /** Message rendered when `docs` is empty. */
  emptyMessage?: string;
  /** Always render the left doc-picker sidebar even for a single doc. */
  alwaysShowDocList?: boolean;
  /** Controlled selected doc ID. */
  selectedDocId?: string;
  /** Called when the user selects a doc in the sidebar. */
  onSelectedDocIdChange?: (docId: string) => void;
  /** Controlled diff tab (`changes` | `visual` | `json`). */
  view?: DocDiffView;
  /** Called when the user switches the diff tab (`changes` | `visual` | `json`). */
  onViewChange?: (view: DocDiffView) => void;
  /** Initial diff tab override when `view` is uncontrolled. */
  initialView?: DocDiffView;
  /** Defers visual diff iframe capture until requested. */
  deferVisualLoad?: boolean;
}

/**
 * Shared diff viewer surface used for both single-doc comparisons
 * (`/cms/compare`) and multi-doc release comparisons (`ReleasePage`).
 *
 * Renders a single outer `<Surface>` with flush internal dividers so there are
 * no nested bordered containers.
 */
export function DocsDiffViewer(props: DocsDiffViewerProps) {
  const {docs} = props;
  const [uncontrolledDocId, setUncontrolledDocId] = useState<string>('');
  const activeDocId = props.selectedDocId ?? uncontrolledDocId;

  const handleSelectDoc = useCallback(
    (docId: string) => {
      if (props.selectedDocId === undefined) {
        setUncontrolledDocId(docId);
      }
      props.onSelectedDocIdChange?.(docId);
    },
    [props.selectedDocId, props.onSelectedDocIdChange]
  );

  if (docs.length === 0) {
    return (
      <Text size="body-sm" color="gray">
        {props.emptyMessage || 'No documents to compare.'}
      </Text>
    );
  }

  const selected =
    docs.find((doc) => doc.docId === activeDocId) ||
    docs.find((doc) => doc.status !== 'unchanged') ||
    docs[0];

  const showSidebar = Boolean(props.alwaysShowDocList || docs.length > 1);
  const rightDocId = selected.rightDocId || selected.docId;
  const headingTitle =
    rightDocId !== selected.docId
      ? `${selected.docId} → ${rightDocId}`
      : selected.docId;

  return (
    <div className={cn('DocsDiffViewer flex flex-col gap-4', props.className)}>
      {showSidebar ? (
        (props.summary || props.actions) && (
          <div className="DocsDiffViewer__toolbar flex flex-wrap items-center justify-between gap-3">
            {props.summary && (
              <div className="DocsDiffViewer__summary">{props.summary}</div>
            )}
            {props.actions && (
              <div className="DocsDiffViewer__actions ml-auto flex flex-wrap items-center gap-2">
                {props.actions}
              </div>
            )}
          </div>
        )
      ) : (
        <div className="DocsDiffViewer__pageHeader flex flex-wrap items-center gap-2.5">
          <Heading size="h2" className="min-w-0 wrap-anywhere">
            {headingTitle}
          </Heading>
          <DocDiffStatusPill status={selected.status} />
          <div className="DocsDiffViewer__actions ml-auto flex flex-wrap items-center gap-2">
            {props.actions}
            <Button
              className="DocsDiffViewer__openDoc"
              size="sm"
              href={`/cms/content/${rightDocId}`}
            >
              Open doc
            </Button>
          </div>
        </div>
      )}

      <Surface className="DocsDiffViewer__panes flex min-h-100 flex-col md:flex-row">
        {showSidebar && (
          <div
            className="DocsDiffViewer__list max-h-60 shrink-0 overflow-y-auto border-0 border-b border-solid border-border py-2 md:max-h-none md:w-70 md:border-b-0 md:border-r"
            role="listbox"
            aria-label="Docs"
          >
            {docs.map((doc) => (
              <button
                key={doc.docId}
                type="button"
                role="option"
                aria-selected={doc === selected}
                className="DocsDiffViewer__item m-0 flex w-full cursor-pointer appearance-none flex-col gap-1 border-0 bg-transparent px-4 py-2.5 text-left font-sans text-fg hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus aria-selected:bg-surface-active"
                onClick={() => handleSelectDoc(doc.docId)}
              >
                <div className="DocsDiffViewer__itemDocId text-sm font-semibold wrap-anywhere">
                  {doc.docId}
                </div>
                <div className="DocsDiffViewer__itemMeta flex items-center gap-2 text-sm text-muted">
                  <DocDiffStatusPill status={doc.status} />
                  {doc.status === 'modified' && doc.changes.length > 0 && (
                    <span>
                      {doc.changes.length === 1
                        ? '1 change'
                        : `${doc.changes.length} changes`}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}

        <div className="DocsDiffViewer__diffPane flex min-w-0 flex-1 flex-col">
          {selected && (
            <>
              {showSidebar && (
                <div className="DocsDiffViewer__diffHeader flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
                  <Heading size="h3" className="min-w-0 wrap-anywhere">
                    {headingTitle}
                  </Heading>
                  <Button
                    className="DocsDiffViewer__openDoc ml-auto"
                    size="xs"
                    href={`/cms/content/${rightDocId}`}
                  >
                    Open doc
                  </Button>
                </div>
              )}
              <DocDiffViewer
                key={`${selected.docId}:${rightDocId}:${props.beforeVersion}:${props.afterVersion}`}
                left={{
                  docId: selected.docId,
                  versionId: props.beforeVersion,
                }}
                right={{
                  docId: rightDocId,
                  versionId: props.afterVersion,
                }}
                diff={selected}
                view={props.view}
                onViewChange={props.onViewChange}
                initialView={props.initialView}
                deferVisualLoad={props.deferVisualLoad}
              />
            </>
          )}
        </div>
      </Surface>
    </div>
  );
}

/** Pill badge displaying a document's diff status (`New`, `Modified`, etc.). */
export function DocDiffStatusPill(props: {status: DocDiffStatus}) {
  return (
    <span
      className={cn(
        'DocsDiffViewer__status',
        `DocsDiffViewer__status--${props.status}`,
        'rounded-sm px-1.5 py-px text-xs font-semibold',
        STATUS_CLASSES[props.status]
      )}
    >
      {DOC_DIFF_STATUS_LABELS[props.status]}
    </span>
  );
}
