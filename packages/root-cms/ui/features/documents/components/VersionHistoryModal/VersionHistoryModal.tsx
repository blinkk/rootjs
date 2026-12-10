import {
  IconArrowUpRight,
  IconCopy,
  IconDots,
  IconEye,
  IconGitCompare,
  IconHistory,
} from '@tabler/icons-preact';
import {QueryDocumentSnapshot} from 'firebase/firestore';
import {useEffect, useRef, useState} from 'preact/hooks';
import {getSnapshotImageUrl} from '../../../../../shared/snapshots.js';
import {lazyComponent} from '../../../../app/lazy-component.js';
import {Text} from '../../../../components/Text/Text.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {Checkbox} from '../../../../primitives/Checkbox/Checkbox.js';
import {IconButton} from '../../../../primitives/IconButton/IconButton.js';
import {Menu, MenuDivider, MenuItem} from '../../../../primitives/Menu/Menu.js';
import type {ContextModalProps} from '../../../../primitives/modals/ModalsProvider.js';
import {SegmentedControl} from '../../../../primitives/SegmentedControl/SegmentedControl.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../../primitives/Table/Table.js';
import {showNotification} from '../../../../primitives/Toast/toastStore.js';
import {Tooltip} from '../../../../primitives/Tooltip/Tooltip.js';
import {notifyErrors} from '../../../../utils/notifications.js';
import {withTimeout} from '../../../../utils/with-timeout.js';
import {useCopyDocModal} from '../../../collections/components/CopyDocModal/useCopyDocModal.js';
import {testCollectionSupportsSnapshots} from '../../../snapshots/snapshots-utils.js';
import {UserAvatar} from '../../../users/UserAvatar/UserAvatar.js';
import {UserTag} from '../../../users/UserTag/UserTag.js';
import {useUserProfile} from '../../../users/useUserProfile.js';
import {
  Version,
  cmsListVersions,
  cmsReadDocVersion,
  cmsRestoreVersion,
} from '../../doc.js';
import {
  DOC_RESTORED_EVENT,
  type DocRestoredEventDetail,
  VERSION_HISTORY_MODAL_ID,
} from './useVersionHistoryModal.js';

const PAGE_SIZE = 50;

const VersionSnapshotModal = lazyComponent(() =>
  import('../../../snapshots/components/VersionSnapshotModal/VersionSnapshotModal.js').then(
    (m) => m.VersionSnapshotModal
  )
);

export interface VersionHistoryModalProps {
  [key: string]: unknown;
  docId: string;
  onRestore?: (data: {version: Version}) => any;
}

/**
 * Renders a version author's avatar and display name (falling back to the
 * email local part), with an interactive `UserTag` hover card showing their
 * full email.
 */
function VersionAuthor(props: {email: string}) {
  const email = props.email || 'Unknown';
  const {profile} = useUserProfile(email);
  const displayName = profile?.displayName || email.split('@')[0] || email;
  return (
    <UserTag
      className="VersionHistoryModal__user inline-flex shrink-0 items-center gap-1.5 font-medium text-fg"
      email={email}
    >
      <UserAvatar
        className="VersionHistoryModal__userAvatar shrink-0"
        email={email}
        size={18}
        withTooltip={false}
      />
      <span className="VersionHistoryModal__userName">{displayName}</span>
    </UserTag>
  );
}

export function VersionHistoryModal(
  modalProps: ContextModalProps<VersionHistoryModalProps>
) {
  const {innerProps: props, context, id} = modalProps;
  const docId = props.docId;
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selectedVersions, setSelectedVersions] = useState<string[]>([]);
  const [showPublishedOnly, setShowPublishedOnly] = useState(false);
  const [previewVersion, setPreviewVersion] = useState<Version | null>(null);
  const cursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const copyDocModal = useCopyDocModal({fromDocId: docId});
  const supportsSnapshots = testCollectionSupportsSnapshots(
    docId.split('/')[0]
  );

  const dateFormat = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  async function fetchVersions() {
    setLoading(true);
    await notifyErrors(async () => {
      const [result, draftDoc] = await withTimeout(
        Promise.all([
          cmsListVersions(docId, {limit: PAGE_SIZE}),
          cmsReadDocVersion(docId, 'draft'),
        ]),
        undefined,
        'loading version history'
      );

      cursorRef.current = result.lastDoc;
      setHasMore(result.hasMore);

      // Add a virtual "draft" version at the top.
      const draftVersion: Version = {
        _versionId: 'draft',
        sys: {
          modifiedAt:
            draftDoc?.sys?.modifiedAt || ({toDate: () => new Date()} as any),
          modifiedBy: draftDoc?.sys?.modifiedBy || 'Unknown',
        },
      } as any;
      setVersions([draftVersion, ...result.versions]);
      setSelectedVersions(['draft']);
    });
    setLoading(false);
  }

  async function loadMore() {
    if (!hasMore || loadingMore) return;
    setLoadingMore(true);
    await notifyErrors(async () => {
      const result = await withTimeout(
        cmsListVersions(docId, {
          limit: PAGE_SIZE,
          cursor: cursorRef.current!,
        }),
        undefined,
        'loading version history'
      );
      cursorRef.current = result.lastDoc;
      setHasMore(result.hasMore);
      setVersions((prev) => [...prev, ...result.versions]);
    });
    setLoadingMore(false);
  }

  async function restore(version: Version) {
    await cmsRestoreVersion(docId, version);
    showNotification({
      title: 'Saved!',
      message: `Restored ${docId} to ${dateFormat.format(
        version.sys.modifiedAt.toDate()
      )}.`,
      autoClose: 5000,
    });
    window.dispatchEvent(
      new CustomEvent<DocRestoredEventDetail>(DOC_RESTORED_EVENT, {
        detail: {docId},
      })
    );
    if (props.onRestore) {
      props.onRestore({version});
    }
  }

  function copyToNewDoc(version: Version) {
    let label = `${docId}@${version._versionId}`;
    const modifiedAt = version.sys?.modifiedAt?.toDate();
    if (modifiedAt) {
      const isoDate = formatIsoDate(modifiedAt);
      label = `${docId}@${isoDate}`;
    }
    copyDocModal.open({
      fields: version.fields || {},
      fromLabel: label,
      onSuccess: () => {
        context.closeModal(id);
      },
    });
  }

  function toggleVersion(versionId: string) {
    if (selectedVersions.includes(versionId)) {
      setSelectedVersions(selectedVersions.filter((id) => id !== versionId));
    } else if (selectedVersions.length < 2) {
      setSelectedVersions([...selectedVersions, versionId]);
    }
  }

  function getCompareUrl() {
    if (selectedVersions.length !== 2) {
      return '#';
    }
    const v1 = versions.find((v) => v._versionId === selectedVersions[0]);
    const v2 = versions.find((v) => v._versionId === selectedVersions[1]);
    if (!v1 || !v2) {
      return '#';
    }

    // Keep the older version on the left (`versions` is sorted newest-first).
    const idx1 = versions.indexOf(v1);
    const idx2 = versions.indexOf(v2);
    const left = idx1 > idx2 ? v1 : v2;
    const right = idx1 > idx2 ? v2 : v1;

    const leftParam = toUrlParam(docId, left._versionId);
    const rightParam = toUrlParam(docId, right._versionId);
    return `/cms/compare?left=${leftParam}&right=${rightParam}`;
  }

  function getCompareWithDraftUrl(version: Version) {
    const leftParam = toUrlParam(docId, version._versionId);
    const rightParam = toUrlParam(docId, 'draft');
    return `/cms/compare?left=${leftParam}&right=${rightParam}`;
  }

  useEffect(() => {
    fetchVersions();
  }, []);

  const filteredVersions = versions.filter((v) => {
    if (v._versionId === 'draft') {
      return true;
    }
    if (!showPublishedOnly) {
      return true;
    }
    return v.tags?.includes('published');
  });

  const hasPublishedVersions = versions.some((v) =>
    v.tags?.includes('published')
  );

  const hasAnyStoredSnapshot =
    supportsSnapshots &&
    filteredVersions.some((v) =>
      Boolean(v.snapshots?.thumbnail?.key || v.snapshots?.desktop?.key)
    );

  if (loading) {
    return (
      <div className="VersionHistoryModal VersionHistoryModal--loading flex justify-center py-6">
        <Spinner size="lg" />
      </div>
    );
  }

  const canCompare = selectedVersions.length === 2;
  const remainingToSelect = Math.max(0, 2 - selectedVersions.length);

  return (
    <div className="VersionHistoryModal">
      <div className="VersionHistoryModal__actions flex flex-wrap items-center justify-between gap-3">
        <div className="VersionHistoryModal__compareGroup flex flex-wrap items-center gap-2.5">
          {canCompare ? (
            <Button
              variant="blue"
              size="sm"
              href={getCompareUrl()}
              target="_blank"
              iconRight={<IconArrowUpRight />}
            >
              Compare (2)
            </Button>
          ) : (
            <Button
              variant="blue"
              size="sm"
              disabled
              iconRight={<IconArrowUpRight />}
            >
              Compare
            </Button>
          )}
          {!canCompare && (
            <span className="VersionHistoryModal__compareHint text-xs text-muted">
              Select {remainingToSelect} more to compare
            </span>
          )}
        </div>

        {hasPublishedVersions && (
          <SegmentedControl
            aria-label="Filter versions"
            size="xs"
            value={showPublishedOnly ? 'published' : 'all'}
            onValueChange={(val) => setShowPublishedOnly(val === 'published')}
            data={[
              {value: 'all', label: 'All'},
              {value: 'published', label: 'Published'},
            ]}
          />
        )}
      </div>

      {filteredVersions.length === 0 ? (
        <Text className="VersionHistoryModal__versionsEmpty mt-5" size="body">
          <p>No versions found.</p>
          <p className="VersionHistoryModal__versionsEmpty__developer mt-2.5 text-sm italic">
            For developers: Configure the Root.js cron job to populate versions.
          </p>
        </Text>
      ) : (
        <>
          <Table
            hover
            className="VersionHistoryModal__versions mt-3"
            label="Versions"
          >
            <TableHead>
              <TableRow>
                <TableHeaderCell className="w-9">
                  <span className="sr-only">Select</span>
                </TableHeaderCell>
                {hasAnyStoredSnapshot && (
                  <TableHeaderCell className="w-16">Preview</TableHeaderCell>
                )}
                <TableHeaderCell>Version</TableHeaderCell>
                <TableHeaderCell className="w-20 text-right">
                  <span className="sr-only">Actions</span>
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredVersions.map((version) => {
                const isDraft = version._versionId === 'draft';
                const isPublished = Boolean(
                  version.tags?.includes('published')
                );
                const isSelected = selectedVersions.includes(
                  version._versionId
                );
                const isDisabled = !isSelected && selectedVersions.length >= 2;
                const modifiedAt = dateFormat.format(
                  version.sys.modifiedAt.toDate()
                );
                const releaseTag = version.tags?.find((tag) =>
                  tag.startsWith('release:')
                );
                const releaseId = releaseTag?.replace('release:', '');
                const thumbKey =
                  version.snapshots?.thumbnail?.key ||
                  version.snapshots?.desktop?.key;

                return (
                  <TableRow key={version._versionId}>
                    <TableCell className="align-middle">
                      <Checkbox
                        aria-label={`Select version ${modifiedAt}`}
                        checked={isSelected}
                        disabled={isDisabled}
                        onChange={() => toggleVersion(version._versionId)}
                        className="VersionHistoryModal__versions__checkbox"
                      />
                    </TableCell>

                    {hasAnyStoredSnapshot && (
                      <TableCell className="align-middle">
                        {thumbKey ? (
                          <button
                            type="button"
                            onClick={() => setPreviewVersion(version)}
                            aria-label={`Preview snapshot for ${modifiedAt}`}
                            className="VersionHistoryModal__snapshotThumb block h-10 w-14 cursor-pointer overflow-hidden rounded-sm border border-solid border-border bg-surface-hover p-0 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
                          >
                            <img
                              src={getSnapshotImageUrl(thumbKey)}
                              alt=""
                              loading="lazy"
                              className="block size-full object-cover object-top"
                            />
                          </button>
                        ) : (
                          <div
                            aria-hidden="true"
                            className="VersionHistoryModal__snapshotEmpty flex h-10 w-14 items-center justify-center rounded-sm border border-border bg-surface-hover text-xs text-subtle"
                          >
                            —
                          </div>
                        )}
                      </TableCell>
                    )}

                    <TableCell className="w-full max-w-0 align-middle">
                      <div className="VersionHistoryModal__versions__modifiedAt flex flex-wrap items-center gap-1.5">
                        {supportsSnapshots ? (
                          <button
                            type="button"
                            onClick={() => setPreviewVersion(version)}
                            className="VersionHistoryModal__versions__modifiedAt__text cursor-pointer appearance-none border-0 bg-transparent p-0 text-left font-sans text-sm font-medium text-fg hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                          >
                            {modifiedAt}
                          </button>
                        ) : (
                          <span className="VersionHistoryModal__versions__modifiedAt__text text-sm font-medium text-fg">
                            {modifiedAt}
                          </span>
                        )}
                        {isDraft && (
                          <span className="VersionHistoryModal__draftLabel text-xs font-medium text-warning">
                            · Latest draft
                          </span>
                        )}
                        {!isDraft && isPublished && (
                          <span className="VersionHistoryModal__publishedLabel text-xs font-medium text-success">
                            · Published
                          </span>
                        )}
                      </div>

                      <div className="VersionHistoryModal__meta mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted">
                        <VersionAuthor email={version.sys.modifiedBy} />
                        {version.publishMessage ? (
                          <Tooltip
                            label={
                              releaseId
                                ? `${version.publishMessage} (${releaseId})`
                                : version.publishMessage
                            }
                            placement="bottom"
                          >
                            <span className="VersionHistoryModal__message min-w-0 truncate">
                              — {version.publishMessage}
                              {releaseId ? ` (${releaseId})` : ''}
                            </span>
                          </Tooltip>
                        ) : (
                          releaseId && (
                            <span className="VersionHistoryModal__release min-w-0 truncate">
                              ({releaseId})
                            </span>
                          )
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="align-middle">
                      <div className="VersionHistoryModal__versions__buttons flex items-center justify-end gap-1">
                        {supportsSnapshots && (
                          <Tooltip label="Preview version" placement="left">
                            <IconButton
                              size="xs"
                              variant="subtle"
                              label={`Preview version from ${modifiedAt}`}
                              onClick={() => setPreviewVersion(version)}
                              className="VersionHistoryModal__previewButton"
                            >
                              <IconEye />
                            </IconButton>
                          </Tooltip>
                        )}
                        {!isDraft ? (
                          <Menu
                            placement="bottom-end"
                            trigger={
                              <IconButton
                                size="xs"
                                variant="subtle"
                                label={`Actions for version ${modifiedAt}`}
                                className="VersionHistoryModal__menuButton"
                              >
                                <IconDots />
                              </IconButton>
                            }
                          >
                            {supportsSnapshots && (
                              <MenuItem
                                icon={<IconEye />}
                                onClick={() => setPreviewVersion(version)}
                              >
                                Preview version
                              </MenuItem>
                            )}
                            <MenuItem
                              icon={<IconGitCompare />}
                              href={getCompareWithDraftUrl(version)}
                              target="_blank"
                            >
                              Compare with latest
                            </MenuItem>
                            <MenuDivider />
                            <MenuItem
                              icon={<IconHistory />}
                              onClick={() => restore(version)}
                            >
                              Restore version
                            </MenuItem>
                            <MenuItem
                              icon={<IconCopy />}
                              onClick={() => copyToNewDoc(version)}
                            >
                              Copy to new doc…
                            </MenuItem>
                          </Menu>
                        ) : (
                          supportsSnapshots && (
                            <span
                              aria-hidden="true"
                              className="size-control-xs shrink-0"
                            />
                          )
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {hasMore && (
            <div className="VersionHistoryModal__loadMore flex justify-center py-3">
              <Button variant="subtle" loading={loadingMore} onClick={loadMore}>
                Load more versions
              </Button>
            </div>
          )}
        </>
      )}
      {supportsSnapshots && (
        <VersionSnapshotModal
          open={Boolean(previewVersion)}
          onClose={() => setPreviewVersion(null)}
          docId={docId}
          version={previewVersion}
          onRestore={(v) => {
            setPreviewVersion(null);
            restore(v);
          }}
        />
      )}
    </div>
  );
}

function toUrlParam(docId: string, versionId: string): string {
  return encodeURIComponent(`${docId}@${versionId}`)
    .replaceAll('%2F', '/')
    .replaceAll('%40', '@');
}

function formatIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

VersionHistoryModal.id = VERSION_HISTORY_MODAL_ID;
