import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../utils/authService';
import apiClient from '../../../api/apiClient';
import { cachedGet } from '../../../api/cachedGet';
import { listDepartments, listOrgMembers } from '../../../api/users';
import { listTemplates } from '../../../api/templates';
import MainLayout from '../../../components/new/tailwind/MainLayout';
import CreateDocument from '../../../components/Home/components/Dashboard/Documents/CreateDocument';
import { Spin } from 'antd';

import ObsoleteReferenceWarningBar from '../../../components/documentReview/components/ObsoleteReferenceWarningBar';
import { useObsoleteReferences } from '../../../components/documentReview/hooks/useObsoleteReferences';
import type { DashboardItem } from './hubTypes';
import type { AccountDepartment, AccountUser } from '../../../components/Home/homeTypes';

export default function CreateDocumentHub() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const templateIdFromUrl = searchParams.get('templateId');
  // "Use Document": start the new document from an existing document
  const documentIdFromUrl = searchParams.get('documentId') || searchParams.get('docId');
  const needsInitialItem = Boolean(templateIdFromUrl || documentIdFromUrl);

  const [users, setUsers] = useState<AccountUser[]>([]);
  const [departments, setDepartments] = useState<AccountDepartment[]>([]);
  const [templates, setTemplates] = useState<DashboardItem[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<DashboardItem | null>(null);
  const [selectedDocument, setSelectedDocument] = useState<DashboardItem | null>(null);
  const [loading, setLoading] = useState(needsInitialItem);

  const { obsoleteDocs } = useObsoleteReferences({
    sourceType: documentIdFromUrl ? 'document' : 'template',
    sourceId: documentIdFromUrl || templateIdFromUrl,
    content: selectedDocument?.content || selectedTemplate?.content,
    elements: selectedTemplate?.comments
  });

  useEffect(() => {
    let isMounted = true;
    const loadData = async () => {
      const userId = user?.id || user?.userId;
      const orgId = user?.organization_id || user?.orgId || user?.org_id;
      if (!userId || !orgId) return;

      if (needsInitialItem) {
        setLoading(true);
      }

      const usersPromise = cachedGet('/api/users')
        .catch(() => listOrgMembers(userId))
        .then((raw) => {
          if (!isMounted) return;
          setUsers(Array.isArray(raw) ? raw : raw?.data || []);
        })
        .catch(() => {});

      const deptPromise = listDepartments(orgId)
        .then((raw) => {
          if (!isMounted) return;
          setDepartments(Array.isArray(raw) ? raw : raw?.data || []);
        })
        .catch(() => {});

      const templatesPromise = listTemplates(userId)
        .then((raw) => {
          const loaded = Array.isArray(raw) ? raw : raw?.data || [];
          if (isMounted) setTemplates(loaded);
          return loaded as DashboardItem[];
        })
        .catch(() => [] as DashboardItem[]);

      if (templateIdFromUrl) {
        try {
          const res = await apiClient.get(`/api/get_template/${templateIdFromUrl}`).catch(() => null);
          if (!isMounted) return;
          let matched: DashboardItem | null = null;
          if (res?.data) {
            matched = res.data?.template || res.data;
          }
          if (!matched) {
            const loadedTemplates = await templatesPromise;
            if (!isMounted) return;
            matched = loadedTemplates.find((t) => String(t.id) === String(templateIdFromUrl)) ?? null;
          }
          if (matched) {
            setSelectedTemplate(matched);
          }
        } catch (err) {
          console.error('Error loading template for document creation:', err);
        } finally {
          if (isMounted) setLoading(false);
        }
      } else if (documentIdFromUrl) {
        try {
          const res = await apiClient.get(`/api/get_document/${documentIdFromUrl}`).catch(() => null);
          if (!isMounted) return;
          if (res?.data) {
            const doc = res.data?.document || res.data;
            if (doc) setSelectedDocument(doc);
          }
        } catch (err) {
          console.error('Error loading document for document creation:', err);
        } finally {
          if (isMounted) setLoading(false);
        }
      } else {
        if (isMounted) setLoading(false);
      }

      await Promise.allSettled([usersPromise, deptPromise, templatesPromise]);
    };

    loadData();
    return () => {
      isMounted = false;
    };
  }, [user, templateIdFromUrl, documentIdFromUrl, needsInitialItem]);

  return (
    <MainLayout fullWidth={true}>
      <ObsoleteReferenceWarningBar
        obsoleteDocs={obsoleteDocs}
        itemType={documentIdFromUrl ? 'document' : 'template'}
      />
      {loading ? (
        <div className="flex flex-col items-center justify-center min-h-[400px] gap-3">
          <Spin size="large" />
          <span className="text-sm font-medium text-slate-500">Loading document editor...</span>
        </div>
      ) : (
        <CreateDocument
          navigate={navigate}
          user={user}
          users={users}
          templates={templates}
          template={selectedTemplate}
          document={selectedDocument}
          departments={departments}
          onSuccess={() => navigate('/dashboard')}
          onCancel={() => navigate('/dashboard')}
        />
      )}
    </MainLayout>
  );
}
