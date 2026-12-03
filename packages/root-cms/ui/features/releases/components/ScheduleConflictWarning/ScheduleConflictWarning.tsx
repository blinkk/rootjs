import {IconAlertTriangle} from '@tabler/icons-preact';
import {ChangeEvent} from 'preact/compat';
import {Checkbox} from '../../../../primitives/Checkbox/Checkbox.js';
import {cn} from '../../../../utils/classes.js';
import {formatDateTime} from '../../../../utils/time.js';
import type {DocScheduleConflict} from '../../schedule-conflicts.js';

/** Target operation being guarded by the conflict warning. */
export type ScheduleConflictTarget = 'doc' | 'release' | 'add-to-release';

/** Props for `ScheduleConflictWarning`. */
export interface ScheduleConflictWarningProps {
  /** Additional classes applied to the root element. */
  className?: string;
  /** Which scheduling flow is rendering this warning. */
  target: ScheduleConflictTarget;
  /** Conflicting schedules detected on one or more docs. */
  conflicts: DocScheduleConflict[];
  /** Whether the user has checked the acknowledgement checkbox. */
  acknowledged: boolean;
  /** Called when the user toggles the acknowledgement checkbox. */
  onAcknowledgedChange: (acknowledged: boolean) => void;
  /** Release ID being added to when `target` is `'add-to-release'`. */
  targetReleaseId?: string;
  /** Optional override for the acknowledgement checkbox label. */
  acknowledgeLabel?: string;
}

/**
 * Displays a warning when one or more docs already have a pending scheduled
 * publish (directly or via a scheduled release), and requires explicit user
 * acknowledgement before proceeding.
 */
export function ScheduleConflictWarning(props: ScheduleConflictWarningProps) {
  const {
    conflicts,
    target,
    acknowledged,
    onAcknowledgedChange,
    targetReleaseId,
  } = props;
  if (conflicts.length === 0) {
    return null;
  }

  const count = conflicts.length;
  const heading =
    target === 'doc'
      ? 'This doc is already scheduled'
      : count === 1
        ? '1 doc is already scheduled'
        : `${count} docs are already scheduled`;

  const description =
    target === 'doc'
      ? 'Scheduled publishes always publish the current draft, so multiple schedules on the same doc can publish edits earlier than intended.'
      : target === 'add-to-release' && targetReleaseId
        ? `Release ${targetReleaseId} is already scheduled. Scheduled publishes always publish the current draft, so multiple schedules on the same doc can publish edits earlier than intended.`
        : 'Scheduled publishes always publish the current draft, so multiple schedules on the same doc can publish edits earlier than intended.';

  const acknowledgeLabel =
    props.acknowledgeLabel ||
    (target === 'doc'
      ? 'I understand this doc already has a scheduled publish and want to schedule it anyway'
      : target === 'add-to-release'
        ? 'I understand and want to add to this scheduled release anyway'
        : 'I understand and want to schedule this release anyway');

  return (
    <div
      role="alert"
      className={cn(
        'ScheduleConflictWarning flex flex-col gap-2.5 rounded-md border border-solid border-warning-line bg-warning-soft px-3 py-2.5 text-sm leading-normal text-fg',
        props.className
      )}
    >
      <div className="ScheduleConflictWarning__header flex items-start gap-2">
        <IconAlertTriangle
          size={16}
          stroke={1.75}
          className="ScheduleConflictWarning__icon mt-0.5 shrink-0 text-warning"
        />
        <div className="ScheduleConflictWarning__content min-w-0 flex-1">
          <div className="ScheduleConflictWarning__title font-semibold text-strong">
            {heading}
          </div>
          <div className="ScheduleConflictWarning__description mt-0.5 text-pretty text-fg">
            {description}
          </div>
        </div>
      </div>

      <ul className="ScheduleConflictWarning__list m-0 flex max-h-44 list-disc flex-col gap-1 overflow-y-auto pl-6 text-xs text-fg">
        {conflicts.map((conflict) => (
          <ConflictListItems
            key={conflict.docId}
            conflict={conflict}
            showDocId={target !== 'doc'}
          />
        ))}
      </ul>

      <Checkbox
        className="ScheduleConflictWarning__acknowledge pt-0.5"
        label={acknowledgeLabel}
        checked={acknowledged}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          onAcknowledgedChange(e.currentTarget.checked);
        }}
      />
    </div>
  );
}

/** Renders the bullet item(s) describing a single doc's existing schedules. */
function ConflictListItems(props: {
  conflict: DocScheduleConflict;
  showDocId: boolean;
}) {
  const {conflict, showDocId} = props;
  const docPrefix = showDocId ? (
    <>
      <a
        className="ScheduleConflictWarning__docLink font-mono font-semibold text-link hover:underline"
        href={`/cms/content/${conflict.docId}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {conflict.docId}
      </a>
      {' — '}
    </>
  ) : null;

  return (
    <>
      {conflict.docSchedule && (
        <li className="ScheduleConflictWarning__item wrap-anywhere">
          {docPrefix}
          Scheduled to publish{' '}
          <span className="font-medium">
            {formatDateTime(conflict.docSchedule.scheduledAt)}
          </span>
          {conflict.docSchedule.scheduledBy
            ? ` by ${conflict.docSchedule.scheduledBy}`
            : ''}
        </li>
      )}
      {conflict.releases.map((release) => (
        <li
          key={`${conflict.docId}:${release.releaseId}`}
          className="ScheduleConflictWarning__item wrap-anywhere"
        >
          {docPrefix}
          Scheduled in release{' '}
          <a
            className="ScheduleConflictWarning__releaseLink font-mono font-semibold text-link hover:underline"
            href={`/cms/releases/${release.releaseId}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {release.releaseId}
          </a>{' '}
          (
          <span className="font-medium">
            {formatDateTime(release.scheduledAt)}
          </span>
          {release.scheduledBy ? ` by ${release.scheduledBy}` : ''})
        </li>
      ))}
    </>
  );
}
