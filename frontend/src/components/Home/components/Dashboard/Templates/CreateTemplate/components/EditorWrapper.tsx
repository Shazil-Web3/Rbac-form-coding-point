import React from 'react';
import UnifiedTextEditor from "../../../../../../TipTapEditor/EditorSwitch";
import type { DashboardItem } from '../../../../../../../pages/new/Hub/hubTypes';
import type { AuthUser } from '../../../../../../../types';
import type { TemplateContentData, TemplateLogo } from '../../templateTypes';

interface EditorWrapperProps {
  isActive?: boolean;
  user?: AuthUser | null;
  currentTemplateId?: string | number | null;
  contentData: TemplateContentData;
  setContentData: React.Dispatch<React.SetStateAction<TemplateContentData | null>>;
  /** Called with the editor change; the second argument says whether to save right away. */
  onAutoSaveRequested: (changeData: TemplateContentData, saveNow: boolean) => void;
  documentTitle?: string;
  template?: DashboardItem | null;
  status?: string;
  isDraft?: boolean;
  workflowApprovers?: unknown;
  approvers?: unknown;
  isRevise?: boolean;
  /** Pass true to lock the editor (archive / preview contexts). Defaults to false. */
  readOnly?: boolean;
  /** Whether commenting in TipTap is permitted independently of readOnly. */
  canComment?: boolean;
}

const EditorWrapper = ({
  isActive = true,
  user,
  currentTemplateId,
  contentData,
  setContentData,
  onAutoSaveRequested,
  documentTitle,
  template,
  status,
  isDraft,
  workflowApprovers,
  approvers,
  isRevise = false,
  readOnly = false,
  canComment
}: EditorWrapperProps) => {
  const effectiveIsDraft = isRevise ? false : Boolean(
    isDraft === true ||
    template?.status === 'draft' ||
    status === 'draft' ||
    String(template?.status || status || contentData?.status || '').toLowerCase() === 'draft'
  );

  const mergedInitial = React.useMemo(() => {
    const cd = contentData && typeof contentData === 'object' ? contentData : {};
    const docTitle = (documentTitle || '').trim();
    return {
      content: cd.content || '',
      comments: cd.comments || [],
      suggestions: cd.suggestions || [],
      references: cd.references || [],
      logo: cd.logo || null,
      // Client (video 2, 4:30): the title at the top of the pages stays connected to the Template Name of the Overview tab.
      // Only a header the user wrote himself (hasUserCustomizedHeader) is kept; otherwise the current name is shown, also
      // when the Content tab is opened again after the name was changed.
      headerHTML: cd.hasUserCustomizedHeader === true && cd.headerHTML
        ? cd.headerHTML
        : (docTitle || (cd.headerHTML !== undefined && cd.headerHTML !== '' ? cd.headerHTML : '')),
      footerHTML: cd.footerHTML || '',
      logoText: cd.logoText || '',
      logoTextRight: cd.logoTextRight || '',
      orientation: cd.orientation || 'portrait',
      paperSize: cd.paperSize || 'A4',
      pagesState: (() => {
        const ps = Array.isArray(cd.pagesState) ? [...cd.pagesState] : null;
        if (ps && ps[0] && ps[0].header && docTitle && cd.hasUserCustomizedHeader !== true) {
          ps[0] = { ...ps[0], header: { ...(ps[0].header || {}), content: docTitle } };
        }
        return ps || cd.pagesState || null;
      })(),
      status: cd.status || template?.status || status || (effectiveIsDraft ? 'draft' : undefined)
    };
  }, [contentData, documentTitle, template?.status, status, effectiveIsDraft]);

  return (
    <div style={{ padding: 0 }}>
      <UnifiedTextEditor
        isActive={isActive}
        mode="create"
        readOnly={readOnly}
        canComment={canComment}
        user={user}
        templateId={currentTemplateId}
        documentTitle={documentTitle}
        initialContent={mergedInitial}
        workflowApprovers={workflowApprovers}
        approvers={approvers || workflowApprovers}
        logo={mergedInitial.logo}
        setLogo={(logo: TemplateLogo | null) => setContentData(prev => ({ ...prev, logo }))}
        socketEnabled={!!currentTemplateId}
        template={template}
        status={status || template?.status || (effectiveIsDraft ? 'draft' : undefined)}
        isDraft={effectiveIsDraft}
        isRevise={isRevise}
        onContentChange={(changeData: Record<string, unknown>) => {
          setContentData(prev => {
            const safePrev: TemplateContentData & { logo?: TemplateLogo } = prev && typeof prev === 'object' ? (prev as TemplateContentData & { logo?: TemplateLogo }) : {};
            const cleanContentHtml = changeData?.htmlContent || changeData?.content || '';
            const next = { ...safePrev, ...changeData, content: cleanContentHtml } as TemplateContentData & { logo?: TemplateLogo | null };
            if (Object.prototype.hasOwnProperty.call(changeData, 'logo')) {
              if (changeData.logo === null) {
                next.logo = null;
              } else if (changeData.logo && typeof changeData.logo === 'object') {
                next.logo = { ...(safePrev.logo || {}), ...changeData.logo };
                if (!next.logo.preview && safePrev.logo?.preview) {
                  next.logo.preview = safePrev.logo.preview;
                }
                if (next.logo.width == null && safePrev.logo?.width != null) {
                  next.logo.width = safePrev.logo.width;
                }
                if (next.logo.height == null && safePrev.logo?.height != null) {
                  next.logo.height = safePrev.logo.height;
                }
              }
            }
            return next;
          });

          // Check source for smart autosave
          if (changeData.source === 'comment-system') {
            if (onAutoSaveRequested) {
              onAutoSaveRequested(changeData, true); // true = instant
            }
          } else {
            if (onAutoSaveRequested) {
              onAutoSaveRequested(changeData, false); // false = debounced
            }
          }
        }}
      />
    </div>
  );
};

export default EditorWrapper;
