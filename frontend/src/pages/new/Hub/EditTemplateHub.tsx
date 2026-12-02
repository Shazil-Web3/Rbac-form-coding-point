import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../utils/authService';
import apiClient from '../../../api/apiClient';
import { cachedGet } from '../../../api/cachedGet';
import { listDepartments, listOrgMembers } from '../../../api/users';
import { listCategories, listTemplates } from '../../../api/templates';
import MainLayout from '../../../components/new/tailwind/MainLayout';
import EditTemplate from '../../../components/Home/components/Dashboard/Templates/EditTemplate';
import ReviseTemplate from '../../../components/Home/components/Dashboard/Templates/ReviseTemplate';
import ArchiveTemplate from '../../../components/Home/components/Dashboard/Templates/ArchiveTemplate';
import TemplatePreview from '../../../components/documentReview/TemplatePreview';
import ObsoleteReferenceWarningBar from '../../../components/documentReview/components/ObsoleteReferenceWarningBar';
import { useObsoleteReferences } from '../../../components/documentReview/hooks/useObsoleteReferences';
import { Spin } from 'antd';
import { isInvolvedInHubItem } from './utils/dashboardUtils';
import { canCreateEntity, canEditEntity, canObsoleteEntity } from '../../../utils/permissions';
import type { DashboardItem } from './hubTypes';
import type { AccountDepartment, AccountUser } from '../../../components/Home/homeTypes';
import type { TemplateCategory, TemplateListRow } from '../../../components/Home/components/Dashboard/Templates/templateTypes';

export default function EditTemplateHub() {
  const { tempId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [template, setTemplate] = useState<TemplateListRow | null>(null);
  const [users, setUsers] = useState<AccountUser[]>([]);
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [departments, setDepartments] = useState<AccountDepartment[]>([]);
  const [templates, setTemplates] = useState<TemplateListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [isRevising, setIsRevising] = useState(searchParams.get('revise') === 'true');
  const [isArchiving, setIsArchiving] = useState(searchParams.get('archive') === 'true');

  const { obsoleteDocs } = useObsoleteReferences({
    sourceType: 'template',
    sourceId: tempId,
    content: template?.content,
    elements: template?.comments
  });

  useEffect(() => {
    if (searchParams.get('revise') === 'true') {
      setIsRevising(true);
    }
    if (searchParams.get('archive') === 'true' || template?.status === 'archive_draft' || template?.status === 'archive_reviewed') {
      setIsArchiving(true);
    }
  }, [searchParams, template?.status]);

  const loadData = async () => {
    const userId = user?.id || user?.userId;
    const orgId = user?.organization_id || user?.orgId || user?.org_id;
    if (!userId || !orgId) return;

    try {
      setLoading(true);
      const tempPromise = apiClient
        .get(`/api/get_template/${tempId}`)
        .then((res) => {
          if (res?.data) {
            const raw = res.data;
            setTemplate(raw?.template || raw);
          }
        })
        .catch((err) => {
          console.error('Error loading template:', err);
        })
        .finally(() => {
          setLoading(false);
        });

      const usersPromise = cachedGet('/api/users')
        .catch(() => listOrgMembers(userId))
        .then((raw) => setUsers(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      const catPromise = listCategories(orgId)
        .then((raw) => setCategories(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      const deptPromise = listDepartments(orgId)
        .then((raw) => setDepartments(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      const allTempsPromise = listTemplates(userId)
        .then((raw) => setTemplates(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      await Promise.allSettled([tempPromise, usersPromise, catPromise, deptPromise, allTempsPromise]);
    } catch (err) {
      console.error('Error loading template dependencies:', err);
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the effect/callback runs on the listed values only (adding the rest would change when it runs)
  }, [tempId, user?.id]);

  const handleBack = () => {
    if (window.history && window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/dashboard');
    }
  };

  const obsoleteDocIds = obsoleteDocs.map((d) => d.id);
  const canEditTemplate = canEditEntity(user, 'template', template);
  const canCreateTemplate = canCreateEntity(user, 'template');
  const canObsoleteTemplate = canObsoleteEntity(user, 'template');

  return (
    <MainLayout fullWidth={true}>
      <ObsoleteReferenceWarningBar
        obsoleteDocs={obsoleteDocs}
        itemType="template"
        onRevise={() => { if (canCreateTemplate) setIsRevising(true); }}
        canRevise={canCreateTemplate}
      />
      {loading || !template ? (
        <div className="flex items-center justify-center min-h-[400px]">
          <Spin size="large" tip="Loading template..." />
        </div>
      ) : isArchiving && canObsoleteTemplate ? (
        <ArchiveTemplate
          template={template}
          user={user}
          users={users}
          categories={categories}
          departments={departments}
          templates={templates}
          fetchUserData={loadData}
          onCancel={handleBack}
          onSuccess={handleBack}
          obsoleteDocIds={obsoleteDocIds}
        />
      ) : isRevising && canCreateTemplate ? (
        <ReviseTemplate
          // @ts-expect-error -- this component is still plain JS; its props get real types when the Home dashboard is converted (Phases 11-13).
          isRevising={true}
          isRevise={true}
          template={template}
          user={user}
          users={users}
          categories={categories}
          departments={departments}
          templates={templates}
          fetchUserData={loadData}
          onCancel={handleBack}
          onSuccess={handleBack}
          obsoleteDocIds={obsoleteDocIds}
        />
      ) : !isArchiving && !isRevising && template.status === 'draft' && isInvolvedInHubItem(template as DashboardItem, user) ? (
        <EditTemplate
          template={template}
          user={user}
          users={users}
          categories={categories}
          departments={departments}
          templates={templates}
          fetchUserData={loadData}
          onCancel={handleBack}
          onSuccess={handleBack}
          readOnly={!canEditTemplate}
          // @ts-expect-error -- this component is still plain JS; its props get real types when the Home dashboard is converted (Phases 11-13).
          obsoleteDocIds={obsoleteDocIds}
        />
      ) : (
        <TemplatePreview
          template={template}
          currentUser={user}
          readOnly={isArchiving || isRevising || !isInvolvedInHubItem(template as DashboardItem, user) || !canEditTemplate}
          users={users}
          categories={categories}
          departments={departments}
          // @ts-expect-error -- this component is still plain JS; its props get real types when the Home dashboard is converted (Phases 11-13).
          fetchUserData={loadData}
          onCancel={handleBack}
          onRevise={() => setIsRevising(true)}
          onArchive={() => setIsArchiving(true)}
          obsoleteDocIds={obsoleteDocIds}
        />
      )}
    </MainLayout>
  );
}
