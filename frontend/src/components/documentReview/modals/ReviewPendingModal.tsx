import React from 'react';
import { Modal, Button } from 'antd';
import { ExclamationCircleFilled } from '@ant-design/icons';

/** What the user still has to do before leaving (review or approval). */
export interface PendingReviewInfo {
  type?: 'review' | 'approval' | string | null;
  roleName?: string | null;
  actionName?: string | null;
  itemType?: string;
}

interface ReviewPendingModalProps {
  visible: boolean;
  pendingInfo?: PendingReviewInfo | null;
  /** Close the modal and stay to finish the review / approval. */
  onStay: () => void;
  /** Leave the screen without finishing. */
  onLeaveAnyway: () => void;
}

/** Small warning for a reviewer / approver who tries to leave before submitting their decision. */
const ReviewPendingModal = ({
  visible,
  pendingInfo,
  onStay,
  onLeaveAnyway
}: ReviewPendingModalProps) => {
  const isReview = pendingInfo?.type === 'review';
  const actionName = pendingInfo?.actionName || (isReview ? 'Review' : 'Approval');
  const itemType = pendingInfo?.itemType || 'document';

  return (
    <Modal
      open={visible}
      title={null}
      footer={null}
      closable={false}
      centered
      maskClosable={false}
      width={320}
      styles={{ content: { borderRadius: 12, padding: '16px 18px' } }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <ExclamationCircleFilled style={{ color: '#D97706', fontSize: 16 }} />
        <span style={{ color: '#1E293B', fontSize: 15, fontWeight: 600 }}>{actionName} pending</span>
      </div>
      <div style={{ color: '#64748B', fontSize: 13, lineHeight: 1.4, marginBottom: 14 }}>
        You haven't submitted your {actionName.toLowerCase()} for this {itemType} yet.
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button size="small" onClick={onLeaveAnyway}>
          Leave
        </Button>
        <Button size="small" type="primary" onClick={onStay}>
          Stay & {actionName}
        </Button>
      </div>
    </Modal>
  );
};

export default ReviewPendingModal;
