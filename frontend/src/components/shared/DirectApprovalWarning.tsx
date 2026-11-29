// One short warning for "Submit for Approval" without a review first (documents and templates).
// It only warns: the user can go back or continue. Use it with the hook below:
//
//   const { guardDirectApproval, directApprovalWarning } = useDirectApprovalWarning('template');
//   ... onSubmit={() => guardDirectApproval(approverType === 'approval', async () => { ...submit... })}
//   ... render {directApprovalWarning} once in the JSX.
import React, { useCallback, useRef, useState } from 'react';
import { Modal, Button } from 'antd';
import { ExclamationCircleOutlined } from '@ant-design/icons';

export type DirectApprovalItemType = 'document' | 'template';

export function useDirectApprovalWarning(itemType: DirectApprovalItemType) {
  const [visible, setVisible] = useState(false);
  // What to do when the user chooses "Proceed" (the submit that was held back).
  const proceedRef = useRef<(() => void | Promise<void>) | null>(null);

  /**
   * Runs `submit` straight away, or first asks for confirmation when `isDirectApproval` is true.
   * Callers pass `isDirectApproval = false` when the item was already reviewed (nothing to warn about).
   */
  const guardDirectApproval = useCallback(
    (isDirectApproval: boolean, submit: () => void | Promise<void>) => {
      if (!isDirectApproval) return submit();
      proceedRef.current = submit;
      setVisible(true);
    },
    []
  );

  const closeWarning = () => {
    setVisible(false);
    proceedRef.current = null;
  };

  const proceed = () => {
    const submit = proceedRef.current;
    closeWarning();
    if (submit) void submit();
  };

  const directApprovalWarning = (
    <Modal open={visible} onCancel={closeWarning} footer={null} centered width={440} closable={false} destroyOnClose>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '4px 0 8px' }}>
        <ExclamationCircleOutlined style={{ fontSize: 22, color: '#d48806', marginTop: 2 }} />
        <div style={{ fontSize: 15, lineHeight: 1.5, color: '#262626' }}>
          This {itemType} is being sent <strong>directly for approval</strong>, without a review.
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
        <Button id="direct-approval-go-back-btn" onClick={closeWarning}>Go Back</Button>
        <Button id="direct-approval-continue-btn" type="primary" onClick={proceed}>Proceed</Button>
      </div>
    </Modal>
  );

  return { guardDirectApproval, directApprovalWarning };
}
