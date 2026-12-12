import {IconCircleCheckFilled} from '@tabler/icons-preact';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {isValidVersionId} from '../../../../../shared/snapshots.js';
import {lazyComponent} from '../../../../app/lazy-component.js';
import {JsDiff} from '../../../../components/JsDiff/JsDiff.js';
import {useLocalStorage} from '../../../../hooks/useLocalStorage.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {SegmentedControl} from '../../../../primitives/SegmentedControl/SegmentedControl.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {cn} from '../../../../utils/classes.js';
import {notifyErrors} from '../../../../utils/notifications.js';
import {withTimeout} from '../../../../utils/with-timeout.js';
import {testCollectionSupportsSnapshots} from '../../../snapshots/snapshots-utils.js';
import {toMillis} from '../../doc-changes.js';
import {
  type ComputedDocDiff,
  type DocDiffView,
  type DocVersionId,
  type LocalesDiff,
  buildCompareUrl,
  loadDocPairDiff,
} from '../../doc-diff.js';
import {type CMSDoc} from '../../doc.js';
import {DocChanges} from '../DocChanges/DocChanges.js';

export type {DocDiffView, DocVersionId} from '../../doc-diff.js';

const VisualDiffViewer = lazyComponent(() =>
  import('../../../snapshots/components/VisualDiffViewer/VisualDiffViewer.js').then(
    (m) => m.VisualDiffViewer
  )
);

const VIEW_STORAGE_KEY = 'root::DocDiffViewer::view';

const NO_FIELD_CHANGES_CLASSES =
  'DocDiffViewer__noFieldChanges px-4 py-3 font-sans text-sm text-muted';

export interface DocDiffViewerProps {
  className?: string;
  /**
   * Classes for the diff area (`DocDiffViewer__diff`), which reserves 280px
   * by default; e.g. `min-h-0` to size it to its content.
   */
  diffClassName?: string;
  left: DocVersionId;
  right: DocVersionId;
  /** Whether to show the "expand" button which opens diff in a new tab. */
  showExpandButton?: boolean;
  /**
   * Precomputed diff for `(left, right)`. When set, skips fetching docs and
   * schemas and renders immediately.
   */
  diff?: ComputedDocDiff;
  /**
   * Preloaded versions of the docs to compare. When set (and `diff` is not),
   * the versions aren't fetched from Firestore.
   */
  docs?: {left: CMSDoc | null; right: CMSDoc | null};
  /** Controlled diff view (`changes` | `visual` | `json`). */
  view?: DocDiffView;
  /** Called when the user switches the diff view tab. */
  onViewChange?: (view: DocDiffView) => void;
  /**
   * Overrides the persisted view for this instance (e.g. from `?view=visual`);
   * users can still switch tabs locally when `view` is uncontrolled.
   */
  initialView?: DocDiffView;
  /**
   * Defers visual diff iframe capture when `visual` was restored passively
   * (e.g. from `localStorage` on multi-doc `ReleasePage`). Explicitly clicking
   * the `Visual` tab bypasses deferral.
   */
  deferVisualLoad?: boolean;
}

export function DocDiffViewer(props: DocDiffViewerProps) {
  const {left, right} = props;
  const [loading, setLoading] = useState(!props.diff);
  const [fetchedDiff, setFetchedDiff] = useState<ComputedDocDiff | null>(null);
  // The user's last choice of view is remembered across sessions.
  const [storedView, setStoredView] = useLocalStorage<DocDiffView>(
    VIEW_STORAGE_KEY,
    'changes'
  );
  const [localView, setLocalView] = useState<DocDiffView | undefined>(
    props.initialView
  );
  const [userClickedVisual, setUserClickedVisual] = useState(false);

  useEffect(() => {
    if (props.initialView) {
      setLocalView(props.initialView);
    }
  }, [props.initialView]);

  const leftCol = left.docId.split('/')[0];
  const rightCol = right.docId.split('/')[0];
  const canShowVisual =
    testCollectionSupportsSnapshots(leftCol) &&
    testCollectionSupportsSnapshots(rightCol) &&
    isValidVersionId(String(left.versionId)) &&
    isValidVersionId(String(right.versionId));

  const rawView: DocDiffView =
    props.view ??
    (props.initialView ? localView || props.initialView : storedView);
  const activeView: DocDiffView =
    rawView === 'json'
      ? 'json'
      : rawView === 'visual' && canShowVisual
        ? 'visual'
        : 'changes';
  const [hasOpenedVisual, setHasOpenedVisual] = useState(
    activeView === 'visual'
  );

  useEffect(() => {
    if (activeView === 'visual' && canShowVisual) {
      setHasOpenedVisual(true);
    }
  }, [activeView, canShowVisual]);

  useEffect(() => {
    if (props.diff) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    async function load() {
      setLoading(true);
      await notifyErrors(async () => {
        const computed = await withTimeout(
          loadDocPairDiff(left, right, props.docs),
          undefined,
          'loading doc versions'
        );
        if (!cancelled) {
          setFetchedDiff(computed);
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
  }, [
    left.docId,
    left.versionId,
    right.docId,
    right.versionId,
    props.docs,
    props.diff,
  ]);

  const resolvedDiff = props.diff ?? fetchedDiff;
  const leftDoc = resolvedDiff?.before ?? null;
  const rightDoc = resolvedDiff?.after ?? null;
  const leftData = resolvedDiff?.beforeJson ?? '{}';
  const rightData = resolvedDiff?.afterJson ?? '{}';
  const fieldsIdentical = resolvedDiff ? !resolvedDiff.fieldsChanged : true;
  const localesDiff = resolvedDiff?.locales ?? null;
  const changes = resolvedDiff?.changes ?? [];
  const isIdentical =
    !loading && Boolean(resolvedDiff && resolvedDiff.status === 'unchanged');

  const resolvedLocales = useMemo(() => {
    const locales = new Set<string>();
    for (const locale of leftDoc?.sys?.locales || []) {
      locales.add(locale);
    }
    for (const locale of rightDoc?.sys?.locales || []) {
      locales.add(locale);
    }
    return [...locales];
  }, [leftDoc?.sys?.locales, rightDoc?.sys?.locales]);

  const visualCacheVersion = [
    toMillis(leftDoc?.sys?.modifiedAt),
    toMillis(leftDoc?.sys?.publishedAt),
    toMillis(rightDoc?.sys?.modifiedAt),
    toMillis(rightDoc?.sys?.publishedAt),
  ].join(':');

  const expandUrl = buildCompareUrl({left, right, view: activeView});

  if (loading) {
    return (
      <div className="DocDiffViewer DocDiffViewer--loading p-6">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className={cn('DocDiffViewer min-w-0 font-mono', props.className)}>
      <div className="DocDiffViewer__toolbar flex flex-wrap items-center gap-3 px-4 py-2.5 font-sans">
        <SegmentedControl
          className="DocDiffViewer__toolbar__views"
          size="xs"
          aria-label="Diff view"
          value={activeView}
          onValueChange={(value) => {
            const next = value as DocDiffView;
            if (next === 'visual') {
              setUserClickedVisual(true);
            }
            if (props.view === undefined) {
              if (props.initialView) {
                setLocalView(next);
              } else {
                setStoredView(next);
              }
            } else {
              setStoredView(next);
            }
            props.onViewChange?.(next);
          }}
          data={[
            {value: 'changes' as DocDiffView, label: 'Changes'},
            ...(canShowVisual
              ? [{value: 'visual' as DocDiffView, label: 'Visual'}]
              : []),
            {value: 'json' as DocDiffView, label: 'JSON'},
          ]}
        />
        {activeView === 'changes' && !isIdentical && (
          <div className="DocDiffViewer__toolbar__count text-sm text-muted">
            {changes.length === 1 ? '1 change' : `${changes.length} changes`}
          </div>
        )}
        {props.showExpandButton && (
          <Button
            className="DocDiffViewer__toolbar__expand ml-auto"
            variant="default"
            size="xs"
            href={expandUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open in new tab
          </Button>
        )}
      </div>
      <div className="DocDiffViewer__header grid grid-cols-1 border-y border-border bg-surface-hover sm:grid-cols-2">
        <div className="DocDiffViewer__header__label min-w-0 px-4 py-2">
          <div className="DocDiffViewer__header__label__title mb-0.5 break-all text-xs font-bold">
            {props.left.docId}@{props.left.versionId}
          </div>
          <div className="DocDiffViewer__header__label__meta text-xs text-muted">
            {getMetaString(leftDoc)}
          </div>
        </div>
        <div className="DocDiffViewer__header__label min-w-0 border-t border-border px-4 py-2 sm:border-l sm:border-t-0">
          <div className="DocDiffViewer__header__label__title mb-0.5 break-all text-xs font-bold">
            {props.right.docId}@{props.right.versionId}
          </div>
          <div className="DocDiffViewer__header__label__meta text-xs text-muted">
            {getMetaString(rightDoc)}
          </div>
        </div>
      </div>
      <div className={cn('DocDiffViewer__diff min-h-70', props.diffClassName)}>
        {(hasOpenedVisual || activeView === 'visual') && canShowVisual && (
          <div
            hidden={activeView !== 'visual'}
            className={cn(
              'DocDiffViewer__visualPane',
              activeView !== 'visual' && 'hidden'
            )}
          >
            <VisualDiffViewer
              className="p-4 font-sans"
              left={left}
              right={right}
              locales={resolvedLocales}
              cacheVersion={visualCacheVersion}
              deferLoad={Boolean(props.deferVisualLoad && !userClickedVisual)}
            />
          </div>
        )}
        {activeView !== 'visual' &&
          (isIdentical ? (
            <div className="DocDiffViewer__identical flex items-center justify-center gap-2 px-5 py-10 font-sans text-sm text-muted">
              <IconCircleCheckFilled size={20} />
              <span>No changes. Both versions are identical.</span>
            </div>
          ) : (
            <>
              {localesDiff && <LocalesDiffRow diff={localesDiff} />}
              {fieldsIdentical ? (
                <div className={NO_FIELD_CHANGES_CLASSES}>
                  No field changes.
                </div>
              ) : activeView === 'changes' ? (
                changes.length > 0 ? (
                  <DocChanges className="p-4" changes={changes} />
                ) : (
                  <div className={NO_FIELD_CHANGES_CLASSES}>
                    No content changes. Only hidden data changed, such as field
                    settings or editor metadata. Switch to the JSON view to see
                    it.
                  </div>
                )
              ) : (
                <JsDiff oldCode={leftData} newCode={rightData} />
              )}
            </>
          ))}
      </div>
    </div>
  );
}

/** Shows the locales added to and removed from a doc between versions. */
function LocalesDiffRow(props: {diff: LocalesDiff}) {
  const {added, removed, unchanged} = props.diff;
  return (
    <div className="DocDiffViewer__sys flex items-baseline gap-3 border-b border-border px-4 py-2 text-sm">
      <div className="DocDiffViewer__sys__label shrink-0 font-bold">
        Locales
      </div>
      <div className="DocDiffViewer__sys__locales flex flex-wrap items-baseline gap-1.5">
        {added.map((locale) => (
          <span
            key={`added-${locale}`}
            className="DocDiffViewer__sys__locale DocDiffViewer__sys__locale--added rounded-sm bg-success-soft px-1.5 py-px"
            title="Added"
          >
            + {locale}
          </span>
        ))}
        {removed.map((locale) => (
          <span
            key={`removed-${locale}`}
            className="DocDiffViewer__sys__locale DocDiffViewer__sys__locale--removed rounded-sm bg-danger-soft px-1.5 py-px"
            title="Removed"
          >
            − {locale}
          </span>
        ))}
        {unchanged.length > 0 && (
          <span className="DocDiffViewer__sys__unchanged text-muted">
            ({unchanged.join(', ')} unchanged)
          </span>
        )}
      </div>
    </div>
  );
}

function getMetaString(doc: CMSDoc | null) {
  if (!doc?.sys?.modifiedAt) {
    return 'never';
  }
  const date = doc.sys.modifiedAt.toDate();
  const dateFormat = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${dateFormat.format(date)} by ${doc.sys.modifiedBy}`;
}
