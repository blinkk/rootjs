import {IconAlertTriangle, IconX} from '@tabler/icons-preact';
import {useMemo} from 'preact/hooks';
import {
  CRON_JOB_LABELS,
  type CronJobFailure,
} from '../../../shared/cron-status.js';
import {useCronFailures} from '../../features/logs/cron-failures.js';
import {useLocalStorage} from '../../hooks/useLocalStorage.js';
import {IconButton} from '../../primitives/IconButton/IconButton.js';

/**
 * Builds a stable signature for the current set of unacknowledged failures so
 * dismissing the banner hides it until a new or different failure occurs.
 */
function getFailuresSignature(failures: CronJobFailure[]): string {
  return failures
    .map((f) => `${f.job}:${f.firstFailedAt}:${f.message}`)
    .sort()
    .join('|');
}

/** Formats the banner summary for one or more failing background jobs. */
function formatBannerMessage(failures: CronJobFailure[]): string {
  if (failures.length === 1) {
    const label = CRON_JOB_LABELS[failures[0].job];
    return label ? `${label} is failing.` : '1 background job is failing.';
  }
  return `${failures.length} background jobs are failing.`;
}

/**
 * Returns whether the background job failures warning banner should be
 * displayed for the current admin user.
 */
export function useCronFailuresBanner() {
  const projectId = window.__ROOT_CTX.rootConfig.projectId || 'default';
  const allFailures = useCronFailures();
  const failures = useMemo(
    () => allFailures.filter((failure) => !failure.acknowledgedBy),
    [allFailures]
  );
  const [dismissedSignature, setDismissedSignature] = useLocalStorage<
    string | null
  >(`root-cms::dismissed-cron-failures-banner::${projectId}`, null);
  const signature = useMemo(
    () => (failures.length > 0 ? getFailuresSignature(failures) : null),
    [failures]
  );
  const visible = Boolean(signature && dismissedSignature !== signature);
  return {
    visible,
    failures,
    dismiss: () => {
      if (signature) {
        setDismissedSignature(signature);
      }
    },
  };
}

/**
 * Admin-only dismissible banner alerting when one or more background jobs
 * (e.g. search index updates or scheduled publishing) are failing.
 */
export function CronFailuresBanner(props: {
  failures: CronJobFailure[];
  onDismiss: () => void;
}) {
  return (
    <div
      className="CronFailuresBanner pointer-events-auto flex w-full max-w-full items-center gap-2 rounded-md border border-warning-line bg-warning-soft px-3 py-1.5 text-sm text-fg shadow-md sm:w-auto"
      role="status"
    >
      <IconAlertTriangle
        size={16}
        stroke={1.75}
        className="CronFailuresBanner__icon shrink-0 text-warning"
        aria-hidden="true"
      />
      <span className="CronFailuresBanner__message min-w-0 flex-1 truncate">
        {formatBannerMessage(props.failures)}{' '}
        <a
          className="CronFailuresBanner__link font-semibold text-strong underline hover:text-link"
          href="/cms/settings#site-admin"
        >
          View details
        </a>
      </span>
      <IconButton
        className="CronFailuresBanner__dismiss shrink-0"
        label="Dismiss"
        size="xs"
        tooltip={false}
        onClick={props.onDismiss}
      >
        <IconX size={14} stroke={1.75} />
      </IconButton>
    </div>
  );
}
