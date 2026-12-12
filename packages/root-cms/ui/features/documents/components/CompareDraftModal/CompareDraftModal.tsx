import {Surface} from '../../../../components/Surface/Surface.js';
import type {ContextModalProps} from '../../../../primitives/modals/ModalsProvider.js';
import {DocDiffViewer} from '../DocDiffViewer/DocDiffViewer.js';
import {COMPARE_DRAFT_MODAL_ID} from './useCompareDraftModal.js';

export interface CompareDraftModalProps {
  [key: string]: unknown;
  docId: string;
}

export function CompareDraftModal(
  modalProps: ContextModalProps<CompareDraftModalProps>
) {
  const {innerProps: props} = modalProps;
  const docId = props.docId;
  return (
    <div className="CompareDraftModal">
      <Surface className="CompareDraftModal__surface mt-1">
        <DocDiffViewer
          className="CompareDraftModal__diff"
          left={{docId, versionId: 'published'}}
          right={{docId, versionId: 'draft'}}
          showExpandButton={true}
        />
      </Surface>
    </div>
  );
}

CompareDraftModal.id = COMPARE_DRAFT_MODAL_ID;
