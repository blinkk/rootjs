import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ComponentChildren,
  FunctionComponent,
  Ref,
} from 'preact';
import {forwardRef} from 'preact/compat';
import {cn} from '../../utils/classes.js';
import {Spinner} from '../Spinner/Spinner.js';

export type ButtonVariant =
  | 'default'
  | 'primary'
  | 'subtle'
  | 'danger'
  | 'danger-outline'
  | 'danger-subtle'
  | 'blue'
  | 'blue-light'
  | 'green';
export type ButtonSize = 'xs' | 'sm' | 'md';

/**
 * Classes shared by `Button` and `IconButton`: layout, focus ring, disabled
 * state, and a touch target of at least 40px on coarse pointers (an
 * invisible `::after`, so dense layouts don't shift). Resets the native
 * button padding (there's no preflight); sizes set their own.
 */
export const BUTTON_BASE_CLASSES =
  'relative m-0 inline-flex shrink-0 cursor-pointer select-none appearance-none items-center justify-center whitespace-nowrap rounded-sm font-sans font-semibold no-underline p-0 transition-colors ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ' +
  'disabled:pointer-events-none disabled:opacity-(--cms-disabled-opacity) aria-disabled:pointer-events-none aria-disabled:opacity-(--cms-disabled-opacity) ' +
  'pointer-coarse:after:absolute pointer-coarse:after:-inset-2';

/** Colors for each variant, shared by `Button` and `IconButton`. */
export const BUTTON_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  default:
    'border border-border-strong bg-surface text-fg shadow-sm hover:bg-surface-hover active:bg-surface-active',
  primary:
    'border border-transparent bg-primary text-on-primary hover:bg-primary-hover',
  subtle:
    'border border-transparent bg-transparent text-fg hover:bg-surface-hover active:bg-surface-active',
  danger:
    'border border-transparent bg-button-red text-inverse hover:bg-button-red-hover',
  'danger-outline':
    'border border-button-red bg-transparent text-button-red hover:bg-button-red-soft/35',
  'danger-subtle':
    'border border-transparent bg-transparent text-button-red hover:bg-button-red-soft',
  blue: 'border border-transparent bg-button-blue text-inverse hover:bg-button-blue-hover',
  'blue-light':
    'border border-transparent bg-button-blue-soft text-button-blue-soft-text hover:bg-button-blue-soft-hover/65',
  green:
    'border border-transparent bg-button-green text-inverse hover:bg-button-green-hover',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-control-xs gap-1 px-2 text-sm',
  sm: 'h-control-sm gap-1.5 px-3 text-sm',
  md: 'h-control-md gap-2 px-4 text-base',
};

/** Sizes the icon slots' svgs, so callers don't pass `size` to each icon. */
const ICON_SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: '*:size-3.5',
  sm: '*:size-4',
  md: '*:size-4',
};

interface ButtonOwnProps {
  /**
   * Default `default`.
   *
   * - `default`: bordered; the everyday button.
   * - `primary`: filled black; the main action of a view.
   * - `subtle`: no border until hovered; toolbars and dense rows.
   * - `danger`: filled red; destructive actions. `danger-outline` (red
   *   border and text) and `danger-subtle` (red text, no border) are its
   *   quieter forms, e.g. "Disconnect" or "Delete group".
   * - `blue`: filled blue, and `blue-light` (pale blue fill, blue text),
   *   e.g. "Select" and "Unselect" in pickers.
   * - `green`: filled green; confirming or opening a sheet, e.g. "Accept
   *   changes".
   *
   * The colored variants keep the look of the Mantine buttons they replace
   * (Mantine's `red`, `blue` and `green` at shade 6).
   */
  variant?: ButtonVariant;
  /** Height: `xs` 24px, `sm` 28px, `md` 36px. Default `sm`. */
  size?: ButtonSize;
  /** Icon before the label, e.g. `<IconPlus />`. Sized by the button. */
  icon?: ComponentChildren;
  /** Icon after the label. */
  iconRight?: ComponentChildren;
  /** Shows a spinner in place of `icon` and disables the button. */
  loading?: boolean;
  /** Stretches the button to its container's width. */
  fullWidth?: boolean;
  className?: string;
  children?: ComponentChildren;
}

type ButtonAsButton = ButtonOwnProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof ButtonOwnProps> & {
    href?: undefined;
  };

type ButtonAsLink = ButtonOwnProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof ButtonOwnProps> & {
    /** Renders the button as a link. */
    href: string;
    disabled?: boolean;
  };

export type ButtonProps = ButtonAsButton | ButtonAsLink;

/**
 * A button, or a link styled as one when `href` is set. Replaces Mantine's
 * `Button`; see `Button.gallery.tsx` for every variant.
 *
 * ```tsx
 * <Button variant="primary" icon={<IconRocket />} loading={saving}>
 *   Publish
 * </Button>
 * <Button href="/cms/releases" variant="subtle">All releases</Button>
 * ```
 */
// `forwardRef` wraps props in `Omit<P, 'ref'>`, which collapses the
// button/link union to their shared keys, so the result is re-typed.
export const Button = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps
>((props, ref) => {
  const {
    variant = 'default',
    size = 'sm',
    icon,
    iconRight,
    loading = false,
    fullWidth = false,
    className,
    children,
    ...rest
  } = props;

  const classes = cn(
    'Button',
    `Button--variant-${variant}`,
    `Button--size-${size}`,
    fullWidth && 'Button--fullWidth',
    BUTTON_BASE_CLASSES,
    BUTTON_VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    fullWidth && 'w-full',
    className
  );

  const content = (
    <>
      {loading ? (
        <Spinner size="sm" label={null} className="Button__spinner" />
      ) : (
        icon && (
          <span
            className={cn(
              'Button__icon flex shrink-0',
              ICON_SIZE_CLASSES[size]
            )}
            aria-hidden="true"
          >
            {icon}
          </span>
        )
      )}
      {children !== undefined && children !== null && (
        <span className="Button__label truncate">{children}</span>
      )}
      {iconRight && (
        <span
          className={cn(
            'Button__iconRight flex shrink-0',
            ICON_SIZE_CLASSES[size]
          )}
          aria-hidden="true"
        >
          {iconRight}
        </span>
      )}
    </>
  );

  if (rest.href !== undefined) {
    const {disabled, href, ...anchorProps} = rest as ButtonAsLink;
    const inactive = disabled || loading;
    return (
      <a
        {...(anchorProps as any)}
        ref={ref as Ref<HTMLAnchorElement>}
        href={inactive ? undefined : href}
        aria-disabled={inactive || undefined}
        aria-busy={loading || undefined}
        className={classes}
      >
        {content}
      </a>
    );
  }

  const {type = 'button', disabled, ...buttonProps} = rest as ButtonAsButton;
  return (
    <button
      {...buttonProps}
      ref={ref as Ref<HTMLButtonElement>}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={classes}
    >
      {content}
    </button>
  );
}) as unknown as FunctionComponent<
  ButtonProps & {ref?: Ref<HTMLButtonElement | HTMLAnchorElement>}
>;
