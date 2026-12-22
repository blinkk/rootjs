/**
 * Human-readable labels for CMS tool calls, shared between the Root AI page
 * (`RootAIChat`), the "Edit with AI" modal (`AiEditModal/ChatPanel`), and
 * shared activity timelines so every surface describes tool steps consistently.
 */

/** Returns a friendly title for a tool call given its name and input. */
export function prettyToolName(toolName: string, input: any): string {
  switch (toolName) {
    case 'collections_list':
      return 'List collections';
    case 'docs_list':
      return `List ${input?.collectionId || 'documents'}`;
    case 'docs_search':
      return `Search docs${input?.query ? ` for "${input.query}"` : ''}`;
    case 'doc_get':
      return `Read ${input?.docId || 'document'}`;
    case 'doc_getVersion':
      return `Read ${input?.docId || 'document'} version`;
    case 'doc_set':
      return `Replace ${input?.docId || 'draft fields'}`;
    case 'doc_create':
      return `Create ${input?.docId || 'draft document'}`;
    case 'doc_updateField':
      return `Update ${input?.path || 'field'}`;
    case 'doc_edit':
      return `Edit ${input?.docId || 'document'}`;
    case 'doc_duplicate':
      return `Duplicate ${input?.fromDocId || 'document'}`;
    case 'doc_listVersions':
      return `List versions for ${input?.docId || 'document'}`;
    case 'doc_translateField':
      return 'Translate field text';
    case 'schema_get':
      return `Read ${input?.collectionId || 'collection'} schema`;
    case 'releases_list':
      return 'List releases';
    case 'release_get':
      return `Read release ${input?.releaseId || ''}`.trim();
    case 'release_getDiff':
      return `Read changes in release ${input?.releaseId || ''}`.trim();
    case 'release_create':
      return `Create release ${input?.releaseId || ''}`.trim();
    case 'release_update':
      return `Update release ${input?.releaseId || ''}`.trim();
    case 'gdoc_get':
      return input?.suggestions === 'accepted'
        ? 'Read suggested Google Doc'
        : 'Read Google Doc';
    case 'gdoc_getSuggestions':
      return 'Read Google Doc suggestions';
    case 'gsheet_get':
      return `Read Google Sheet${input?.sheet ? ` (${input.sheet})` : ''}`;
    case 'gslides_get':
      return 'Read Google Slides';
    case 'gdrive_getFile':
      return 'Read Google Drive file';
    case 'gdrive_listComments':
      return 'Read Google comments';
    case 'gsheet_updateValues':
      return 'Edit Google Sheet';
    case 'gsheet_appendRows':
      return 'Append rows to Google Sheet';
    case 'gdoc_edit':
      return 'Edit Google Doc';
    case 'gslides_edit':
      return 'Edit Google Slides';
    case 'gdrive_addComment':
      return 'Add Google comment';
    case 'gdrive_replyComment':
      return input?.action === 'resolve'
        ? 'Resolve Google comment'
        : 'Reply to Google comment';
    default:
      return toolName;
  }
}

/** Returns a live present-participle label while a tool call is running. */
export function prettyToolActiveLabel(toolName: string, input: any): string {
  switch (toolName) {
    case 'collections_list':
      return 'Listing collections…';
    case 'docs_list':
      return `Listing ${input?.collectionId || 'documents'}…`;
    case 'docs_search':
      return `Searching docs${input?.query ? ` for "${input.query}"` : ''}…`;
    case 'doc_get':
      return `Reading ${input?.docId || 'document'}…`;
    case 'doc_getVersion':
      return `Reading ${input?.docId || 'document'} version…`;
    case 'doc_set':
      return `Replacing ${input?.docId || 'draft fields'}…`;
    case 'doc_create':
      return `Creating ${input?.docId || 'draft document'}…`;
    case 'doc_updateField':
      return `Updating ${input?.path || 'field'}…`;
    case 'doc_edit':
      return `Editing ${input?.docId || 'document'}…`;
    case 'doc_duplicate':
      return `Duplicating ${input?.fromDocId || 'document'}…`;
    case 'doc_listVersions':
      return `Listing versions for ${input?.docId || 'document'}…`;
    case 'doc_translateField':
      return 'Translating field text…';
    case 'schema_get':
      return `Reading ${input?.collectionId || 'collection'} schema…`;
    case 'releases_list':
      return 'Listing releases…';
    case 'release_get':
      return `${`Reading release ${input?.releaseId || ''}`.trim()}…`;
    case 'release_getDiff':
      return `${`Reading changes in release ${input?.releaseId || ''}`.trim()}…`;
    case 'release_create':
      return `${`Creating release ${input?.releaseId || ''}`.trim()}…`;
    case 'release_update':
      return `${`Updating release ${input?.releaseId || ''}`.trim()}…`;
    case 'gdoc_get':
      return input?.suggestions === 'accepted'
        ? 'Reading suggested Google Doc…'
        : 'Reading Google Doc…';
    case 'gdoc_getSuggestions':
      return 'Reading Google Doc suggestions…';
    case 'gsheet_get':
      return `Reading Google Sheet${input?.sheet ? ` (${input.sheet})` : ''}…`;
    case 'gslides_get':
      return 'Reading Google Slides…';
    case 'gdrive_getFile':
      return 'Reading Google Drive file…';
    case 'gdrive_listComments':
      return 'Reading Google comments…';
    case 'gsheet_updateValues':
      return 'Editing Google Sheet…';
    case 'gsheet_appendRows':
      return 'Appending rows to Google Sheet…';
    case 'gdoc_edit':
      return 'Editing Google Doc…';
    case 'gslides_edit':
      return 'Editing Google Slides…';
    case 'gdrive_addComment':
      return 'Adding Google comment…';
    case 'gdrive_replyComment':
      return input?.action === 'resolve'
        ? 'Resolving Google comment…'
        : 'Replying to Google comment…';
    default:
      return `Running ${toolName}…`;
  }
}

/** Returns a concise past-tense summary label once a tool call has finished. */
export function prettyToolDoneLabel(toolName: string, input: any): string {
  switch (toolName) {
    case 'collections_list':
      return 'Listed collections';
    case 'docs_list':
      return `Listed ${input?.collectionId || 'documents'}`;
    case 'docs_search':
      return `Searched docs${input?.query ? ` for "${input.query}"` : ''}`;
    case 'doc_get':
      return `Read ${input?.docId || 'document'}`;
    case 'doc_getVersion':
      return `Read ${input?.docId || 'document'} version`;
    case 'doc_set':
      return `Replaced ${input?.docId || 'draft fields'}`;
    case 'doc_create':
      return `Created ${input?.docId || 'draft document'}`;
    case 'doc_updateField':
      return `Updated ${input?.path || 'field'}`;
    case 'doc_edit':
      return `Edited ${input?.docId || 'document'}`;
    case 'doc_duplicate':
      return `Duplicated ${input?.fromDocId || 'document'}`;
    case 'doc_listVersions':
      return `Listed versions for ${input?.docId || 'document'}`;
    case 'doc_translateField':
      return 'Translated field text';
    case 'schema_get':
      return `Read ${input?.collectionId || 'collection'} schema`;
    case 'releases_list':
      return 'Listed releases';
    case 'release_get':
      return `Read release ${input?.releaseId || ''}`.trim();
    case 'release_getDiff':
      return `Read changes in release ${input?.releaseId || ''}`.trim();
    case 'release_create':
      return `Created release ${input?.releaseId || ''}`.trim();
    case 'release_update':
      return `Updated release ${input?.releaseId || ''}`.trim();
    case 'gdoc_get':
      return input?.suggestions === 'accepted'
        ? 'Read suggested Google Doc'
        : 'Read Google Doc';
    case 'gdoc_getSuggestions':
      return 'Read Google Doc suggestions';
    case 'gsheet_get':
      return `Read Google Sheet${input?.sheet ? ` (${input.sheet})` : ''}`;
    case 'gslides_get':
      return 'Read Google Slides';
    case 'gdrive_getFile':
      return 'Read Google Drive file';
    case 'gdrive_listComments':
      return 'Read Google comments';
    case 'gsheet_updateValues':
      return 'Edited Google Sheet';
    case 'gsheet_appendRows':
      return 'Appended rows to Google Sheet';
    case 'gdoc_edit':
      return 'Edited Google Doc';
    case 'gslides_edit':
      return 'Edited Google Slides';
    case 'gdrive_addComment':
      return 'Added Google comment';
    case 'gdrive_replyComment':
      return input?.action === 'resolve'
        ? 'Resolved Google comment'
        : 'Replied to Google comment';
    default:
      return toolName;
  }
}

/** Returns a friendly label for a tool call's execution state. */
export function prettyToolState(state: string): string {
  switch (state) {
    case 'input-streaming':
      return 'preparing…';
    case 'input-available':
      return 'running…';
    case 'output-available':
      return 'done';
    case 'output-error':
      return 'error';
    default:
      return state;
  }
}
