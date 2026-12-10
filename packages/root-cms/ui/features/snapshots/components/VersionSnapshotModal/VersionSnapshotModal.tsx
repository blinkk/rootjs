import {IconHelpCircle} from '@tabler/icons-preact';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {
  SNAPSHOTS_DOCS_URL,
  SNAPSHOT_VIEWPORT_DIMENSIONS,
  getSnapshotImageUrl,
} from '../../../../../shared/snapshots.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {Dialog} from '../../../../primitives/Dialog/Dialog.js';
import {SegmentedControl} from '../../../../primitives/SegmentedControl/SegmentedControl.js';
import {Tooltip} from '../../../../primitives/Tooltip/Tooltip.js';
import type {Version} from '../../../documents/doc.js';
import {buildVersionPreviewUrl, splitDocId} from '../../snapshots-utils.js';

export type VersionSnapshotTab = 'desktop' | 'mobile' | 'live';

export interface VersionSnapshotModalProps {
  /** Whether the modal dialog is open. */
  open: boolean;
  /** Called when the dialog requests to close. */
  onClose: () => void;
  /** Document ID (`collectionId/slug`). */
  docId: string;
  /** Version record being inspected, or `null` when closed. */
  version: Version | null;
  /** Optional restore handler; hides Restore button when omitted or on `draft`. */
  onRestore?: (version: Version) => void;
}

const HELP_TOOLTIP_LABEL =
  'Stored snapshots are captured on publish; live previews require your preview route to honor ?version=<id>. Click for docs.';

function toCompareParam(docId: string, versionId: string): string {
  return encodeURIComponent(`${docId}@${versionId}`)
    .replaceAll('%2F', '/')
    .replaceAll('%40', '@');
}

/**
 * Displays a document version's stored desktop/mobile visual snapshots and
 * falls back to an inline live `?version=<id>` preview iframe.
 */
export function VersionSnapshotModal(props: VersionSnapshotModalProps) {
  const {open, onClose, docId, version, onRestore} = props;
  const snapshots = version?.snapshots;
  const hasDesktop = Boolean(snapshots?.desktop?.key);
  const hasMobile = Boolean(snapshots?.mobile?.key);

  const defaultTab: VersionSnapshotTab = hasDesktop
    ? 'desktop'
    : hasMobile
      ? 'mobile'
      : 'live';
  const [tab, setTab] = useState<VersionSnapshotTab>(defaultTab);
  const [liveViewport, setLiveViewport] = useState<'desktop' | 'mobile'>(
    'desktop'
  );

  useEffect(() => {
    if (!open || !version) {
      return;
    }
    if (version.snapshots?.desktop?.key) {
      setTab('desktop');
    } else if (version.snapshots?.mobile?.key) {
      setTab('mobile');
    } else {
      setTab('live');
    }
  }, [open, version?._versionId, version?.snapshots]);

  const liveUrl = useMemo(() => {
    if (!version) {
      return '';
    }
    const {collectionId, slug} = splitDocId(docId);
    if (!collectionId || !slug) {
      return '';
    }
    const defaultLocale =
      typeof window !== 'undefined'
        ? window.__ROOT_CTX?.rootConfig?.i18n?.defaultLocale
        : undefined;
    const locale =
      snapshots?.locale && snapshots.locale !== defaultLocale
        ? snapshots.locale
        : undefined;
    return buildVersionPreviewUrl({
      collectionId,
      slug,
      versionId: version._versionId,
      locale,
    });
  }, [docId, version, snapshots?.locale]);

  const isDraft = version?._versionId === 'draft';
  const compareHref = version
    ? `/cms/compare?left=${toCompareParam(docId, version._versionId)}&right=${toCompareParam(docId, 'draft')}&view=visual`
    : '';

  const activeMeta =
    tab === 'desktop'
      ? snapshots?.desktop
      : tab === 'mobile'
        ? snapshots?.mobile
        : undefined;

  const footerCaption =
    tab === 'live'
      ? isDraft
        ? 'Live preview (?preview=true)'
        : 'Live preview (?version=...)'
      : activeMeta
        ? `Stored snapshot · ${activeMeta.width}×${activeMeta.height}`
        : 'Stored snapshot';

  const tabOptions = [
    {
      value: 'desktop',
      label: `Desktop · ${SNAPSHOT_VIEWPORT_DIMENSIONS.desktop.width}`,
      disabled: !hasDesktop,
    },
    {
      value: 'mobile',
      label: `Mobile · ${SNAPSHOT_VIEWPORT_DIMENSIONS.mobile.width}`,
      disabled: !hasMobile,
    },
    {
      value: 'live',
      label: 'Live preview',
      disabled: !liveUrl,
    },
  ];

  const footer = version ? (
    <div className="VersionSnapshotModal__footer flex w-full flex-wrap items-center justify-between gap-2">
      <span className="VersionSnapshotModal__caption text-xs text-muted">
        {footerCaption}
      </span>
      <div className="VersionSnapshotModal__actions flex flex-wrap items-center gap-2">
        {!isDraft && (
          <Button
            href={compareHref}
            target="_blank"
            rel="noreferrer"
            variant="default"
          >
            Compare with Draft
          </Button>
        )}
        {!isDraft && onRestore && (
          <Button variant="primary" onClick={() => onRestore(version)}>
            Restore
          </Button>
        )}
        <Button variant="default" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  ) : undefined;

  return (
    <Dialog
      open={Boolean(open && version)}
      onClose={onClose}
      size="xl"
      title={
        version
          ? `Visual snapshot · ${docId}@${version._versionId}`
          : 'Visual snapshot'
      }
      className="VersionSnapshotModal"
      classNames={{body: 'flex flex-col gap-3'}}
      footer={footer}
    >
      {version && (
        <>
          <div className="VersionSnapshotModal__toolbar flex flex-wrap items-center justify-between gap-2">
            <div className="VersionSnapshotModal__controls flex flex-wrap items-center gap-2">
              <SegmentedControl
                aria-label="Snapshot view"
                size="xs"
                value={tab}
                onValueChange={(val) => setTab(val as VersionSnapshotTab)}
                data={tabOptions}
              />
              {tab === 'live' && liveUrl && (
                <SegmentedControl
                  aria-label="Live preview viewport"
                  size="xs"
                  value={liveViewport}
                  onValueChange={(val) =>
                    setLiveViewport(val as 'desktop' | 'mobile')
                  }
                  data={[
                    {value: 'desktop', label: '1440px'},
                    {value: 'mobile', label: '430px'},
                  ]}
                />
              )}
            </div>
            <Tooltip label={HELP_TOOLTIP_LABEL} placement="left">
              <a
                href={SNAPSHOTS_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                aria-label="Visual snapshots documentation"
                className="VersionSnapshotModal__help inline-flex size-control-xs items-center justify-center rounded-sm text-muted transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                <IconHelpCircle className="size-4" aria-hidden="true" />
              </a>
            </Tooltip>
          </div>

          <div className="VersionSnapshotModal__viewport overflow-auto rounded-md border border-border bg-surface-hover p-4">
            {tab === 'live' ? (
              liveUrl ? (
                <div
                  className="VersionSnapshotModal__liveFrame mx-auto w-full"
                  style={{
                    maxWidth:
                      liveViewport === 'mobile'
                        ? `${SNAPSHOT_VIEWPORT_DIMENSIONS.mobile.width}px`
                        : `${SNAPSHOT_VIEWPORT_DIMENSIONS.desktop.width}px`,
                  }}
                >
                  <iframe
                    src={liveUrl}
                    title="Version live preview"
                    className="VersionSnapshotModal__iframe block w-full rounded-sm border border-border bg-surface shadow-xs"
                    style={{height: '560px'}}
                  />
                </div>
              ) : (
                <div className="VersionSnapshotModal__empty py-8 text-center text-sm text-muted">
                  No preview URL is configured for this collection.
                </div>
              )
            ) : activeMeta ? (
              <div
                className="VersionSnapshotModal__imageFrame mx-auto w-full"
                style={
                  tab === 'mobile'
                    ? {
                        maxWidth: `${SNAPSHOT_VIEWPORT_DIMENSIONS.mobile.width}px`,
                      }
                    : undefined
                }
              >
                <img
                  src={getSnapshotImageUrl(activeMeta.key)}
                  alt={`${docId}@${version._versionId} ${tab} snapshot`}
                  className="VersionSnapshotModal__image mx-auto block max-w-full rounded-sm border border-border bg-surface shadow-xs"
                />
              </div>
            ) : (
              <div className="VersionSnapshotModal__empty py-8 text-center text-sm text-muted">
                No stored {tab} snapshot for this version.
              </div>
            )}
          </div>
        </>
      )}
    </Dialog>
  );
}
