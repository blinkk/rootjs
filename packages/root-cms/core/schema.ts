import type {AspectRatio} from '../shared/aspect-ratio.js';
import type {PasswordHash} from '../shared/password.js';
import {type CollectionPublishingOptions} from '../shared/publish-checks.js';
import type {RichTextParagraphSizeOption} from '../shared/richtext.js';

export type {AspectRatio} from '../shared/aspect-ratio.js';
export type {PasswordHash, PasswordHashAlgorithm} from '../shared/password.js';

export type {
  CollectionPublishingOptions,
  PublishCheckConfig,
  PublishCheckLevel,
} from '../shared/publish-checks.js';

export interface CommonFieldProps {
  /** The type that defines the structure of the field and its UI component. */
  type: string;
  /** The ID provides a key for the field in the data. */
  id?: string;
  /** The label that appears in the CMS UI. */
  label?: string;
  /** The help text that appears below the field in the CMS UI. */
  help?: string;
  /** The placeholder text that appears in the field input. */
  placeholder?: string;
  default?: any;
  /** Hides the entire field in the CMS UI. */
  hidden?: boolean;
  /** Deprecates the field. Deprecated fields are suppressed when empty in the CMS UI, and are flagged as deprecated in the field's type definition. */
  deprecated?: boolean;
  /** Hides just the field label in the CMS UI. */
  hideLabel?: boolean;
  /**
   * Only shows the field in the CMS UI when the value of a sibling field
   * matches a condition. When an array of conditions is provided, all of them
   * must match. Data for a hidden field is preserved.
   *
   * ```ts
   * schema.object({
   *   fields: [
   *     schema.boolean({id: 'showCta', checkboxLabel: 'Show CTA'}),
   *     schema.string({id: 'ctaLabel', showWhen: {field: 'showCta'}}),
   *     schema.oneOf({id: 'media', types: [ImageSchema, VideoSchema]}),
   *     schema.boolean({
   *       id: 'autoplay',
   *       showWhen: {field: 'media._type', equals: 'Video'},
   *     }),
   *   ],
   * });
   * ```
   */
  showWhen?: FieldCondition | FieldCondition[];
  /**
   * Whether editors can set "localized values" for the field, i.e. override
   * the field's value for specific locales. Defaults to `true` for fields
   * with a single value (e.g. strings, images, files and references) and
   * `false` for `object`, `array` and `oneof` fields, whose localized values
   * would duplicate the field's entire contents for each locale. Has no
   * effect for sites with a single locale.
   */
  localizable?: boolean;
}

/**
 * A condition that tests the value of a sibling field. Only one comparison
 * operator should be set. When no operator is set, the condition matches if
 * the sibling value is truthy (e.g. a checked boolean field).
 */
export interface FieldCondition {
  /**
   * The ID of the sibling field to test. Dot-paths are supported for nested
   * values, e.g. `media._type` or `cta.variant`.
   */
  field: string;
  /** Matches if the sibling value strictly equals this value. */
  equals?: any;
  /** Matches if the sibling value does not strictly equal this value. */
  notEquals?: any;
  /** Matches if the sibling value is one of these values. */
  in?: any[];
  /** Matches if the sibling value is not one of these values. */
  notIn?: any[];
  /**
   * When `true`, matches if the sibling value is non-empty. When `false`,
   * matches if the sibling value is empty (`undefined`, `null`, `''`, or an
   * empty array).
   */
  exists?: boolean;
}

/**
 * Sources the selectable values for a field from a field within another CMS
 * document.
 *
 * Use this when a set of allowed values is managed centrally in the CMS (e.g. a
 * list of feature flags defined in a global module) and you want other fields
 * to pick from that list instead of typing free-form strings.
 *
 * Example: source a `flag` select's options from the `name` of each item in
 * the `flags` array of the `GlobalModules/flags` document.
 *
 * ```ts
 * schema.select({
 *   id: 'flag',
 *   source: {
 *     doc: 'GlobalModules/flags',
 *     field: 'flags',
 *     valueKey: 'name',
 *     helpKey: 'description',
 *   },
 *   creatable: true,
 * });
 * ```
 */
export interface DocumentSource {
  /**
   * The document to source values from, in `<collection>/<slug>` format, e.g.
   * `GlobalModules/flags`.
   */
  doc: string;
  /**
   * The field within the document that holds the values, e.g. `flags`. This is
   * usually an array; for an array of objects use `valueKey`/`labelKey` to map
   * each item, and for an array of strings each string is used directly.
   */
  field: string;
  /**
   * The key on each item to use as the stored value, e.g. `name`. Dot-paths are
   * supported for nested keys (e.g. `meta.id`). Omit for arrays of strings.
   */
  valueKey?: string;
  /**
   * The key on each item to use as the display label, e.g. `name`. Dot-paths
   * are supported. Defaults to `valueKey`.
   */
  labelKey?: string;
  /**
   * The key on each item to use as secondary help text, shown in a smaller,
   * dimmed line beneath the label in the dropdown, e.g. `description`. Dot-paths
   * are supported.
   */
  helpKey?: string;
}

/**
 * The source of selectable values for a field. Currently only a CMS document
 * source is supported; other source types may be added in the future.
 */
export type FieldValueSource = DocumentSource;

export type StringField = CommonFieldProps & {
  type: 'string';
  default?: string;
  translate?: boolean;
  /**
   * The UI variant to use for the string field.
   * - `input`: A single-line text input (default).
   * - `textarea`: A multi-line textarea.
   * - `json`: A multi-line textarea that validates and auto-formats JSON on
   *   blur. The value is still stored as a string.
   */
  variant?: 'input' | 'textarea' | 'json';
  /** For textarea variant, the maximum number of rows of text to show. */
  maxRows?: number;
  /**
   * For textarea variant, set to `true` to allow the textarea to automatically
   * resize its height based on its content.
   */
  autosize?: boolean;
};

export function string(field: Omit<StringField, 'type'>): StringField {
  return {type: 'string', ...field};
}

export type NumberField = CommonFieldProps & {
  type: 'number';
  default?: number;
};

export function number(field: Omit<NumberField, 'type'>): NumberField {
  return {type: 'number', ...field};
}

/**
 * A field for securely storing a password.
 *
 * The password is hashed in the CMS UI before it is saved, so the plain text
 * value is never written to the db. The stored value is a {@link PasswordHash}
 * containing the algorithm, salt and hash. Use `verifyPassword()` from
 * `@blinkk/root-cms` (or `RootCMSClient.verifyPassword()`) to check whether a
 * candidate password matches.
 *
 * ```ts
 * schema.password({id: 'password', label: 'Password'});
 *
 * // Server-side:
 * const ok = await cmsClient.verifyPassword(doc.fields.password, input);
 * ```
 */
export type PasswordField = CommonFieldProps & {
  type: 'password';
  /** Password fields cannot have a default value. */
  default?: never;
  /** The minimum number of characters required when setting a password. */
  minLength?: number;
  /**
   * The number of PBKDF2 iterations to use when hashing. Defaults to 600,000.
   * Higher values are slower to compute and slower to brute force.
   */
  iterations?: number;
};

export function password(field: Omit<PasswordField, 'type'>): PasswordField {
  return {type: 'password', ...field};
}

/** The value stored in the db for a {@link PasswordField}. */
export type PasswordFieldValue = PasswordHash;

function validateTimezone(timezone?: string): string | undefined {
  if (!timezone) {
    return undefined;
  }
  if (timezone === 'UTC') {
    return timezone;
  }
  const timezones = Intl.supportedValuesOf('timeZone');
  if (!timezones.includes(timezone)) {
    console.warn(
      `Invalid timezone: "${timezone}". Must be a valid IANA timezone identifier (e.g. "America/Los_Angeles").`
    );
    return undefined;
  }
  return timezone;
}

export type DateField = CommonFieldProps & {
  type: 'date';
  default?: string;
};

export function date(field: Omit<DateField, 'type'>): DateField {
  return {type: 'date', ...field};
}

export type DateTimeField = CommonFieldProps & {
  type: 'datetime';
  default?: string;
  /**
   * Timezone to use for the datetime field. If set, the field will be limited to
   * this timezone. Example: America/Los_Angeles.
   */
  timezone?: string;
};

export function datetime(field: Omit<DateTimeField, 'type'>): DateTimeField {
  const timezone = validateTimezone(field.timezone);
  return {type: 'datetime', ...field, timezone};
}

export type BooleanField = CommonFieldProps & {
  type: 'boolean';
  default?: boolean;
  checkboxLabel?: string;
};

export function boolean(field: Omit<BooleanField, 'type'>): BooleanField {
  return {type: 'boolean', ...field};
}

export type SelectField = CommonFieldProps & {
  type: 'select';
  default?: string;
  /** A static list of options to choose from. */
  options?: Array<{value: string; label?: string}> | string[];
  /**
   * Dynamically source the options from a field in another CMS document,
   * instead of the static `options` list. See {@link DocumentSource}.
   */
  source?: FieldValueSource;
  /**
   * Whether to allow the user to enter arbitrary values that aren't in the
   * options/source list. Defaults to `false`.
   */
  creatable?: boolean;
  translate?: boolean;
  searchable?: boolean;
};

export function select(field: Omit<SelectField, 'type'>): SelectField {
  return {type: 'select', ...field};
}

export type MultiSelectField = Omit<SelectField, 'type'> & {
  type: 'multiselect';
};

export function multiselect(
  field: Omit<MultiSelectField, 'type'>
): MultiSelectField {
  return {type: 'multiselect', ...field};
}

export type ImageField = CommonFieldProps & {
  type: 'image';
  translate?: boolean;
  /** List of supported exts, e.g. `['.mp4']`. */
  exts?: string[];
  /**
   * Cache-control header to set on the GCS object.
   */
  cacheControl?: string;
  /** Set to `false` to disable the alt text input. */
  alt?: boolean;
  /**
   * The recommended aspect ratio for images and videos uploaded to the field,
   * e.g. `'16:9'`, `'4/3'` or `1.5`. Pass a list to allow multiple ratios.
   *
   * When an uploaded image or video doesn't match, the CMS shows a warning
   * that the user can dismiss (stored in the field's `@<id>` metadata as
   * `ignoreAspectRatioWarning: true`). The image editor also defaults its crop
   * box to the recommended aspect ratio.
   */
  aspectRatio?: AspectRatio | AspectRatio[];
};

export function image(field: Omit<ImageField, 'type'>): ImageField {
  return {type: 'image', ...field};
}

export type FileField = CommonFieldProps & {
  type: 'file';
  /** List of supported exts, e.g. `['.mp4']`. */
  exts?: string[];
  /**
   * Whether to preserve the final serving filename when a user uploads a file.
   * By default, the filename is hashed for obfuscation purposes.
   */
  preserveFilename?: boolean;
  /**
   * Cache-control header to set on the GCS object.
   */
  cacheControl?: string;
  /** Set to `false` to disable the alt text input. */
  alt?: boolean;
  /**
   * The recommended aspect ratio for images and videos uploaded to the field,
   * e.g. `'16:9'`, `'4/3'` or `1.5`. Pass a list to allow multiple ratios.
   *
   * When an uploaded image or video doesn't match, the CMS shows a warning
   * that the user can dismiss (stored in the field's `@<id>` metadata as
   * `ignoreAspectRatioWarning: true`). The image editor also defaults its crop
   * box to the recommended aspect ratio.
   */
  aspectRatio?: AspectRatio | AspectRatio[];
};

export function file(field: Omit<FileField, 'type'>): FileField {
  return {type: 'file', ...field};
}

export type ObjectField = CommonFieldProps & {
  type: 'object';
  fields: FieldWithId[];
  /** Defaults to "drawer". */
  variant?: 'drawer' | 'inline';
  /** Options for the "drawer" variant. */
  drawerOptions?: {
    /** Whether the drawer should initialize to the "collapsed" state. */
    collapsed?: boolean;
    /**
     * Whether to render the drawer "inline" (this removes borders from the
     * toggle button).
     */
    inline?: boolean;
  };
};

export function object(field: Omit<ObjectField, 'type'>): ObjectField {
  return {type: 'object', ...field};
}

export type ArrayField = CommonFieldProps & {
  type: 'array';
  default?: any[];
  /**
   * Default value to use when a new array item is added in the CMS UI.
   */
  itemDefault?: Record<string, any>;
  /**
   * String format for the preview line of an item in the array. Placeholder
   * values should use brackets, e.g. `m{_index:02}: {_type}`.
   *
   * Multiple values can be provided, in which case the first preview line with
   * no missing placeholder values will be used.
   *
   * Built-in placeholder values:
   * - {_index}: The 0-based index.
   * - {_index:02}: A left-padded version of _index to 2 digits.
   * - {_index:03}: A left-padded version of _index to 3 digits.
   * - {_type}: For array of one-of fields, the type of the selected field.
   */
  preview?: string | string[];
  // NOTE(stevenle): the array field should only accept object values to keep
  // the schemas future-friendly. For example, if we were to accept primatives
  // (e.g. Array<string>) and the developer decides in the future that they
  // need to add extra fields to that array type, they would have to create a
  // new field, create a new schema field, and then perform a db migration to
  // update from the old field type to the new field type. But if we enforce
  // objects here, a developer should technically be able to add fields to the
  // nested field definition without breaking any existing db entries.
  of: ObjectLikeField;
  /**
   * Label to use for the "add item" button. Defaults to `Add`.
   */
  buttonLabel?: string;
  /**
   * Whether array items should be open (expanded) by default. Defaults to
   * `false`, meaning items start collapsed.
   */
  defaultOpen?: boolean;
  /**
   * Maximum number of items the array accepts. Once reached, the CMS UI
   * disables adding, duplicating, and pasting new items.
   */
  maxItems?: number;
};

export function array(field: Omit<ArrayField, 'type'>): ArrayField {
  return {type: 'array', ...field};
}

/**
 * A schema pattern that is resolved at project load time. This allows schemas
 * to reference other schemas by glob pattern without causing circular import
 * issues, since resolution is deferred until all schemas are loaded.
 */
export interface SchemaPattern {
  /** Marker to identify this as a schema pattern. */
  _schemaPattern: true;
  /** Glob pattern to match schema files. */
  pattern: string;
  /** Schema names to exclude from the matched results. */
  exclude?: string[];
  /** Field IDs to omit from the matched schemas. */
  omitFields?: string[];
}

export type OneOfField = CommonFieldProps & {
  type: 'oneof';
  /**
   * UI variant for the oneOf field.
   * - `dropdown` (default): A `Select` dropdown for choosing the type.
   * - `picker`: A `Button` that opens a modal with searchable cards. Use this
   *   variant when types declare presets or thumbnail images.
   */
  variant?: 'dropdown' | 'picker';
  /**
   * Schema types to include in the oneOf field. Can be:
   * - An array of Schema objects
   * - An array of string names (resolved at runtime)
   * - A mixed array of Schema objects and strings
   * - A SchemaPattern from `schema.glob()` (resolved at project load)
   */
  types: Schema[] | string[] | Array<Schema | string> | SchemaPattern;
};

export function oneOf(field: Omit<OneOfField, 'type'>): OneOfField {
  return {type: 'oneof', ...field};
}

export type RichTextField = CommonFieldProps & {
  type: 'richtext';
  translate?: boolean;
  placeholder?: string;
  /**
   * Set to `true` to allow the richtext editor to allow the editor to
   * automatically resize its height based on its content.
   */
  autosize?: boolean;
  /** Custom block components definitions to include in the rich text editor. */
  blockComponents?: Schema[];
  /** Custom inline component definitions to include in the rich text editor. */
  inlineComponents?: Schema[];
  /**
   * Paragraph size variants offered in the editor's block type dropdown. The
   * values are the site's own: each is stored on the block and rendered as
   * `<p data-size="...">`, and the site decides in its CSS what it means. Only
   * list sizes the site has actually styled — an unstyled size renders as an
   * ordinary paragraph. Omit the option to hide sizes entirely.
   *
   * Give a size an `editorStyle` to have the CMS editor approximate it while
   * writing; without one it still works, but previews at the normal size. The
   * `editorStyle` never reaches the published page.
   *
   * ```ts
   * schema.richtext({
   *   id: 'body',
   *   paragraphSizes: [
   *     {
   *       value: 'small',
   *       label: 'Small',
   *       editorStyle: {fontSize: '0.875em', lineHeight: 1.4},
   *     },
   *     {value: 'large', label: 'Larger', editorStyle: {fontSize: '1.25em'}},
   *   ],
   * })
   * ```
   */
  paragraphSizes?: Array<RichTextParagraphSizeOption | string>;
};

export function richtext(field: Omit<RichTextField, 'type'>): RichTextField {
  return {type: 'richtext', ...field};
}

export type ReferenceField = CommonFieldProps & {
  type: 'reference';
  /** List of collection ids the reference can be chosen from. */
  collections?: string[];
  /** Initial collection to show when picking a reference. */
  initialCollection?: string;
  /** Label for the button. Defaults to "Select". */
  buttonLabel?: string;
};

export function reference(field: Omit<ReferenceField, 'type'>): ReferenceField {
  return {type: 'reference', ...field};
}

export type ReferencesField = CommonFieldProps & {
  type: 'references';
  /** List of collection ids the references can be chosen from. */
  collections?: string[];
  /** Initial collection to show when picking a reference. */
  initialCollection?: string;
  /** Label for the button. Defaults to "Select". */
  buttonLabel?: string;
};

export function references(
  field: Omit<ReferencesField, 'type'>
): ReferencesField {
  return {...field, type: 'references'};
}

export type Field =
  | StringField
  | NumberField
  | PasswordField
  | DateField
  | DateTimeField
  | BooleanField
  | SelectField
  | MultiSelectField
  | ImageField
  | FileField
  | ObjectField
  | ArrayField
  | OneOfField
  | RichTextField
  | ReferenceField
  | ReferencesField;

/**
 * Similar to {@link Field} but with a required `id`.
 * TODO(stevenle): fix this.
 */
export type FieldWithId = Field;

export type ObjectLikeField =
  ImageField | FileField | ObjectField | OneOfField | ReferenceField;

export interface SchemaPreset<T = Record<string, any>> {
  /** Unique identifier for the preset within the schema. */
  id: string;
  /** Display title for the preset. Defaults to the preset id. */
  label?: string;
  /** Description shown below the title in the picker. */
  description?: string;
  /** Thumbnail image (URL or absolute /-path) for the picker. */
  image?: string;
  /**
   * Field values to prefill. Deep-merged into the schema's default value
   * (preset values override defaults). `_type` is set automatically. The
   * preset id is NOT persisted — presets are purely a prefill mechanism.
   *
   * Pass a generated fields type as the generic parameter `T` to
   * type-check the keys against the schema's fields.
   */
  data?: T;
}

export interface Schema {
  /** The name of the content type. Used as the field key. */
  name: string;
  /** Label to use for UI strings. */
  label?: string;
  /** The description of the content type. Appears in CMS menus. */
  description?: string;
  /**
   * Optional thumbnail image (URL or absolute /-path) used to represent this
   * schema in the picker UI for `oneof` fields with `variant: 'picker'`.
   */
  image?: string;
  /**
   * Optional preset prefill configurations for use in the picker UI.
   *
   * Each preset appears in the picker as a separate selectable card alongside
   * the schema's "blank" card. Selecting a preset sets `_type` to the schema's
   * `name` and merges `data` over the schema's default field values.
   */
  presets?: SchemaPreset<any>[];
  /** Fields describe the structure of the content. */
  fields: FieldWithId[];
  /** Defines the preview displayed within the CMS UI. Overrides the `preview` definition for the `array` field. */
  preview?: {
    /**
     * Provides the title for the content in the CMS UI.
     *
     * For example, to show the schema's type and the value of its "id" field, use `{_type}: {id}`.
     *
     * Multiple values can be provided, in which case the first preview line with
     * no missing placeholder values will be used.
     *
     * Built-in placeholder values:
     * - {_index}: The 0-based index.
     * - {_index:02}: A left-padded version of _index to 2 digits.
     * - {_index:03}: A left-padded version of _index to 3 digits.
     * - {_type}: For array of one-of fields, the type of the selected field.
     * */
    title?: string | string[];

    /**
     * Provides the thumbnail image for content in the CMS UI.
     *
     * For example, to show the content's "image" field, use `{image.src}`.
     */
    image?: string | string[];
  };
}

export type SchemaWithTypes = Schema & {
  /** Reusable type definitions used by the schema, e.g. for oneOf() fields. */
  types?: Record<string, Schema>;
};

export function defineSchema(schema: Schema): Schema {
  return schema;
}

/** Defines the schema for a collection or reusable component. */
export const define = defineSchema;

/**
 * Defines a preset for use within `schema.define({presets: [...]})`. The
 * optional generic parameter `T` constrains the shape of the preset's `data`
 * field. Pass an auto-generated fields type to enable type-safety:
 *
 * ```ts
 * import type {HeroFields} from './generated/types.d.ts';
 *
 * schema.definePreset<HeroFields>({
 *   id: 'big',
 *   label: 'Big hero',
 *   data: {title: 'Welcome'},
 * });
 * ```
 */
export function definePreset<T = Record<string, any>>(
  preset: SchemaPreset<T>
): SchemaPreset<T> {
  return preset;
}

/** Alias for {@link definePreset}. */
export const preset = definePreset;

export type Collection = SchemaWithTypes & {
  /**
   * The ID of the collection. This comes from the schema filename, e.g
   * `<id>.schema.ts`.
   */
  id: string;
  /**
   * Group name for organizing collections together into a hierarchy.
   */
  group?: string;
  /**
   * Domain where the collection serves from. Used for multi-domain sites,
   * defaults to the "domain" value `from root.config.ts`.
   */
  domain?: string;
  /**
   * URL path where the collection serves from. This is what's displayed in the
   * preview pane in the CMS.
   */
  url?: string;
  /**
   * URL that can be used to render a preview page. Used by the side-by-side
   * editor to render instant previews. If blank, defaults to the `url` config.
   */
  previewUrl?: string;
  /**
   * Defines the fields to use for document preview. Defaults to "title" and
   * "image". Use dot notation for nested fields, e.g. "meta.title".
   */
  preview?: {
    /** The field that provides the document title. */
    title?: string | string[];
    /** The field that provides the document image. */
    image?: string | string[];
    /** A fallback image to display when the document image field is empty. */
    defaultImage?: {
      src: string;
    };
    /** How the image fills its box: "cover" (default) crops, "contain" doesn't. */
    fit?: 'cover' | 'contain';
    /**
     * Whether visual snapshots and visual diffs are enabled for this
     * collection. Defaults to `true` whenever `url` or `previewUrl` is set.
     */
    snapshots?: boolean;
  };
  /**
   * Regular expression used to validate document slugs. Should be provided as a
   * string so it can be serialized to the CMS UI.
   */
  slugRegex?: string;
  /**
   * Template used to auto-fill the slug when creating a new doc. The template
   * supports `{placeholder}` tokens; the field is pre-populated in the "New
   * Doc" modal and the user can edit or regenerate the value before
   * submitting.
   *
   * Supported tokens:
   * - `{date}` — current date as `YYYYMMDD`
   * - `{date:FORMAT}` — current date in a custom format. Supported format
   *   tokens: `YYYY`, `YY`, `MM`, `DD`, `HH`, `mm`, `ss`
   *   (e.g. `{date:YYYY-MM-DD}` → `2026-06-02`)
   * - `{adjective}` — random adjective from a built-in word list
   * - `{noun}` — random noun from a built-in word list
   * - `{random}` / `{random:N}` — random alphanumeric string of length N
   *   (default 6)
   *
   * Example: `autoSlug: '{date:YYYYMMDD}-{adjective}-{noun}'` →
   * `20260602-red-bear`
   */
  autoSlug?: string;
  /**
   * Automatically add a publishing lock whenever the doc is edited.
   */
  autolock?: boolean;
  /** Reason for the automatic publishing lock. */
  autolockReason?: string;
  /**
   * Custom sort options available when listing documents in the CMS.
   *
   * NOTE: a new DB index may need to be created for the sort option. The first
   * time using the sort option, you will get an error that provides a link for
   * creating the index.
   */
  sortOptions?: Array<{
    /** Unique identifier for the sort option. */
    id: string;
    /** Label displayed in the CMS UI. */
    label: string;
    /** DB field path to sort by, e.g. 'fields.meta.title'. */
    field: string;
    /** Sort direction. Defaults to ascending. */
    direction?: 'asc' | 'desc';
  }>;
  /**
   * Enables custom (user-defined) ordering of docs in the collection, e.g.
   * for curated listings like storefronts.
   *
   * When enabled, the CMS shows a "Custom order" sort option where editors
   * can drag docs (or use "Move to top/bottom") to reorder them. The order is
   * stored as a fractional-index string at `sys.sortKey` on the draft doc.
   * Like any other edit, reordering updates `sys.modifiedAt`, and docs need
   * to be published for the new order to take effect on live (published)
   * listings.
   *
   * On the server, `listDocs()` returns docs in the custom order by default
   * for collections with this option (when no `orderBy` or `query` option is
   * passed). To order explicitly, use `listDocs(id, {orderBy:
   * 'sys.sortKey'})`.
   *
   * NOTE: firestore's `orderBy()` excludes docs that don't have the ordered
   * field. Docs created outside the CMS (e.g. import scripts using
   * `saveDraftData()`) have no `sys.sortKey` and are excluded from ordered
   * results until positions are assigned — the CMS shows an "assign
   * positions" banner for this (which also serves as the one-time
   * initialization when enabling this option on an existing collection).
   * Import scripts can assign keys themselves using `generateKeyBetween()` /
   * `generateNKeysBetween()` / `generateKeyAfter()` exported from
   * `@blinkk/root-cms`.
   *
   * NOTE: sorting by `sys.sortKey` alone uses firestore's automatic
   * single-field index. As with `sortOptions`, combining it with a `where()`
   * filter may require a new composite index (the first such query returns an
   * error with a link for creating the index).
   */
  customSorting?: boolean;
  /**
   * Options that control how the document listing for this collection is
   * rendered in the CMS.
   */
  viewOptions?: {
    /**
     * Forces the document listing to always use the "compact" view, which
     * renders a condensed table (image, doc id, title, badges, and
     * created/modified timestamps) instead of the default cards with large
     * titles and preview URLs. Useful for collections that don't have
     * meaningful preview metadata (e.g. redirects).
     *
     * When set, the listing is locked to the compact layout and the CMS
     * "View" density control is disabled. When unset, users can choose the
     * listing density (their choice is remembered globally and stays sticky as
     * they navigate between collections).
     */
    compact?: boolean;
  };
  /**
   * Options that control how docs in this collection are published.
   *
   * Example:
   * ```ts
   * publishing: {
   *   checks: [
   *     {id: 'root-cms/translations', level: 'required'},
   *     {id: 'seo-meta', level: 'warning'},
   *   ],
   * }
   * ```
   *
   * NOTE: The checks feature is considered a "beta" feature, its interface
   * may change from version to version as we add new features.
   */
  publishing?: CollectionPublishingOptions;
};

export function defineCollection(
  collection: Omit<Collection, 'id'>
): Omit<Collection, 'id'> {
  return collection;
}

export const collection = defineCollection;

/**
 * Options for `schema.glob()`.
 */
export interface GlobOptions {
  /** Schema names to exclude from the matched results. */
  exclude?: string[];
  /** Field IDs to omit from the matched schemas. */
  omitFields?: string[];
}

/**
 * Creates a schema pattern that is resolved at project load time.
 *
 * This is the recommended way to reference multiple schemas in a `oneOf` field,
 * especially for self-referencing schemas like containers. The pattern is
 * resolved after all schemas are loaded, completely avoiding circular import
 * issues.
 *
 * @param pattern - Glob pattern to match schema files (e.g., '/templates/*\/*.schema.ts')
 * @param options - Optional configuration for exclusions and field omissions
 *
 * @example
 * ```ts
 * // Simple usage - include all templates:
 * export default schema.define({
 *   name: 'Container',
 *   fields: [
 *     schema.array({
 *       id: 'children',
 *       of: schema.oneOf({
 *         types: schema.glob('/templates/*\/*.schema.ts'),
 *       }),
 *     }),
 *   ],
 * });
 *
 * // With exclusions:
 * schema.oneOf({
 *   types: schema.glob('/templates/*\/*.schema.ts', {
 *     exclude: ['DeprecatedTemplate'],
 *   }),
 * });
 *
 * // With field omissions (useful for nested contexts):
 * schema.oneOf({
 *   types: schema.glob('/blocks/*\/*.schema.ts', {
 *     omitFields: ['id'],
 *   }),
 * });
 * ```
 */
export function glob(pattern: string, options?: GlobOptions): SchemaPattern {
  return {
    _schemaPattern: true,
    pattern,
    exclude: options?.exclude,
    omitFields: options?.omitFields,
  };
}
