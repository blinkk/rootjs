import './VisualDiffViewer.css';

import {
  IconAlertTriangle,
  IconArrowsLeftRight,
  IconChevronDown,
  IconChevronUp,
  IconHelpCircle,
  IconHighlight,
  IconLayoutAlignMiddle,
  IconLink,
  IconLinkOff,
  IconRefresh,
} from '@tabler/icons-preact';
import {useCallback, useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {
  SNAPSHOTS_DOCS_URL,
  SNAPSHOT_VIEWPORT_DIMENSIONS,
  type SnapshotViewport,
} from '../../../../../shared/snapshots.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {IconButton} from '../../../../primitives/IconButton/IconButton.js';
import {SegmentedControl} from '../../../../primitives/SegmentedControl/SegmentedControl.js';
import {Select} from '../../../../primitives/Select/Select.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {Tooltip} from '../../../../primitives/Tooltip/Tooltip.js';
import {cn} from '../../../../utils/classes.js';
import {buildVersionPreviewUrl, splitDocId} from '../../snapshots-utils.js';
import type {
  SpacerRegion,
  VisualChangeItem,
  VisualHighlightRect,
} from '../../structural-diff.js';
import {computeVisualDiff, type VisualDiffResult} from '../../visual-diff.js';

export type VisualDiffMode = 'side-by-side' | 'swipe';

export interface VisualDiffViewerProps {
  /** Additional classes for the root container. */
  className?: string;
  /** Left (before) document version target. */
  left: {docId: string; versionId: string | 'draft' | 'published'};
  /** Right (after) document version target. */
  right: {docId: string; versionId: string | 'draft' | 'published'};
  /** Enabled locales for the doc; shows a locale picker when more than one. */
  locales?: string[];
  /** Labels for the left/right panes, defaulting to `docId@versionId`. */
  leftLabel?: string;
  rightLabel?: string;
  /** When true (e.g. on multi-doc ReleasePage), waits for user click before loading iframes. */
  deferLoad?: boolean;
  /** When true (e.g. on full-screen VersionPreviewPage), expands panes to fill parent flex height instead of `75vh`. */
  fullHeight?: boolean;
  /** Controlled visual diff view mode (`side-by-side` | `swipe`). */
  mode?: VisualDiffMode;
  /** Called when the user switches the visual diff view mode. */
  onModeChange?: (mode: VisualDiffMode) => void;
  /** Controlled preview viewport (`desktop` | `tablet` | `mobile`). */
  viewport?: SnapshotViewport;
  /** Called when the user switches the preview viewport. */
  onViewportChange?: (viewport: SnapshotViewport) => void;
  /** Controlled preview locale (`''` for default). */
  locale?: string;
  /** Called when the user selects a preview locale. */
  onLocaleChange?: (locale: string) => void;
  /**
   * Optional revision token (e.g. doc `modifiedAt` timestamps) included in the
   * capture cache key so saving an edit invalidates cached diffs immediately.
   */
  cacheVersion?: string;
}

const MODE_OPTIONS: Array<{value: VisualDiffMode; label: string}> = [
  {value: 'side-by-side', label: 'Side by side'},
  {value: 'swipe', label: 'Swipe'},
];

const VIEWPORT_OPTIONS: Array<{value: SnapshotViewport; label: string}> = [
  {value: 'desktop', label: 'Desktop'},
  {value: 'tablet', label: 'Tablet'},
  {value: 'mobile', label: 'Mobile'},
];

const HELP_TOOLTIP_LABEL =
  'Requires preview routes to honor ?preview=true, mode=published, and version=<id> (built into createRoute). Click for docs.';

const BOUNDED_SCROLL_STYLE = {maxHeight: '75vh'} as const;

/**
 * Compares two document preview versions visually using shift-tolerant
 * DOM-aware red/green highlights, optional phantom spacer alignment, and
 * synchronized Side-by-side or Swipe views.
 */
export function VisualDiffViewer(props: VisualDiffViewerProps) {
  const [uncontrolledMode, setUncontrolledMode] =
    useState<VisualDiffMode>('side-by-side');
  const [uncontrolledViewport, setUncontrolledViewport] =
    useState<SnapshotViewport>('desktop');
  const [uncontrolledLocale, setUncontrolledLocale] = useState<string>('');
  const [sliderPos, setSliderPos] = useState<number>(50);
  const [syncScroll, setSyncScroll] = useState<boolean>(true);
  const [showHighlights, setShowHighlights] = useState<boolean>(true);
  const [alignShifted, setAlignShifted] = useState<boolean>(true);
  const [activeChangeId, setActiveChangeId] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState<boolean>(!props.deferLoad);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VisualDiffResult | null>(null);

  const mode = props.mode ?? uncontrolledMode;
  const viewport = props.viewport ?? uncontrolledViewport;
  const selectedLocale = props.locale ?? uncontrolledLocale;

  const {onModeChange, onViewportChange, onLocaleChange} = props;

  const handleModeChange = useCallback(
    (next: VisualDiffMode) => {
      if (props.mode === undefined) {
        setUncontrolledMode(next);
      }
      onModeChange?.(next);
    },
    [props.mode, onModeChange]
  );

  const handleViewportChange = useCallback(
    (next: SnapshotViewport) => {
      if (props.viewport === undefined) {
        setUncontrolledViewport(next);
      }
      onViewportChange?.(next);
    },
    [props.viewport, onViewportChange]
  );

  const handleLocaleChange = useCallback(
    (next: string) => {
      if (props.locale === undefined) {
        setUncontrolledLocale(next);
      }
      onLocaleChange?.(next);
    },
    [props.locale, onLocaleChange]
  );

  const resultRef = useRef<VisualDiffResult | null>(null);
  const captureSeqRef = useRef(0);
  const capturedKeyRef = useRef<string>('');

  // Side-by-side scroll sync and programmatic jump refs.
  const leftPaneScrollRef = useRef<HTMLDivElement | null>(null);
  const rightPaneScrollRef = useRef<HTMLDivElement | null>(null);
  const swipeScrollRef = useRef<HTMLDivElement | null>(null);
  const leftImgRef = useRef<HTMLImageElement | null>(null);
  const rightImgRef = useRef<HTMLImageElement | null>(null);
  const swipeImgRef = useRef<HTMLImageElement | null>(null);
  const paneSyncLockRef = useRef<'left' | 'right' | 'jump' | null>(null);
  const paneScrollOffsetRef = useRef<number>(0);
  const syncScrollRef = useRef<boolean>(syncScroll);
  syncScrollRef.current = syncScroll;

  const leftLabel =
    props.leftLabel || `${props.left.docId}@${props.left.versionId}`;
  const rightLabel =
    props.rightLabel || `${props.right.docId}@${props.right.versionId}`;

  const defaultLocale =
    typeof window !== 'undefined'
      ? window.__ROOT_CTX?.rootConfig?.i18n?.defaultLocale || ''
      : '';

  const localeOptions = useMemo(() => {
    const locales = props.locales || [];
    if (locales.length <= 1) {
      return [];
    }
    return [
      {
        value: '',
        label: defaultLocale ? `Default (${defaultLocale})` : 'Default',
      },
      ...locales.map((locale) => ({value: locale, label: locale})),
    ];
  }, [props.locales, defaultLocale]);

  const effectiveLocale =
    props.locales && props.locales.includes(selectedLocale)
      ? selectedLocale
      : '';

  const leftUrl = useMemo(() => {
    const {collectionId, slug} = splitDocId(props.left.docId);
    if (!collectionId || !slug) {
      return '';
    }
    return buildVersionPreviewUrl({
      collectionId,
      slug,
      versionId: props.left.versionId,
      locale: effectiveLocale || undefined,
    });
  }, [props.left.docId, props.left.versionId, effectiveLocale]);

  const rightUrl = useMemo(() => {
    const {collectionId, slug} = splitDocId(props.right.docId);
    if (!collectionId || !slug) {
      return '';
    }
    return buildVersionPreviewUrl({
      collectionId,
      slug,
      versionId: props.right.versionId,
      locale: effectiveLocale || undefined,
    });
  }, [props.right.docId, props.right.versionId, effectiveLocale]);

  const cacheVersion = props.cacheVersion || '';

  const captureKey = useMemo(
    () =>
      leftUrl && rightUrl
        ? `${leftUrl}\0${rightUrl}\0${viewport}\0${cacheVersion}`
        : '',
    [leftUrl, rightUrl, viewport, cacheVersion]
  );

  const disposeResult = useCallback(() => {
    if (resultRef.current) {
      resultRef.current.dispose();
      resultRef.current = null;
    }
  }, []);

  const runCapture = useCallback(
    async (options?: {forceRefresh?: boolean}) => {
      if (!leftUrl || !rightUrl) {
        disposeResult();
        capturedKeyRef.current = '';
        setResult(null);
        setActiveChangeId(null);
        setError('Preview URL is not configured for this document.');
        setLoading(false);
        return;
      }
      const seq = ++captureSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const next = await computeVisualDiff({
          leftUrl,
          rightUrl,
          viewport,
          cacheVersion,
          forceRefresh: options?.forceRefresh,
        });
        if (seq !== captureSeqRef.current) {
          next.dispose();
          return;
        }
        disposeResult();
        resultRef.current = next;
        capturedKeyRef.current = `${leftUrl}\0${rightUrl}\0${viewport}\0${cacheVersion}`;
        paneScrollOffsetRef.current = 0;
        setActiveChangeId(null);
        setResult(next);
      } catch (err) {
        if (seq !== captureSeqRef.current) {
          return;
        }
        capturedKeyRef.current = '';
        setError(
          err instanceof Error ? err.message : 'Failed to capture visual diff.'
        );
      } finally {
        if (seq === captureSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [leftUrl, rightUrl, viewport, cacheVersion, disposeResult]
  );

  useEffect(() => {
    if (!props.deferLoad) {
      setHasLoaded(true);
    }
  }, [props.deferLoad]);

  // Only capture when `(leftUrl, rightUrl, viewport)` changes; switching
  // between Side-by-side and Swipe reuses the existing capture instantly.
  useEffect(() => {
    if (!hasLoaded) {
      return;
    }
    if (
      captureKey &&
      capturedKeyRef.current === captureKey &&
      resultRef.current
    ) {
      return;
    }
    void runCapture();
  }, [hasLoaded, captureKey, runCapture]);

  useEffect(() => {
    return () => {
      captureSeqRef.current += 1;
      disposeResult();
    };
  }, [disposeResult]);

  const handleToggleSyncScroll = useCallback(() => {
    setSyncScroll((prev) => {
      const next = !prev;
      if (next && leftPaneScrollRef.current && rightPaneScrollRef.current) {
        paneScrollOffsetRef.current =
          rightPaneScrollRef.current.scrollTop -
          leftPaneScrollRef.current.scrollTop;
      }
      return next;
    });
  }, []);

  const handleSideBySideScroll = useCallback((side: 'left' | 'right') => {
    if (!syncScrollRef.current) {
      return;
    }
    if (paneSyncLockRef.current && paneSyncLockRef.current !== side) {
      return;
    }
    const source =
      side === 'left' ? leftPaneScrollRef.current : rightPaneScrollRef.current;
    const target =
      side === 'left' ? rightPaneScrollRef.current : leftPaneScrollRef.current;
    if (!source || !target) {
      return;
    }
    paneSyncLockRef.current = side;
    const targetTop =
      side === 'left'
        ? source.scrollTop + paneScrollOffsetRef.current
        : source.scrollTop - paneScrollOffsetRef.current;
    target.scrollTop = Math.max(0, targetTop);
    target.scrollLeft = source.scrollLeft;
    window.requestAnimationFrame(() => {
      if (paneSyncLockRef.current === side) {
        paneSyncLockRef.current = null;
      }
    });
  }, []);

  const useAligned = Boolean(alignShifted && result?.hasShifts);
  const displayHeight = result
    ? useAligned
      ? result.alignedHeight
      : result.maxHeight
    : 1;
  const displayBeforeUrl = result
    ? useAligned
      ? result.alignedBeforeUrl
      : result.beforeUrl
    : '';
  const displayAfterUrl = result
    ? useAligned
      ? result.alignedAfterUrl
      : result.afterUrl
    : '';
  const displayBeforeHighlights = result
    ? useAligned
      ? result.alignedBeforeHighlights
      : result.beforeHighlights
    : [];
  const displayAfterHighlights = result
    ? useAligned
      ? result.alignedAfterHighlights
      : result.afterHighlights
    : [];

  const scrollToChange = useCallback(
    (change: VisualChangeItem) => {
      if (!result) {
        return;
      }
      const totalH = useAligned ? result.alignedHeight : result.maxHeight;
      if (totalH <= 0) {
        return;
      }
      const scrollContainer = (
        container: HTMLDivElement | null,
        img: HTMLImageElement | null,
        targetY: number
      ) => {
        if (!container || !img || img.clientHeight <= 0) {
          return;
        }
        const scaledY = (targetY / totalH) * img.clientHeight;
        const desiredTop = Math.max(0, scaledY - container.clientHeight * 0.3);
        container.scrollTo({top: desiredTop, behavior: 'smooth'});
      };

      if (mode === 'swipe') {
        const y = useAligned
          ? change.alignedY
          : (change.afterRect?.y ?? change.beforeRect?.y ?? 0);
        scrollContainer(swipeScrollRef.current, swipeImgRef.current, y);
        return;
      }

      const leftY = useAligned
        ? change.alignedY
        : (change.beforeRect?.y ?? change.afterRect?.y ?? 0);
      const rightY = useAligned
        ? change.alignedY
        : (change.afterRect?.y ?? change.beforeRect?.y ?? 0);

      paneSyncLockRef.current = 'jump';
      scrollContainer(leftPaneScrollRef.current, leftImgRef.current, leftY);
      scrollContainer(rightPaneScrollRef.current, rightImgRef.current, rightY);
      window.setTimeout(() => {
        if (paneSyncLockRef.current === 'jump') {
          paneSyncLockRef.current = null;
          if (leftPaneScrollRef.current && rightPaneScrollRef.current) {
            paneScrollOffsetRef.current =
              rightPaneScrollRef.current.scrollTop -
              leftPaneScrollRef.current.scrollTop;
          }
        }
      }, 450);
    },
    [result, useAligned, mode]
  );

  const handleStepChange = useCallback(
    (delta: 1 | -1) => {
      if (!result || result.changes.length === 0) {
        return;
      }
      const list = result.changes;
      const currentIdx = list.findIndex((c) => c.id === activeChangeId);
      const nextIdx =
        currentIdx === -1
          ? delta > 0
            ? 0
            : list.length - 1
          : (currentIdx + delta + list.length) % list.length;
      const nextChange = list[nextIdx];
      setActiveChangeId(nextChange.id);
      if (!showHighlights) {
        setShowHighlights(true);
      }
      scrollToChange(nextChange);
    },
    [result, activeChangeId, showHighlights, scrollToChange]
  );

  const handleSelectHighlight = useCallback((changeId: string) => {
    setActiveChangeId((prev) => (prev === changeId ? null : changeId));
  }, []);

  const vp = SNAPSHOT_VIEWPORT_DIMENSIONS[viewport];
  const scrollStyle = props.fullHeight ? undefined : BOUNDED_SCROLL_STYLE;
  const showPreviewModeWarning =
    !loading &&
    result &&
    !result.previewModeSupported &&
    Boolean(leftUrl && rightUrl && leftUrl !== rightUrl);

  const totalChanges = result?.changes.length ?? 0;
  const activeChangeIdx =
    result && activeChangeId
      ? result.changes.findIndex((c) => c.id === activeChangeId)
      : -1;
  const beforeSpacers = useMemo(
    () => (result?.spacers || []).filter((s) => s.side === 'before'),
    [result?.spacers]
  );
  const afterSpacers = useMemo(
    () => (result?.spacers || []).filter((s) => s.side === 'after'),
    [result?.spacers]
  );

  return (
    <div
      className={cn(
        'VisualDiffViewer flex flex-col gap-3',
        props.fullHeight && 'min-h-0 flex-1',
        props.className
      )}
    >
      <div className="VisualDiffViewer__toolbar flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="VisualDiffViewer__toolbarLeft flex flex-wrap items-center gap-2">
          <SegmentedControl
            aria-label="Visual diff view mode"
            size="xs"
            value={mode}
            onValueChange={(val) => handleModeChange(val as VisualDiffMode)}
            data={MODE_OPTIONS}
          />
          <SegmentedControl
            aria-label="Preview viewport"
            size="xs"
            value={viewport}
            onValueChange={(val) =>
              handleViewportChange(val as SnapshotViewport)
            }
            data={VIEWPORT_OPTIONS}
          />
          {localeOptions.length > 0 && (
            <Select
              aria-label="Preview locale"
              size="xs"
              data={localeOptions}
              value={effectiveLocale}
              onValueChange={(val) => handleLocaleChange(val ?? '')}
              className="VisualDiffViewer__localeSelect"
            />
          )}
        </div>
        <div className="VisualDiffViewer__toolbarRight flex flex-wrap items-center gap-1.5">
          {!loading && result && (
            <div className="VisualDiffViewer__summary mr-1 flex items-center gap-1.5 text-xs font-semibold">
              {totalChanges === 0 ? (
                <span className="VisualDiffViewer__summaryEmpty rounded-sm bg-chip px-1.5 py-0.5 font-medium text-muted">
                  No visual changes
                </span>
              ) : (
                <>
                  {result.counts.added > 0 && (
                    <span
                      className="VisualDiffViewer__summaryPill rounded-sm bg-success-soft px-1.5 py-0.5 text-success"
                      title={`${result.counts.added} added`}
                    >
                      +{result.counts.added}
                    </span>
                  )}
                  {result.counts.removed > 0 && (
                    <span
                      className="VisualDiffViewer__summaryPill rounded-sm bg-danger-soft px-1.5 py-0.5 text-danger"
                      title={`${result.counts.removed} removed`}
                    >
                      −{result.counts.removed}
                    </span>
                  )}
                  {result.counts.modified > 0 && (
                    <span
                      className="VisualDiffViewer__summaryPill rounded-sm bg-warning-soft px-1.5 py-0.5 text-warning"
                      title={`${result.counts.modified} edited`}
                    >
                      ~{result.counts.modified}
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          {!loading && totalChanges > 0 && (
            <div className="VisualDiffViewer__stepper flex items-center gap-0.5">
              <span className="VisualDiffViewer__stepperCount mr-1 font-mono text-xs text-muted">
                {activeChangeIdx >= 0
                  ? `${activeChangeIdx + 1}/${totalChanges}`
                  : `0/${totalChanges}`}
              </span>
              <IconButton
                label="Previous visual change"
                tooltipPlacement="bottom"
                size="xs"
                variant="default"
                onClick={() => handleStepChange(-1)}
              >
                <IconChevronUp />
              </IconButton>
              <IconButton
                label="Next visual change"
                tooltipPlacement="bottom"
                size="xs"
                variant="default"
                onClick={() => handleStepChange(1)}
              >
                <IconChevronDown />
              </IconButton>
            </div>
          )}

          {!loading && totalChanges > 0 && (
            <IconButton
              label={
                showHighlights ? 'Hide diff highlights' : 'Show diff highlights'
              }
              tooltip={
                showHighlights
                  ? 'Diff highlights visible (click to hide)'
                  : 'Diff highlights hidden (click to show)'
              }
              tooltipPlacement="bottom"
              pressed={showHighlights}
              size="xs"
              variant={showHighlights ? 'blue-light' : 'default'}
              onClick={() => setShowHighlights((prev) => !prev)}
              className="VisualDiffViewer__toggleHighlights"
            >
              <IconHighlight />
            </IconButton>
          )}

          {!loading && result?.hasShifts && (
            <IconButton
              label={
                alignShifted
                  ? 'Disable shifted section alignment'
                  : 'Align shifted sections'
              }
              tooltip={
                alignShifted
                  ? 'Shifted sections aligned with spacers (click for raw layout)'
                  : 'Raw layout (click to align shifted sections with spacers)'
              }
              tooltipPlacement="bottom"
              pressed={alignShifted}
              size="xs"
              variant={alignShifted ? 'blue-light' : 'default'}
              onClick={() => setAlignShifted((prev) => !prev)}
              className="VisualDiffViewer__toggleAlign"
            >
              <IconLayoutAlignMiddle />
            </IconButton>
          )}

          {mode === 'side-by-side' && (
            <IconButton
              label={
                syncScroll
                  ? 'Unlock synchronized scrolling'
                  : 'Enable synchronized scrolling'
              }
              tooltip={
                syncScroll
                  ? 'Sync scroll enabled (click to scroll panes independently)'
                  : 'Sync scroll unlocked (click to lock pane scrolling together)'
              }
              tooltipPlacement="left"
              pressed={syncScroll}
              size="xs"
              variant={syncScroll ? 'blue-light' : 'default'}
              onClick={handleToggleSyncScroll}
              className="VisualDiffViewer__syncScroll"
            >
              {syncScroll ? <IconLink /> : <IconLinkOff />}
            </IconButton>
          )}
          <IconButton
            label="Re-capture visual diff"
            tooltipPlacement="left"
            size="xs"
            variant="default"
            disabled={loading || !hasLoaded}
            onClick={() => void runCapture({forceRefresh: true})}
            className="VisualDiffViewer__refresh"
          >
            <IconRefresh />
          </IconButton>
          <Tooltip label={HELP_TOOLTIP_LABEL} placement="left">
            <a
              href={SNAPSHOTS_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Visual snapshots documentation"
              className="VisualDiffViewer__help inline-flex size-control-xs items-center justify-center rounded-sm text-muted transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <IconHelpCircle className="size-4" aria-hidden="true" />
            </a>
          </Tooltip>
        </div>
      </div>

      {showPreviewModeWarning && (
        <div
          role="status"
          className="VisualDiffViewer__warning flex shrink-0 flex-wrap items-center gap-2 rounded-sm border border-warning-line bg-warning-soft px-3 py-2 text-sm text-fg"
        >
          <IconAlertTriangle
            className="size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <span className="VisualDiffViewer__warningText min-w-0 flex-1">
            Custom preview route detected: make sure your route handler supports{' '}
            <code className="font-mono text-xs">?mode=published</code> and{' '}
            <code className="font-mono text-xs">?version=&lt;id&gt;</code> (or
            uses <code className="font-mono text-xs">createRoute</code>),
            otherwise both sides may render the current draft.
          </span>
          <a
            href={SNAPSHOTS_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="VisualDiffViewer__warningLink shrink-0 font-medium text-link underline"
          >
            Learn more
          </a>
        </div>
      )}

      {!hasLoaded ? (
        <div className="VisualDiffViewer__deferred flex flex-col items-center justify-center gap-3 rounded-md border border-border bg-surface-hover px-4 py-10 text-center">
          <div className="VisualDiffViewer__deferredText text-sm text-muted">
            Visual diff is deferred to avoid loading multiple previews at once (
            {vp.width}×{vp.height}).
          </div>
          <Button
            variant="default"
            size="sm"
            onClick={() => setHasLoaded(true)}
          >
            Load visual diff
          </Button>
        </div>
      ) : loading ? (
        <div className="VisualDiffViewer__loading flex flex-col items-center justify-center gap-2 rounded-md border border-border bg-surface-hover px-4 py-12 text-sm text-muted">
          <Spinner size="md" label={null} />
          <span>Capturing {viewport} previews…</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="VisualDiffViewer__error flex flex-col items-center justify-center gap-3 rounded-md border border-danger-line bg-danger-soft px-4 py-8 text-center text-sm text-fg"
        >
          <div className="flex items-center gap-2 font-medium text-danger">
            <IconAlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span>Failed to capture visual diff</span>
          </div>
          <p className="m-0 max-w-md text-muted">{error}</p>
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="default"
              onClick={() => void runCapture({forceRefresh: true})}
            >
              Retry
            </Button>
          </div>
        </div>
      ) : result ? (
        <div
          className={cn(
            'VisualDiffViewer__canvasArea',
            props.fullHeight && 'flex min-h-0 flex-1 flex-col'
          )}
        >
          {mode === 'side-by-side' && (
            <div
              className={cn(
                'VisualDiffViewer__sideBySide grid grid-cols-1 gap-4 md:grid-cols-2',
                props.fullHeight && 'min-h-0 flex-1'
              )}
            >
              <div className="VisualDiffViewer__pane flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-surface">
                <div className="VisualDiffViewer__paneHeader flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                  <span className="truncate font-semibold text-danger">
                    {leftLabel}
                  </span>
                  <span className="shrink-0 font-mono">
                    {result.width}×{result.beforeHeight}
                  </span>
                </div>
                <div
                  ref={leftPaneScrollRef}
                  onScroll={() => handleSideBySideScroll('left')}
                  style={scrollStyle}
                  className={cn(
                    'VisualDiffViewer__paneBody overflow-auto bg-surface-hover p-2',
                    props.fullHeight && 'min-h-0 flex-1'
                  )}
                >
                  <div className="VisualDiffViewer__imgWrap relative overflow-hidden rounded-sm border border-border bg-surface">
                    <img
                      ref={leftImgRef}
                      src={displayBeforeUrl}
                      alt={`Before snapshot: ${leftLabel}`}
                      className="VisualDiffViewer__img block h-auto w-full"
                    />
                    <DiffOverlayLayer
                      side="before"
                      width={result.width}
                      height={displayHeight}
                      highlights={showHighlights ? displayBeforeHighlights : []}
                      spacers={useAligned ? beforeSpacers : []}
                      activeChangeId={activeChangeId}
                      onSelectChange={handleSelectHighlight}
                    />
                  </div>
                </div>
              </div>
              <div className="VisualDiffViewer__pane flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-surface">
                <div className="VisualDiffViewer__paneHeader flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                  <span className="truncate font-semibold text-success">
                    {rightLabel}
                  </span>
                  <span className="shrink-0 font-mono">
                    {result.width}×{result.afterHeight}
                  </span>
                </div>
                <div
                  ref={rightPaneScrollRef}
                  onScroll={() => handleSideBySideScroll('right')}
                  style={scrollStyle}
                  className={cn(
                    'VisualDiffViewer__paneBody overflow-auto bg-surface-hover p-2',
                    props.fullHeight && 'min-h-0 flex-1'
                  )}
                >
                  <div className="VisualDiffViewer__imgWrap relative overflow-hidden rounded-sm border border-border bg-surface">
                    <img
                      ref={rightImgRef}
                      src={displayAfterUrl}
                      alt={`After snapshot: ${rightLabel}`}
                      className="VisualDiffViewer__img block h-auto w-full"
                    />
                    <DiffOverlayLayer
                      side="after"
                      width={result.width}
                      height={displayHeight}
                      highlights={showHighlights ? displayAfterHighlights : []}
                      spacers={useAligned ? afterSpacers : []}
                      activeChangeId={activeChangeId}
                      onSelectChange={handleSelectHighlight}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {mode === 'swipe' && (
            <div
              className={cn(
                'VisualDiffViewer__swipe flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-surface',
                props.fullHeight && 'flex-1'
              )}
            >
              <div className="VisualDiffViewer__paneHeader flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                <span className="truncate">
                  Before: <strong className="text-danger">{leftLabel}</strong>
                </span>
                <span className="shrink-0 font-mono">{sliderPos}%</span>
                <span className="truncate">
                  After: <strong className="text-success">{rightLabel}</strong>
                </span>
              </div>
              <div
                ref={swipeScrollRef}
                style={scrollStyle}
                className={cn(
                  'VisualDiffViewer__swipeScroll overflow-auto bg-surface-hover p-2',
                  props.fullHeight && 'min-h-0 flex-1'
                )}
              >
                <div className="VisualDiffViewer__swipeViewport relative mx-auto max-w-5xl select-none overflow-hidden rounded-sm border border-border bg-surface">
                  <img
                    ref={swipeImgRef}
                    src={displayAfterUrl}
                    alt={`After snapshot: ${rightLabel}`}
                    className="VisualDiffViewer__swipeAfter block h-auto w-full"
                  />
                  {showHighlights && (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{clipPath: `inset(0 0 0 ${sliderPos}%)`}}
                    >
                      <DiffOverlayLayer
                        side="after"
                        width={result.width}
                        height={displayHeight}
                        highlights={displayAfterHighlights}
                        spacers={useAligned ? afterSpacers : []}
                        activeChangeId={activeChangeId}
                        interactive={false}
                      />
                    </div>
                  )}
                  <img
                    src={displayBeforeUrl}
                    alt={`Before snapshot: ${leftLabel}`}
                    className="VisualDiffViewer__swipeBefore pointer-events-none absolute inset-0 block h-full w-full"
                    style={{clipPath: `inset(0 ${100 - sliderPos}% 0 0)`}}
                  />
                  {showHighlights && (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{clipPath: `inset(0 ${100 - sliderPos}% 0 0)`}}
                    >
                      <DiffOverlayLayer
                        side="before"
                        width={result.width}
                        height={displayHeight}
                        highlights={displayBeforeHighlights}
                        spacers={useAligned ? beforeSpacers : []}
                        activeChangeId={activeChangeId}
                        interactive={false}
                      />
                    </div>
                  )}
                  <div
                    aria-hidden="true"
                    className="VisualDiffViewer__swipeDivider pointer-events-none absolute inset-y-0 w-0.5 bg-primary shadow-sm"
                    style={{left: `${sliderPos}%`}}
                  >
                    <div className="VisualDiffViewer__swipeHandle sticky top-8 flex size-7 -translate-x-1/2 items-center justify-center rounded-full border border-border-strong bg-surface text-fg shadow-md">
                      <IconArrowsLeftRight className="size-3.5" />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sliderPos}
                    aria-label="Comparison slider"
                    onInput={(e) => setSliderPos(Number(e.currentTarget.value))}
                    className="VisualDiffViewer__swipeInput absolute inset-0 m-0 size-full cursor-ew-resize opacity-0"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Renders percentage-positioned red/green visual diff highlight overlays and
 * phantom spacer labels over a captured preview image.
 */
function DiffOverlayLayer(props: {
  side: 'before' | 'after';
  width: number;
  height: number;
  highlights: VisualHighlightRect[];
  spacers: SpacerRegion[];
  activeChangeId: string | null;
  interactive?: boolean;
  onSelectChange?: (changeId: string) => void;
}) {
  const {width, height} = props;
  if (
    width <= 0 ||
    height <= 0 ||
    (props.highlights.length === 0 && props.spacers.length === 0)
  ) {
    return null;
  }

  const interactive = props.interactive !== false;

  return (
    <div className="VisualDiffViewer__overlay pointer-events-none absolute inset-0">
      {props.spacers.map((spacer, idx) => {
        if (spacer.height < 28) {
          return null;
        }
        return (
          <div
            key={`spacer-${idx}`}
            className="VisualDiffViewer__spacerLabel pointer-events-none absolute inset-x-0 flex items-center justify-center px-2 text-center"
            style={{
              top: `${(spacer.y / height) * 100}%`,
              height: `${(spacer.height / height) * 100}%`,
            }}
          >
            <span className="truncate rounded-sm border border-border bg-surface/90 px-2 py-0.5 text-xs font-medium text-muted shadow-xs">
              {spacer.label}
            </span>
          </div>
        );
      })}
      {props.highlights.map((hl, idx) => {
        const isActive = props.activeChangeId === hl.changeId;
        const showBadge =
          hl.granularity === 'block' &&
          (hl.kind === 'added' || hl.kind === 'removed') &&
          hl.height >= 26 &&
          hl.width >= 60;
        const badgeText =
          hl.kind === 'added' ? `+ ${hl.label}` : `− ${hl.label}`;
        return (
          <div
            key={`${hl.changeId}-${idx}`}
            title={hl.label}
            onClick={
              interactive && props.onSelectChange
                ? () => props.onSelectChange!(hl.changeId)
                : undefined
            }
            className={cn(
              'VisualDiffViewer__hl',
              `VisualDiffViewer__hl--${props.side}`,
              hl.granularity === 'inline' && 'VisualDiffViewer__hl--inline',
              isActive && 'VisualDiffViewer__hl--active',
              !interactive && 'pointer-events-none'
            )}
            style={{
              left: `${(hl.x / width) * 100}%`,
              top: `${(hl.y / height) * 100}%`,
              width: `${(hl.width / width) * 100}%`,
              height: `${(hl.height / height) * 100}%`,
            }}
          >
            {showBadge && (
              <span
                className={cn(
                  'VisualDiffViewer__hlBadge',
                  `VisualDiffViewer__hlBadge--${props.side}`,
                  hl.y < 14 && 'VisualDiffViewer__hlBadge--inside'
                )}
              >
                {badgeText}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
