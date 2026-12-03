import React from 'react';
import { Card, Typography, Tag, Divider, Descriptions, Button, Space, message, Select } from 'antd';
import { SaveOutlined, CloseOutlined, CheckOutlined, PlusOutlined } from '@ant-design/icons';
import type { DashboardItem, HubOrgMember } from '../../../pages/new/Hub/hubTypes';
import type { DocumentWorkflowApprovers } from '../../Home/components/Dashboard/Documents/documentTypes';
import type { AccountDepartment } from '../../Home/homeTypes';
import type { TemplateApproverRow, TemplateWorkflowApprovers } from '../../Home/components/Dashboard/Templates/templateTypes';
import ApproversManager from '../../Home/components/Dashboard/Templates/CreateTemplate/components/ApproversManager';
import { isEligibleWorkflowCandidate } from '../../../utils/permissions';

const { Option } = Select;

/** A saved set of approver departments a template offers to documents made from it. */
interface ApproverSet {
  id: string | number;
  name: string;
  comment?: string;
  departments: Array<{ department: string; stage?: number }>;
}

interface TemplateApproversTabProps {
  /** The template or document being previewed. */
  parsedTemplate: DashboardItem;
  /** The template a document was made from (its saved sets of approvers). */
  selectedTemplate?: DashboardItem | null;
  departments: AccountDepartment[];
  users?: HubOrgMember[];
  getCurrentUsersToShow: () => HubOrgMember[];
  isAuthor?: boolean;
  isAdmin?: boolean;
  /** Saves the approver rows (templates only; DocumentPreview does not pass it). */
  updateMetadata?: (data: { approvers: TemplateApproverRow[] }) => void | Promise<unknown>;
  defaultEditing?: boolean;
  workflowApprovers?: TemplateWorkflowApprovers | DocumentWorkflowApprovers;
  // Templates and documents keep their approvers in slightly different shapes, so the setter is left open.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setWorkflowApprovers?: React.Dispatch<React.SetStateAction<any>>;
  reviewerRoleSlug?: string;
  approverRoleSlug?: string;
}

const TemplateApproversTab = ({ 
  parsedTemplate, 
  selectedTemplate,
  departments, 
  users = [],
  getCurrentUsersToShow,
  isAuthor,
  isAdmin = false,
  updateMetadata,
  defaultEditing = false,
  workflowApprovers: workflowApproversProp,
  setWorkflowApprovers,
  reviewerRoleSlug = 'doc_reviewer',
  approverRoleSlug = 'doc_approver'
}: TemplateApproversTabProps) => {
  const workflowApprovers = workflowApproversProp as TemplateWorkflowApprovers | undefined;
  // Archived items are locked completely: their approvers cannot be changed.
  const canEdit = (isAuthor || isAdmin) && !['archived', 'old'].includes(String(parsedTemplate?.status || '').toLowerCase());
  const [isEditing, setIsEditing] = React.useState(defaultEditing);

  // Parse sets from selectedTemplate
  const sets = React.useMemo<ApproverSet[]>(() => {
    if (!selectedTemplate?.custom_document_approvers) return [];
    try {
      const parsed = typeof selectedTemplate.custom_document_approvers === 'string'
        ? JSON.parse(selectedTemplate.custom_document_approvers)
        : selectedTemplate.custom_document_approvers;
      if (Array.isArray(parsed)) {
        if (parsed.length > 0 && parsed[0].name !== undefined) {
          return parsed;
        } else {
          return [{
            id: 'default',
            name: 'Default Set',
            comment: 'Legacy configuration',
            departments: parsed
          }];
        }
      }
    } catch (e) {}
    return [];
  }, [selectedTemplate]);

  const [approvers, setApprovers] = React.useState<TemplateApproverRow[]>(
    Array.isArray(parsedTemplate.required_approvers) 
      ? parsedTemplate.required_approvers 
      : (Array.isArray(parsedTemplate.approvers) ? parsedTemplate.approvers : [])
  );

  // Update local approvers state when parsedTemplate changes (e.g. after a successful save)
  React.useEffect(() => {
    setApprovers(
      Array.isArray(parsedTemplate.required_approvers) 
        ? parsedTemplate.required_approvers 
        : (Array.isArray(parsedTemplate.approvers) ? parsedTemplate.approvers : [])
    );
  }, [parsedTemplate]);



  const isUserSelected = (userId: number | string | undefined) => {
    if (getCurrentUsersToShow) {
      return getCurrentUsersToShow().some(u => u.userId === userId || u.id === userId);
    }
    if (workflowApprovers) {
      const reviewers = workflowApprovers.reviewers || [];
      const approversList = workflowApprovers.approvers || [];
      return [...reviewers, ...approversList].some(u => u.userId === userId);
    }
    return false;
  };

  const handleUserToggle = (u: HubOrgMember & { selectedDepartment?: string }) => {
    if (!setWorkflowApprovers) return;

    setWorkflowApprovers((prev: TemplateWorkflowApprovers) => {
      if (!prev) return prev;
      const targetReviewers = prev.reviewers || [];
      const targetApprovers = prev.approvers || [];

      const isSelected = [...targetReviewers, ...targetApprovers].some(a => a.userId === u.id);

      if (isSelected) {
        return {
          ...prev,
          reviewers: targetReviewers.filter(r => r.userId !== u.id),
          approvers: targetApprovers.filter(a => a.userId !== u.id)
        };
      } else {
        const reviewerObj = {
          userId: u.id,
          name: `${u.first_name} ${u.last_name}`,
          email: u.email,
          department: u.selectedDepartment || u.department || '',
          role: reviewerRoleSlug,
          status: 'pending'
        };
        const approverObj = {
          userId: u.id,
          name: `${u.first_name} ${u.last_name}`,
          email: u.email,
          department: u.selectedDepartment || u.department || '',
          role: approverRoleSlug,
          status: 'pending',
          comment: ''
        };
        return {
          ...prev,
          reviewers: [...targetReviewers, reviewerObj],
          approvers: [...targetApprovers, approverObj]
        };
      }
    });
  };

  const addApprover = () => {
    const selectedDepartments = approvers.map(a => a.department);
    const availableDepartments = departments.filter(d => !selectedDepartments.includes(d.name));
    if (availableDepartments.length === 0) {
      message.warning('All departments assigned.');
      return;
    }
    const maxStage = approvers.length > 0 ? Math.max(...approvers.map(a => a.stage)) : 0;
    setApprovers([...approvers, {
      key: approvers.length,
      department: availableDepartments[0].name,
      mandatory: false,
      stage: maxStage > 0 ? maxStage : 1
    } as TemplateApproverRow]);
  };

  const removeApprover = (key: number) => {
    const filtered = approvers.filter(a => a.key !== key);
    setApprovers(filtered.map((a, i) => ({ ...a, key: i })));
  };

  const handleApproverChange = (key: number, field: string, value: unknown) => {
    setApprovers(approvers.map(a => a.key === key ? { ...a, [field]: value } : a));
  };

  const handleSave = async () => {
    await updateMetadata!({ approvers });
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <Card bordered={false}>
        <ApproversManager 
          approvers={approvers}
          setApprovers={setApprovers}
          departments={departments}
          addApprover={addApprover}
          removeApprover={removeApprover}
          handleApproverChange={handleApproverChange}
          handleApproverDepartmentChange={(key, val) => handleApproverChange(key, 'department', val)}
        />
        <Space style={{ marginTop: 16 }}>
          <Button type="primary" icon={<SaveOutlined />} onClick={handleSave}>
            Save Approvers
          </Button>
          <Button icon={<CloseOutlined />} onClick={() => setIsEditing(false)}>
            Cancel
          </Button>
        </Space>
      </Card>
    );
  }

  const usersToShow = getCurrentUsersToShow() || [];

  // Deduplicate users so that if a user is both reviewer and approver, they only show up once in the UI list
  const uniqueUsers: HubOrgMember[] = [];
  const seenUserIds = new Set();
  usersToShow.forEach(user => {
    const key = user.userId || user.email;
    if (key && !seenUserIds.has(key)) {
      seenUserIds.add(key);
      uniqueUsers.push(user);
    }
  });

  const canChangeSet = isEditing || (parsedTemplate.status === 'draft' || parsedTemplate.status === 'pending_revision');

  return (
    <Card bordered={false}>
      {/* Set Selector Dropdown */}
      {sets.length > 1 && (
        <div style={{ marginBottom: 20, padding: '16px', background: '#f9f9f9', borderRadius: '8px', border: '1px solid #f0f0f0' }}>
          <div style={{ fontWeight: '600', marginBottom: 8, fontSize: '14px', color: '#262626' }}>Select Approver Set:</div>
          {canChangeSet ? (
            <Select
              value={workflowApprovers?.selectedSetId || (sets[0] && sets[0].id)}
              style={{ width: '100%', marginBottom: 8 }}
              onChange={(setId) => {
                const selectedSet = sets.find(s => s.id === setId);
                if (selectedSet) {
                  // Reset users and set selection metadata
                  setWorkflowApprovers!({
                    reviewers: [],
                    approvers: [],
                    selectedSetId: selectedSet.id,
                    selectedSetName: selectedSet.name,
                    selectedSetComment: selectedSet.comment
                  });
                  // Update required departments/stages
                  if (updateMetadata) {
                    const customDepts = selectedSet.departments.map((item, idx) => ({
                      key: idx,
                      department: item.department,
                      mandatory: true,
                      stage: item.stage || 1
                    }));
                    updateMetadata({ approvers: customDepts as TemplateApproverRow[] });
                  }
                }
              }}
            >
              {sets.map(s => (
                <Option key={s.id} value={s.id}>{s.name}</Option>
              ))}
            </Select>
          ) : (
            <div style={{ fontWeight: '500', fontSize: '15px', color: '#1890ff', marginBottom: 8 }}>
              {workflowApprovers?.selectedSetName || 'Default Set'}
            </div>
          )}
          {workflowApprovers?.selectedSetComment && (
            <div style={{ fontSize: '13px', color: '#8c8c8c', fontStyle: 'italic' }}>
              Comment: {workflowApprovers.selectedSetComment}
            </div>
          )}
        </div>
      )}
      
      {/* If there's only 1 set (e.g. legacy/single set), but it has a name/comment, display it as text */}
      {sets.length === 1 && (workflowApprovers?.selectedSetName || workflowApprovers?.selectedSetComment) && (
        <div style={{ marginBottom: 20, padding: '12px 16px', background: '#f9f9f9', borderRadius: '8px', border: '1px solid #f0f0f0' }}>
          <div style={{ fontWeight: '600', color: '#595959', fontSize: '13px' }}>Approver Set:</div>
          <div style={{ fontWeight: '500', color: '#262626' }}>{workflowApprovers?.selectedSetName || 'Default Set'}</div>
          {workflowApprovers?.selectedSetComment && (
            <div style={{ fontSize: '12px', color: '#8c8c8c', fontStyle: 'italic', marginTop: 4 }}>
              Comment: {workflowApprovers.selectedSetComment}
            </div>
          )}
        </div>
      )}

      <div style={{ marginBottom: 16 }}>
        <Typography.Title level={5}>
          {parsedTemplate.status === 'pending_review' || parsedTemplate.status === 'reviewed'
            ? 'Reviewers Status'
            : parsedTemplate.status === 'draft' || parsedTemplate.status === 'pending_revision'
              ? 'Configured Approvers (Pre-set from Template)'
              : 'Approvers Status'}
        </Typography.Title>
        
        {/* Selected Approvers List (at the start section) */}
        {uniqueUsers.length === 0 ? (
          canEdit ? (
            <Card 
              style={{ 
                border: '2px dashed #d9d9d9', 
                borderRadius: '8px', 
                textAlign: 'center', 
                padding: '24px',
                cursor: 'pointer',
                backgroundColor: '#fafafa',
                marginBottom: 24
              }}
              onClick={() => {
                const el = document.getElementById('department-members-section');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
            >
              <PlusOutlined style={{ fontSize: '40px', color: '#1890ff', marginBottom: '12px' }} />
              <div style={{ fontWeight: '500', fontSize: '16px' }}>Assign Document Approvers</div>
              <div style={{ color: '#8c8c8c', marginTop: '4px' }}>Click here or use the plus buttons below to add members from the required departments</div>
            </Card>
          ) : (
            <Typography.Text type="secondary" italic>No approvers assigned yet.</Typography.Text>
          )
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 24 }}>
            {uniqueUsers.map((u, index) => (
              <Card 
                key={index} 
                size="small" 
                style={{ borderLeft: '4px solid #52c41a', borderRadius: '4px' }}
                extra={
                  canEdit ? (
                    <Button 
                      type="text" 
                      danger 
                      icon={<CloseOutlined />} 
                      onClick={() => handleUserToggle({ id: u.userId, first_name: u.name?.split(' ')[0] || '', last_name: u.name?.split(' ').slice(1).join(' ') || '', email: u.email, department: u.department })}
                    >
                      Remove
                    </Button>
                  ) : null
                }
              >
                <Descriptions size="small" column={2}>
                  <Descriptions.Item label="Name">{u.name}</Descriptions.Item>
                  <Descriptions.Item label="Email">{u.email}</Descriptions.Item>
                  <Descriptions.Item label="Department">
                    <Tag color="blue">{u.department || 'Other'}</Tag>
                    {(() => {
                      const deptConfig = approvers.find(a => a.department?.trim().toLowerCase() === u.department?.trim().toLowerCase());
                      if (deptConfig) {
                        return <Tag color="purple">Stage {deptConfig.stage || 1}</Tag>;
                      }
                      return null;
                    })()}
                  </Descriptions.Item>
                  <Descriptions.Item label="Role">
                    <Tag color={u.role === reviewerRoleSlug ? 'cyan' : 'gold'}>
                      {u.role === reviewerRoleSlug ? 'Reviewer' : 'Approver'}
                    </Tag>
                  </Descriptions.Item>
                </Descriptions>
              </Card>
            ))}
          </div>
        )}

        {/* Pre-selected Departments and Members Section */}
        {(() => {
          const isDocEntity = Boolean(parsedTemplate?.document_id || reviewerRoleSlug === 'document_reviewer');
          const docId = parsedTemplate?.document_id || parsedTemplate?.id || null;
          const entityKind = isDocEntity ? 'document' : 'template';
          const boundConsultants = isDocEntity && docId
            ? users.filter((u: any) =>
                (Boolean(u.is_consultant) || String(u.rbac_role_key || u.role || '').toLowerCase() === 'consultant') &&
                isEligibleWorkflowCandidate(u, 'document', docId)
              )
            : [];

          if ((!approvers || approvers.length === 0) && boundConsultants.length === 0) {
            return (
              <div style={{ marginTop: 24 }}>
                <Typography.Text type="secondary" italic>No required departments configured for this template.</Typography.Text>
              </div>
            );
          }

          return (
            <div id="department-members-section" style={{ marginTop: 24 }}>
              <Divider />
              {boundConsultants.length > 0 && (
                <Card
                  size="small"
                  title={<span style={{ fontWeight: '600' }}>Admin-Bound Consultants (This Document Only)</span>}
                  style={{ marginBottom: 16, backgroundColor: '#fbfbfb' }}
                >
                  <Select
                    mode="multiple"
                    style={{ width: '100%' }}
                    placeholder="Select bound consultant..."
                    disabled={!canEdit}
                    value={boundConsultants.filter(m => isUserSelected(m.id)).map(m => m.id as string | number)}
                    options={boundConsultants.map(m => ({ value: m.id as string | number, label: `${m.first_name || ''} ${m.last_name || ''} (${m.email || ''})`.trim() }))}
                    optionFilterProp="label"
                    onSelect={(id: string | number) => {
                      const member = boundConsultants.find(m => String(m.id) === String(id));
                      if (member && !isUserSelected(member.id)) handleUserToggle({ ...member, selectedDepartment: member.department || '' });
                    }}
                    onDeselect={(id: string | number) => {
                      const member = boundConsultants.find(m => String(m.id) === String(id));
                      if (member && isUserSelected(member.id)) handleUserToggle({ ...member, selectedDepartment: member.department || '' });
                    }}
                  />
                </Card>
              )}
              {approvers && approvers.length > 0 && (
                <>
                  <Typography.Title level={5} style={{ marginBottom: 16 }}>
                    🏢 Pre-selected Department Members
                  </Typography.Title>
                  <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
                    Choose members from the departments configured in this template using the dropdown of each department.
                  </Typography.Text>
                </>
              )}

              {(approvers || []).map((approver, idx) => {
                const deptInfo = Array.isArray(departments) ? departments.find(d => d.name && approver.department && d.name.trim().toLowerCase() === approver.department.trim().toLowerCase()) : null;
                const managerId = deptInfo ? deptInfo.manager : null;
                const deptUsers = users.filter(u => 
                  u.status === 'active' &&
                  isEligibleWorkflowCandidate(u, entityKind, docId) &&
                  (
                    (u.department && approver.department && u.department.trim().toLowerCase() === approver.department.trim().toLowerCase()) || 
                    (managerId && (String(u.id) === String(managerId) || String(u.userId) === String(managerId)))
                  )
                );

                return (
                  <Card 
                    key={`dept-card-${idx}`} 
                    size="small" 
                    title={
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: '600' }}>{approver.department} Department</span>
                        <span>
                          {approver.mandatory && <Tag color="red">Mandatory</Tag>}
                          <Tag color="blue">Stage {approver.stage || 1}</Tag>
                        </span>
                      </div>
                    }
                    style={{ marginBottom: 16, backgroundColor: '#fbfbfb' }}
                  >
                    {deptUsers.length === 0 ? (
                      <Typography.Text type="secondary" italic>No active members found in this department</Typography.Text>
                    ) : (
                      // Client task 11: pick the department's user from a dropdown (instead of a list of Add buttons).
                      <Select
                        mode="multiple"
                        style={{ width: '100%' }}
                        placeholder="Select user..."
                        disabled={!canEdit}
                        value={deptUsers.filter(m => isUserSelected(m.id)).map(m => m.id as string | number)}
                        options={deptUsers.map(m => ({ value: m.id as string | number, label: `${m.first_name || ''} ${m.last_name || ''} (${m.email || ''})`.trim() }))}
                        optionFilterProp="label"
                        onSelect={(id: string | number) => {
                          const member = deptUsers.find(m => String(m.id) === String(id));
                          if (member && !isUserSelected(member.id)) handleUserToggle({ ...member, selectedDepartment: approver.department });
                        }}
                        onDeselect={(id: string | number) => {
                          const member = deptUsers.find(m => String(m.id) === String(id));
                          if (member && isUserSelected(member.id)) handleUserToggle({ ...member, selectedDepartment: approver.department });
                        }}
                      />
                    )}
                  </Card>
                );
              })}
            </div>
          );
        })()}
      </div>
    </Card>
  );
};

export default TemplateApproversTab;
