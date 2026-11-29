import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../utils/authService';
import { cachedGet } from '../../../api/cachedGet';
import { listDepartments, listOrgMembers } from '../../../api/users';
import { listCategories, listTemplates } from '../../../api/templates';
import MainLayout from '../../../components/new/tailwind/MainLayout';
import CreateTemplateContainer from '../../../components/Home/components/Dashboard/Templates/CreateTemplate/CreateTemplateContainer';
import type { AccountDepartment, AccountUser } from '../../../components/Home/homeTypes';
import type { TemplateCategory, TemplateListRow } from '../../../components/Home/components/Dashboard/Templates/templateTypes';

export default function CreateTemplateHub() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [users, setUsers] = useState<AccountUser[]>([]);
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [departments, setDepartments] = useState<AccountDepartment[]>([]);
  const [templates, setTemplates] = useState<TemplateListRow[]>([]);

  useEffect(() => {
    let isMounted = true;
    const loadData = async () => {
      const userId = user?.id || user?.userId;
      const orgId = user?.organization_id || user?.orgId || user?.org_id;
      if (!userId || !orgId) return;

      try {
        const [usersRes, catRes, deptRes, tempRes] = await Promise.allSettled([
          cachedGet('/api/users').catch(() => listOrgMembers(userId)),
          listCategories(orgId),
          listDepartments(orgId),
          listTemplates(userId)
        ]);

        if (!isMounted) return;

        if (usersRes.status === 'fulfilled') {
          const raw = usersRes.value;
          setUsers(Array.isArray(raw) ? raw : raw?.data || []);
        }
        if (catRes.status === 'fulfilled') {
          const raw = catRes.value;
          setCategories(Array.isArray(raw) ? raw : raw?.data || []);
        }
        if (deptRes.status === 'fulfilled') {
          const raw = deptRes.value;
          setDepartments(Array.isArray(raw) ? raw : raw?.data || []);
        }
        if (tempRes.status === 'fulfilled') {
          const raw = tempRes.value;
          setTemplates(Array.isArray(raw) ? raw : raw?.data || []);
        }
      } catch (err) {
        console.error('Error loading template creation dependencies:', err);
      }
    };

    loadData();
    return () => { isMounted = false; };
  }, [user]);

  return (
    <MainLayout fullWidth={true}>
      <CreateTemplateContainer
        user={user}
        users={users}
        categories={categories}
        departments={departments}
        templates={templates}
        onSuccess={() => navigate('/dashboard')}
        onCancel={() => navigate('/dashboard')}
      />
    </MainLayout>
  );
}
