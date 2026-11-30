import React from 'react';
import { Card, Spin } from 'antd';
import PreviewEditor from '../../TipTapEditor/PreviewSwitch';
import TemplateApproversBar from '../components/TemplateApproversBar';
import type { AuthUser } from '../../../types';
import type { TemplateLogo } from '../../Home/components/Dashboard/Templates/templateTypes';
import type { PreviewItem } from '../../new/tailwind/UnifiedPreviewModal/previewTypes';
import type { PreviewComment, PreviewSuggestion, PreviewReferenceMarker } from '../previewItemTypes';

const WORKFLOW_REVIEW_APPROVAL_STATUSES = new Set([
  'pending_review',
  'reviewed',
  'pending_approval',
  'approved',
  'published',
]);

const isWorkflowReviewOrApproval = (status?: string | null) =>
  WORKFLOW_REVIEW_APPROVAL_STATUSES.has(status as string);

/** What the editor reports on every change (content plus header, footer, logo and layout). */
interface EditorChangeData {
  htmlContent?: string;
  content?: string;
  headerHTML?: string;
  footerHTML?: string;
  logoText?: string;
  logoTextRight?: string;
  logo?: { text?: string; textRight?: string } | null;
  orientation?: string;
  paperSize?: string;
  pagesState?: unknown[] | null;
}

type StateSetter<T> = (value: T) => void;

interface TemplateContentTabProps {
  /** The template or document being previewed. */
  parsedTemplate: PreviewItem;
  contentHtml?: string;
  loading?: boolean;
  comments?: PreviewComment[];
  suggestions?: PreviewSuggestion[];
  references?: PreviewReferenceMarker[];
  logo?: TemplateLogo | null;
  headerHTML?: string;
  footerHTML?: string;
  logoText?: string;
  logoTextRight?: string;
  orientation?: string;
  paperSize?: string;
  pagesState?: unknown[] | null;
  setHeaderHTML: StateSetter<string>;
  setFooterHTML: StateSetter<string>;
  setLogoText: StateSetter<string>;
  setLogoTextRight: StateSetter<string>;
  setLogo?: StateSetter<any>;
  setOrientation?: StateSetter<string>;
  setPaperSize?: StateSetter<string>;
  setPagesState?: StateSetter<any>;
  currentUser?: AuthUser | null;
  socketUpdateKey?: number | string;
  pagesContainerRef?: React.RefObject<HTMLDivElement | null>;
  setContentHtml: StateSetter<string>;
  handleCommentsChange?: (comments: any[]) => void;
  handleSuggestionsChange?: (suggestions: any[]) => void;
  handleReferencesChange?: (references: any[]) => void;
  emitCommentAdd?: (...args: any[]) => void;
  emitCommentUpdate?: (...args: any[]) => void;
  emitCommentDelete?: (...args: any[]) => void;
  emitSuggestionAdd?: (...args: any[]) => void;
  emitSuggestionUpdate?: (...args: any[]) => void;
  emitSuggestionDelete?: (...args: any[]) => void;
  /** Written on every keystroke so socket updates do not overwrite what the user is typing. */
  lastTypingTimeRef?: React.MutableRefObject<number>;
  userRole?: string;
  isDocument?: boolean;
  readOnly?: boolean;
  canComment?: boolean;
  isReferenceView?: boolean;
  handleReview?: () => void;
  handleApprove?: () => void;
  setShowRejectionModal?: (show: boolean) => void;
  isReviewing?: boolean;
  isApproving?: boolean;
  isRejecting?: boolean;
}

/** "Content" tab: the read/review editor for the template or document body. */
const TemplateContentTab = ({ 
  parsedTemplate, 
  contentHtml, 
  loading,
  comments, 
  suggestions, 
  references,
  logo,
  headerHTML,
  footerHTML,
  logoText,
  logoTextRight,
  orientation,
  paperSize,
  pagesState,
  setHeaderHTML,
  setFooterHTML,
  setLogoText,
  setLogoTextRight,
  setLogo,
  setOrientation,
  setPaperSize,
  setPagesState,
  currentUser, 
  socketUpdateKey, 
  pagesContainerRef,
  setContentHtml,
  handleCommentsChange,
  handleSuggestionsChange,
  handleReferencesChange,
  emitCommentAdd,
  emitCommentUpdate,
  emitCommentDelete,
  emitSuggestionAdd,
  emitSuggestionUpdate,
  emitSuggestionDelete,

  lastTypingTimeRef,
  userRole,
  isDocument = false,
  readOnly = false,
  canComment,
  isReferenceView = false,
  handleReview,
  handleApprove,
  setShowRejectionModal,
  isReviewing,
  isApproving,
  isRejecting
}: TemplateContentTabProps) => {
  const isWorkflowState = isWorkflowReviewOrApproval(parsedTemplate?.status);
  const documentTitle = parsedTemplate?.name || parsedTemplate?.title || '';

  const memoizedInitialContent = React.useMemo(() => ({
    content: contentHtml || '',
    headerHTML: headerHTML || '',
    footerHTML: footerHTML || '',
    logo: logo || null,
    logoText: logoText || '',
    logoTextRight: logoTextRight || '',
    orientation: orientation || 'portrait',
    paperSize: paperSize || 'A4',
    pagesState: pagesState || null
  }), [contentHtml, headerHTML, footerHTML, logo, logoText, logoTextRight, orientation, paperSize, pagesState]);

  return (
    <Card style={{ }} bodyStyle={{ padding: 0 }} bordered={false}>
      <div className="template-content-preview">
        <div className="template-editor-wrapper" style={{ display: 'flex', flexDirection: 'column', position: 'relative', minHeight: '800px', width: '100%' }}>
          {(() => {
            if (!contentHtml && parsedTemplate && loading) {
               return (
                <div style={{ textAlign: 'center', padding: '100px 0' }}>
                  <Spin size="large" />
                  <div style={{ marginTop: 16 }}>Loading content...</div>
                </div>
               );
            } else {
              return (
                <PreviewEditor
                  isDraft={String(parsedTemplate?.status ?? '').toLowerCase() === 'draft'}
                  user={currentUser}
                  currentUser={currentUser}
                  userRole={userRole} // Pass userRole
                  initialContent={memoizedInitialContent}
                  logo={logo}
                  setLogo={setLogo}
                  headerHTML={headerHTML}
                  footerHTML={footerHTML}
                  logoText={logoText}
                  logoTextRight={logoTextRight}
                  orientation={orientation}
                  paperSize={paperSize}
                  pagesState={pagesState}
                  comments={comments}
                  suggestions={suggestions}
                  references={references}
                  templateId={isDocument ? parsedTemplate.template_id : (parsedTemplate.id || parsedTemplate.template_id)}
                  documentId={isDocument ? (parsedTemplate.document_id || parsedTemplate.id) : undefined}
                  socketEnabled={true}
                  pagesContainerRef={pagesContainerRef}
                  isApprovalState={parsedTemplate?.status === 'pending_approval' || parsedTemplate?.status === 'approved'}
                  isDocument={isDocument}
                  readOnly={readOnly}
                  canComment={isReferenceView ? false : canComment}
                  hideCommentRail={['published', 'active'].includes(String(parsedTemplate?.status ?? '').toLowerCase())}
                  documentTitle={documentTitle}
                  syncTitleToHeader={isWorkflowState}
                  lockHeaderEditing={isWorkflowState || readOnly || isReferenceView}
                  approversContent={
                    <TemplateApproversBar
                      parsedTemplate={parsedTemplate}
                      currentUser={currentUser}
                      namesOnly={true}
                    />
                  }
                  onContentChange={(changeData: EditorChangeData) => {
                    // This is still needed for debounced changes
                    if (lastTypingTimeRef) {
                      lastTypingTimeRef.current = Date.now();
                    }
                    const htmlContent = changeData?.htmlContent || changeData?.content || '';
                    setContentHtml(htmlContent);
                    if (changeData?.headerHTML !== undefined) {
                      setHeaderHTML(changeData.headerHTML || '');
                    }
                    if (changeData?.footerHTML !== undefined) {
                      setFooterHTML(changeData.footerHTML || '');
                    }
                    if (changeData?.logoText !== undefined) {
                      setLogoText(changeData.logoText || '');
                    } else if (changeData?.logo?.text !== undefined) {
                      setLogoText(changeData.logo.text || '');
                    }
                    
                    if (changeData?.logoTextRight !== undefined) {
                      setLogoTextRight(changeData.logoTextRight || '');
                    } else if (changeData?.logo?.textRight !== undefined) {
                      setLogoTextRight(changeData.logo.textRight || '');
                    }

                    if (changeData?.orientation !== undefined && setOrientation) {
                      setOrientation(changeData.orientation || 'portrait');
                    }
                    if (changeData?.paperSize !== undefined && setPaperSize) {
                      setPaperSize(changeData.paperSize || 'A4');
                    }
                    if (changeData?.pagesState !== undefined && setPagesState) {
                      setPagesState(changeData.pagesState || null);
                    }
                  }}
                  onTyping={() => {
                    // Update typing time IMMEDIATELY on any user interaction
                    if (lastTypingTimeRef) {
                      lastTypingTimeRef.current = Date.now();
                    }
                  }}
                  onCommentsChange={handleCommentsChange}
                  onSuggestionsChange={handleSuggestionsChange}
                  onReferencesChange={handleReferencesChange}
                  onCommentAdd={emitCommentAdd}
                  onCommentUpdate={emitCommentUpdate}
                  onCommentDelete={emitCommentDelete}
                  onSuggestionAdd={emitSuggestionAdd}
                  onSuggestionUpdate={emitSuggestionUpdate}
                  onSuggestionDelete={emitSuggestionDelete}
                />
              );
            }
          })()}
        </div>
      </div>
    </Card>
  );
};

export default TemplateContentTab;
