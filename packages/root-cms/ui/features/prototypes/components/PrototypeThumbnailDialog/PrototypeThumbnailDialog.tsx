import {
  IconFolder,
  IconPhotoUp,
  IconTrash,
  IconUpload,
} from '@tabler/icons-preact';
import type {TargetedEvent} from 'preact';
import {useEffect, useRef, useState} from 'preact/hooks';
import {
  testFileMatchesAccept,
  uploadFileToGCS,
} from '../../../../integrations/gcs.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {Dialog} from '../../../../primitives/Dialog/Dialog.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {showNotification} from '../../../../primitives/Toast/toastStore.js';
import {cn} from '../../../../utils/classes.js';
import {showErrorNotification} from '../../../../utils/notifications.js';
import {useAssetPickerModal} from '../../../assets/components/AssetPickerModal/useAssetPickerModal.js';

/** Props for `PrototypeThumbnailDialog`. */
export interface PrototypeThumbnailDialogProps {
  /** Whether the dialog is open. */
  open: boolean;
  /** Display title of the prototype board (used for accessible labels). */
  boardTitle: string;
  /** Existing custom thumbnail image URL, if set. */
  thumbnail?: string;
  /** Called when the dialog should close. */
  onClose: () => void;
  /** Persists the chosen thumbnail URL, or `null` to clear it. */
  onSave: (thumbnail: string | null) => Promise<void>;
}

/**
 * Dialog for uploading, picking from the asset library, or clearing a custom
 * thumbnail image shown on the `/cms/prototypes` list page.
 */
export function PrototypeThumbnailDialog(props: PrototypeThumbnailDialogProps) {
  const assetPicker = useAssetPickerModal();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [draftThumbnail, setDraftThumbnail] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [previewError, setPreviewError] = useState(false);

  const initialThumbnail = props.thumbnail || '';
  const hasChanges = draftThumbnail.trim() !== initialThumbnail.trim();

  useEffect(() => {
    if (!props.open) {
      return;
    }
    setDraftThumbnail(props.thumbnail || '');
    setUploading(false);
    setSaving(false);
    setDragging(false);
    setPreviewError(false);
  }, [props.open, props.thumbnail]);

  useEffect(() => {
    setPreviewError(false);
  }, [draftThumbnail]);

  function handleClose() {
    if (saving || uploading) {
      return;
    }
    props.onClose();
  }

  async function uploadImageFile(file: File) {
    const isImage =
      file.type.startsWith('image/') ||
      testFileMatchesAccept(file.name, ['image/*']);
    if (!isImage) {
      showErrorNotification(
        new Error('Please choose an image file (PNG, JPG, WebP, GIF, or SVG).'),
        {title: 'Unsupported file type', dedupe: false}
      );
      return;
    }
    setUploading(true);
    try {
      const uploaded = await uploadFileToGCS(file);
      if (uploaded?.src) {
        setDraftThumbnail(uploaded.src);
      }
    } catch (err) {
      showErrorNotification(err, {
        title: 'Thumbnail upload failed',
        dedupe: false,
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  function handleFileChange(e: TargetedEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    if (file) {
      void uploadImageFile(file);
    }
  }

  function handleOpenAssetPicker() {
    assetPicker.open({
      accept: ['image/*'],
      onSelect: (asset) => {
        if (asset.file?.src) {
          setDraftThumbnail(asset.file.src);
        }
      },
    });
  }

  async function handleSave() {
    if (saving || uploading) {
      return;
    }
    const nextValue = draftThumbnail.trim() || null;
    setSaving(true);
    try {
      await props.onSave(nextValue);
      showNotification({
        message: nextValue ? 'Thumbnail updated' : 'Thumbnail removed',
        color: 'green',
      });
      props.onClose();
    } catch (err) {
      showErrorNotification(err, {
        title: 'Failed to update thumbnail',
        dedupe: false,
      });
    } finally {
      setSaving(false);
    }
  }

  const busy = uploading || saving;

  return (
    <Dialog
      open={props.open}
      onClose={handleClose}
      title="Custom thumbnail"
      description="Upload an image to use as the cover thumbnail on the Design Prototypes list page."
      size="sm"
      closeOnEscape={!busy}
      closeOnClickOutside={!busy}
      className="PrototypeThumbnailDialog"
      footer={
        <>
          <Button
            variant="default"
            size="md"
            onClick={handleClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={saving}
            disabled={uploading || !hasChanges}
            onClick={handleSave}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="PrototypeThumbnailDialog__body flex flex-col gap-3">
        <div
          className={cn(
            'PrototypeThumbnailDialog__preview relative flex h-36 w-full flex-col items-center justify-center overflow-hidden rounded-lg border transition-colors',
            draftThumbnail && !previewError
              ? 'border-solid border-border bg-media'
              : 'border-dashed border-border-strong bg-surface-subtle',
            dragging && 'border-focus bg-info-soft/40'
          )}
          onDragOver={(e) => {
            if (busy) {
              return;
            }
            e.preventDefault();
            if (!dragging) {
              setDragging(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (busy) {
              return;
            }
            const file = e.dataTransfer?.files?.[0];
            if (file) {
              void uploadImageFile(file);
            }
          }}
        >
          {draftThumbnail && !previewError ? (
            <img
              src={draftThumbnail}
              alt={`Thumbnail preview for ${props.boardTitle || 'prototype'}`}
              className="PrototypeThumbnailDialog__previewImage block size-full object-cover"
              onError={() => setPreviewError(true)}
            />
          ) : (
            <div className="PrototypeThumbnailDialog__empty flex flex-col items-center gap-1.5 px-4 text-center">
              <IconPhotoUp
                size={24}
                className="text-muted"
                aria-hidden="true"
              />
              <span className="text-sm font-medium text-fg">
                {previewError
                  ? 'Could not load image preview'
                  : 'Drop an image here, or upload one below'}
              </span>
              <span className="text-xs text-muted">
                PNG, JPG, WebP, GIF, or SVG
              </span>
            </div>
          )}

          {uploading && (
            <div className="PrototypeThumbnailDialog__uploading absolute inset-0 flex items-center justify-center gap-2 bg-surface/85 text-sm font-medium text-strong">
              <Spinner size="sm" label="Uploading thumbnail" />
              <span>Uploading…</span>
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          aria-label="Upload thumbnail image"
          className="hidden"
          tabIndex={-1}
          onChange={handleFileChange}
        />

        <div className="PrototypeThumbnailDialog__actions flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="default"
            size="sm"
            icon={<IconUpload />}
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            {draftThumbnail ? 'Replace image' : 'Upload image'}
          </Button>
          {assetPicker.enabled && (
            <Button
              type="button"
              variant="default"
              size="sm"
              icon={<IconFolder />}
              disabled={busy}
              onClick={handleOpenAssetPicker}
            >
              Asset library
            </Button>
          )}
          {draftThumbnail && (
            <Button
              type="button"
              variant="danger-subtle"
              size="sm"
              icon={<IconTrash />}
              className="ml-auto"
              disabled={busy}
              onClick={() => setDraftThumbnail('')}
            >
              Remove
            </Button>
          )}
        </div>

        <p className="PrototypeThumbnailDialog__hint m-0 text-xs text-muted">
          Removing the custom thumbnail reverts to the automatic frame preview.
        </p>
      </div>
    </Dialog>
  );
}
