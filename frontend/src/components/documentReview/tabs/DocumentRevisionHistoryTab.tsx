import React, { useEffect, useState } from 'react';
import { Empty, Spin, Tag, Timeline, Typography } from 'antd';
import { CheckCircleOutlined } from '@ant-design/icons';
import { getDocumentAuditHistory, type DocumentHistory } from '../../../api/audit';

const { Title, Text } = Typography;

interface DocumentRevisionHistoryTabProps {
  documentId?: string | number | null;
}

/**
 * Displays a document's lifecycle and revision history from GET /api/audit/document/:id/history.
 */
const DocumentRevisionHistoryTab = ({ documentId }: DocumentRevisionHistoryTabProps) => {
  const [historyData, setHistoryData] = useState<DocumentHistory | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!documentId) {
      setHistoryData(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    getDocumentAuditHistory(String(documentId))
      .then((data) => {
        if (!cancelled) setHistoryData(data);
      })
      .catch(() => {
        if (!cancelled) setHistoryData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  if (!documentId) {
    return <Empty description="Select a document to view its revision history" />;
  }

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '40px' }}>
        <Spin tip="Loading revision history..." />
      </div>
    );
  }

  const steps = historyData?.history || [];
  if (steps.length === 0) {
    return <Empty description="No revision history available" />;
  }

  return (
    <div style={{ padding: '24px', maxWidth: '800px', margin: '0 auto' }}>
      <Title level={4} style={{ marginBottom: '20px' }}>
        Revision History
      </Title>
      <Timeline mode="left">
        {steps.map((entry) => (
          <Timeline.Item
            key={String(entry.id)}
            dot={<CheckCircleOutlined style={{ fontSize: '16px' }} />}
            label={entry.created_at ? new Date(entry.created_at).toLocaleString() : ''}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>
                <Text strong>{entry.step}</Text>{' '}
                {entry.version != null && <Tag color="blue">v{entry.version}</Tag>}
                {entry.after && <Tag>{String(entry.after)}</Tag>}
              </div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {entry.user_name}
                {entry.user_role ? ` (${entry.user_role})` : ''}
                {entry.department ? ` • ${entry.department}` : ''}
              </Text>
            </div>
          </Timeline.Item>
        ))}
      </Timeline>
    </div>
  );
};

export default DocumentRevisionHistoryTab;
