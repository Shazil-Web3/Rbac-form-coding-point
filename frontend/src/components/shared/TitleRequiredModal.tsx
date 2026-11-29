// Small popup shown when something must be saved (or would be lost) but it has no title / name yet.
// Documents and templates never invent a title; the user types one here, or leaves without saving.
import React, { useEffect, useState } from 'react';
import { Modal, Input, Button } from 'antd';

interface TitleRequiredModalProps {
  open: boolean;
  /** "document" or "template": only changes the wording. */
  itemType: 'document' | 'template';
  /** True when the user is trying to leave the page (adds the "Leave without saving" button). */
  leaving?: boolean;
  /** Saves with the typed title. Resolves true when it worked (the popup then closes). */
  onSave: (title: string) => Promise<boolean> | boolean;
  /** Leave the page without saving (only used when `leaving`). */
  onLeaveWithoutSaving?: () => void;
  /** Close the popup and stay on the page. */
  onStay: () => void;
}

const TitleRequiredModal = ({ open, itemType, leaving = false, onSave, onLeaveWithoutSaving, onStay }: TitleRequiredModalProps) => {
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [showError, setShowError] = useState(false);
  const label = itemType === 'document' ? 'document title' : 'template name';

  // Start empty every time the popup opens.
  useEffect(() => {
    if (open) {
      setTitle('');
      setShowError(false);
    }
  }, [open]);

  const save = async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setShowError(true);
      return;
    }
    setSaving(true);
    try {
      await onSave(trimmed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onCancel={onStay} footer={null} centered width={440} closable={false} destroyOnClose>
      <div style={{ fontSize: 15, lineHeight: 1.5, color: '#262626', marginBottom: 12 }}>
        Please write the {label} first, then it will be saved.
      </div>
      <Input
        id="title-required-input"
        autoFocus
        value={title}
        status={showError ? 'error' : undefined}
        placeholder={itemType === 'document' ? 'Document title' : 'Template name'}
        onChange={(event) => {
          setTitle(event.target.value);
          setShowError(false);
        }}
        onPressEnter={save}
      />
      {showError && <div style={{ color: '#ff4d4f', fontSize: 12, marginTop: 4 }}>The {label} is required.</div>}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
        <Button id="title-required-stay-btn" onClick={onStay}>Stay</Button>
        {leaving && (
          <Button id="title-required-leave-btn" danger onClick={onLeaveWithoutSaving}>Leave without saving</Button>
        )}
        <Button id="title-required-save-btn" type="primary" loading={saving} onClick={save}>Save</Button>
      </div>
    </Modal>
  );
};

export default TitleRequiredModal;
