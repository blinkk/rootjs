import {IconExternalLink} from '@tabler/icons-preact';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {useLocation} from 'preact-iso';
import {
  SNAPSHOT_VIEWPORT_DIMENSIONS,
  isValidVersionId,
  type SnapshotViewport,
} from '../../../../../shared/snapshots.js';
import {usePageTitle} from '../../../../hooks/usePageTitle.js';
import {useQueryParam} from '../../../../hooks/useQueryParam.js';
import {Badge} from '../../../../primitives/Badge/Badge.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {IconButton} from '../../../../primitives/IconButton/IconButton.js';
import {SegmentedControl} from '../../../../primitives/SegmentedControl/SegmentedControl.js';
import {Select} from '../../../../primitives/Select/Select.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {type CMSDoc, cmsReadDocVersion} from '../../../documents/doc.js';
import {ScaledLiveIframe} from '../../components/ScaledLiveIframe/ScaledLiveIframe.js';
import {
  type VisualDiffMode,
  VisualDiffViewer,
} from '../../components/VisualDiffViewer/VisualDiffViewer.js';
import {buildVersionPreviewUrl, splitDocId} from '../../snapshots-utils.js';

export type VersionPreviewMode = 'page' | 'compare-draft' | 'compare-published';
type PreviewDevice = 'full' | SnapshotViewport;

const DEVICE_OPTIONS: Array<{value: PreviewDevice; label: string}> = [
  {value: 'full', label: 'Full'},
  {value: 'desktop', label: 'Desktop'},
  {value: 'tablet', label: 'Tablet'},
  {value: 'mobile', label: 'Mobile'},
];

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function toMillis(ts: unknown): number {
  if (ts && typeof (ts as {toMillis?: () => number}).toMillis === 'function') {
    return (ts as {toMillis: () => number}).toMillis();
  }
  return 0;
}

function toCompareUrlParam(docId: string, versionId: string): string {
  return encodeURIComponent(`${docId}@${versionId}`)
    .replaceAll('%2F', '/')
    .replaceAll('%40', '@');
}

function parseQueryTarget(query: Record<string, unknown>): {
  docId: string;
  versionId: string;
} {
  const rawDoc = String(query.doc || '').trim();
  const rawVersion = String(query.version || '').trim();
  if (rawDoc.includes('@') && !rawVersion) {
    const [d, v] = rawDoc.split('@');
    return {docId: d || '', versionId: v || 'draft'};
  }
  if (rawVersion.includes('@') && !rawDoc) {
    const [d, v] = rawVersion.split('@');
    return {docId: d || '', versionId: v || 'draft'};
  }
  return {
    docId: rawDoc,
    versionId: rawVersion || 'draft',
  };
}

function parsePreviewMode(raw: string): VersionPreviewMode {
  if (raw === 'compare-draft' || raw === 'compare-published') {
    return raw;
  }
  return 'page';
}

function parsePreviewDevice(raw: string): PreviewDevice {
  if (
    raw === 'full' ||
    raw === 'desktop' ||
    raw === 'tablet' ||
    raw === 'mobile'
  ) {
    return raw;
  }
  return 'full';
}

function parseDiffMode(raw: string): VisualDiffMode {
  return raw === 'swipe' ? 'swipe' : 'side-by-side';
}

/**
 * Full-screen version preview page (`/cms/preview?doc=<docId>&version=<id>`)
 * with a pinned top toolbar for toggling between the whole-page preview and
 * visual comparisons against the current draft or current published version.
 */
export function VersionPreviewPage() {
  const {query} = useLocation();
  const {docId, versionId} = useMemo(() => parseQueryTarget(query), [query]);
  const {collectionId, slug} = useMemo(() => splitDocId(docId), [docId]);

  const [viewMode, setViewMode] = useQueryParam<VersionPreviewMode>(
    'mode',
    'page',
    {
      replace: true,
      deserialize: parsePreviewMode,
    }
  );
  const [device, setDevice] = useQueryParam<PreviewDevice>('viewport', 'full', {
    replace: true,
    deserialize: parsePreviewDevice,
  });
  const [diffMode, setDiffMode] = useQueryParam<VisualDiffMode>(
    'diff',
    'side-by-side',
    {
      replace: true,
      deserialize: parseDiffMode,
    }
  );
  const [selectedLocale, setSelectedLocale] = useQueryParam<string>(
    'locale',
    '',
    {replace: true}
  );
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [targetDoc, setTargetDoc] = useState<CMSDoc | null>(null);
  const [draftDoc, setDraftDoc] = useState<CMSDoc | null>(null);
  const [publishedDoc, setPublishedDoc] = useState<CMSDoc | null>(null);

  usePageTitle(docId ? `Preview: ${docId}` : 'Preview');

  const validParams = Boolean(
    collectionId && slug && isValidVersionId(versionId)
  );
  const targetKey = validParams ? `${docId}@${versionId}` : '';
  const loadingDocs = Boolean(targetKey && loadedKey !== targetKey);

  useEffect(() => {
    if (!validParams || !targetKey) {
      return;
    }
    let cancelled = false;
    Promise.all([
      cmsReadDocVersion(docId, versionId).catch(() => null),
      versionId === 'draft'
        ? Promise.resolve(null)
        : cmsReadDocVersion(docId, 'draft').catch(() => null),
      versionId === 'published'
        ? Promise.resolve(null)
        : cmsReadDocVersion(docId, 'published').catch(() => null),
    ]).then(([target, draft, published]) => {
      if (cancelled) {
        return;
      }
      setTargetDoc(target);
      setDraftDoc(versionId === 'draft' ? target : draft);
      setPublishedDoc(versionId === 'published' ? target : published);
      setLoadedKey(targetKey);
    });
    return () => {
      cancelled = true;
    };
  }, [docId, versionId, validParams, targetKey]);

  const locales = useMemo(() => {
    const set = new Set<string>();
    for (const doc of [targetDoc, draftDoc, publishedDoc]) {
      for (const loc of doc?.sys?.locales || []) {
        set.add(loc);
      }
    }
    return [...set];
  }, [targetDoc, draftDoc, publishedDoc]);

  const defaultLocale =
    typeof window !== 'undefined'
      ? window.__ROOT_CTX?.rootConfig?.i18n?.defaultLocale || ''
      : '';

  const localeOptions = useMemo(() => {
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
  }, [locales, defaultLocale]);

  const effectiveLocale = locales.includes(selectedLocale)
    ? selectedLocale
    : '';

  const previewUrl = useMemo(() => {
    if (!validParams) {
      return '';
    }
    return buildVersionPreviewUrl({
      collectionId,
      slug,
      versionId,
      locale: effectiveLocale || undefined,
    });
  }, [collectionId, slug, versionId, effectiveLocale, validParams]);

  const versionLabel = useMemo(() => {
    if (versionId === 'draft') {
      return 'Current draft';
    }
    if (versionId === 'published') {
      return 'Current published';
    }
    const modifiedMillis = toMillis(targetDoc?.sys?.modifiedAt);
    if (modifiedMillis > 0) {
      return DATE_FORMAT.format(new Date(modifiedMillis));
    }
    return versionId;
  }, [versionId, targetDoc]);

  const hasPublished =
    versionId === 'published' || Boolean(publishedDoc?.sys?.modifiedAt);
  const canCompareDraft = versionId !== 'draft';
  const canComparePublished =
    versionId !== 'published' && (loadingDocs || hasPublished);

  useEffect(() => {
    if (viewMode === 'compare-draft' && !canCompareDraft) {
      setViewMode('page');
    } else if (
      viewMode === 'compare-published' &&
      !loadingDocs &&
      !canComparePublished
    ) {
      setViewMode('page');
    }
  }, [viewMode, canCompareDraft, canComparePublished, loadingDocs]);

  const diffViewport: SnapshotViewport = device === 'full' ? 'desktop' : device;
  const waitingForCompareOrder =
    viewMode === 'compare-published' && loadingDocs && versionId !== 'draft';
  // Order the two versions chronologically so the older state is on the left.
  const compareTargets = useMemo(() => {
    if (viewMode === 'compare-draft') {
      return {
        left: {docId, versionId},
        right: {docId, versionId: 'draft' as const},
        leftLabel: versionLabel,
        rightLabel: 'Current draft',
      };
    }
    const targetMs = toMillis(targetDoc?.sys?.modifiedAt);
    const publishedMs = toMillis(publishedDoc?.sys?.modifiedAt);
    const targetIsNewer =
      versionId === 'draft' ||
      (targetMs > 0 && publishedMs > 0 && targetMs >= publishedMs);
    if (targetIsNewer) {
      return {
        left: {docId, versionId: 'published' as const},
        right: {docId, versionId},
        leftLabel: 'Current published',
        rightLabel: versionLabel,
      };
    }
    return {
      left: {docId, versionId},
      right: {docId, versionId: 'published' as const},
      leftLabel: versionLabel,
      rightLabel: 'Current published',
    };
  }, [viewMode, docId, versionId, versionLabel, targetDoc, publishedDoc]);

  const fullCompareUrl = `/cms/compare?left=${toCompareUrlParam(
    compareTargets.left.docId,
    String(compareTargets.left.versionId)
  )}&right=${toCompareUrlParam(
    compareTargets.right.docId,
    String(compareTargets.right.versionId)
  )}`;

  const docEditorUrl = validParams
    ? `/cms/content/${collectionId}/${encodeURIComponent(slug)}`
    : '/cms';

  if (!validParams) {
    return (
      <div className="VersionPreviewPage flex h-screen w-full items-center justify-center bg-page p-6 font-sans text-sm text-muted">
        Invalid preview parameters. Expected{' '}
        <code className="mx-1 font-mono text-xs text-fg">
          ?doc=Collection/slug&amp;version=id
        </code>
        .
      </div>
    );
  }

  const isTaggedPublished = Boolean(
    (targetDoc as {tags?: string[]} | null)?.tags?.includes('published')
  );

  return (
    <div className="VersionPreviewPage flex h-screen w-full flex-col overflow-hidden bg-page font-sans text-fg">
      <header className="VersionPreviewPage__toolbar flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2">
        <div className="VersionPreviewPage__identity flex min-w-0 items-center gap-2">
          <a
            href={docEditorUrl}
            className="VersionPreviewPage__docLink truncate text-sm font-semibold text-strong no-underline hover:underline"
          >
            {docId}
          </a>
          <span aria-hidden="true" className="text-subtle">
            ·
          </span>
          <span className="VersionPreviewPage__versionLabel truncate text-xs font-medium text-muted">
            {versionLabel}
          </span>
          {versionId === 'draft' && (
            <Badge size="xs" tone="warning">
              Draft
            </Badge>
          )}
          {(versionId === 'published' || isTaggedPublished) && (
            <Badge size="xs" tone="success">
              Published
            </Badge>
          )}
        </div>

        <div className="VersionPreviewPage__modeSwitch flex items-center">
          <SegmentedControl
            aria-label="Preview comparison mode"
            size="xs"
            value={viewMode}
            onValueChange={(val) => setViewMode(val as VersionPreviewMode)}
            data={[
              {value: 'page', label: 'Whole page'},
              {
                value: 'compare-draft',
                label: 'Compare with draft',
                disabled: !canCompareDraft,
              },
              {
                value: 'compare-published',
                label: 'Compare with published',
                disabled: !canComparePublished,
              },
            ]}
          />
        </div>

        <div className="VersionPreviewPage__actions flex flex-wrap items-center gap-2">
          {viewMode === 'page' ? (
            <>
              <SegmentedControl
                aria-label="Preview viewport size"
                size="xs"
                value={device}
                onValueChange={(val) => setDevice(val as PreviewDevice)}
                data={DEVICE_OPTIONS}
              />
              {localeOptions.length > 0 && (
                <Select
                  aria-label="Preview locale"
                  size="xs"
                  data={localeOptions}
                  value={effectiveLocale}
                  onValueChange={(val) => setSelectedLocale(val ?? '')}
                  className="VersionPreviewPage__localeSelect"
                />
              )}
              {previewUrl && (
                <IconButton
                  label="Open raw preview URL"
                  tooltipPlacement="bottom"
                  size="xs"
                  variant="default"
                  href={previewUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  <IconExternalLink />
                </IconButton>
              )}
            </>
          ) : (
            <Button
              size="xs"
              variant="default"
              href={fullCompareUrl}
              iconRight={<IconExternalLink />}
            >
              Field &amp; JSON diff
            </Button>
          )}
          <Button size="xs" variant="default" href={docEditorUrl}>
            Edit doc
          </Button>
        </div>
      </header>

      <main className="VersionPreviewPage__body flex min-h-0 flex-1 flex-col overflow-hidden">
        {viewMode === 'page' ? (
          !previewUrl ? (
            <div className="VersionPreviewPage__empty flex flex-1 items-center justify-center p-8 text-sm text-muted">
              No preview URL is configured for this collection.
            </div>
          ) : device === 'full' ? (
            <iframe
              src={previewUrl}
              title={`Preview: ${docId} (${versionLabel})`}
              className="VersionPreviewPage__fullIframe block size-full flex-1 border-0 bg-surface"
            />
          ) : (
            <div className="VersionPreviewPage__scaledStage flex-1 overflow-auto bg-surface-hover p-4">
              <ScaledLiveIframe
                url={previewUrl}
                title={`Preview: ${docId} (${versionLabel})`}
                viewportWidth={SNAPSHOT_VIEWPORT_DIMENSIONS[device].width}
                viewportHeight={SNAPSHOT_VIEWPORT_DIMENSIONS[device].height}
              />
            </div>
          )
        ) : waitingForCompareOrder ? (
          <div className="VersionPreviewPage__loading flex flex-1 flex-col items-center justify-center gap-2 p-8 text-sm text-muted">
            <Spinner size="md" label={null} />
            <span>Loading versions…</span>
          </div>
        ) : (
          <VisualDiffViewer
            fullHeight
            className="p-3"
            left={compareTargets.left}
            right={compareTargets.right}
            leftLabel={compareTargets.leftLabel}
            rightLabel={compareTargets.rightLabel}
            locales={locales}
            cacheVersion={`${toMillis(targetDoc?.sys?.modifiedAt)}:${toMillis(draftDoc?.sys?.modifiedAt)}:${toMillis(publishedDoc?.sys?.modifiedAt)}`}
            mode={diffMode}
            onModeChange={setDiffMode}
            viewport={diffViewport}
            onViewportChange={setDevice}
            locale={effectiveLocale}
            onLocaleChange={setSelectedLocale}
          />
        )}
      </main>
    </div>
  );
}
