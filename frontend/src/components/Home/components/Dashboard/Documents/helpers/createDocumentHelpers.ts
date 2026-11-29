import { stripCommentHighlights } from '../../../../../../utils/templateUtils';
import { extractCommentsPayload } from '../../../../../documentReview/hooks/useTemplatePreviewState';
import type { DashboardItem } from '../../../../../../pages/new/Hub/hubTypes';
import type { ContentEnvelope, DocumentContentData, StoredPage } from '../documentTypes';

export const roleColors: Record<string, string> = {
  author: 'gold',
  editor: 'blue',
  commenter: 'green',
  viewer: 'default'
};

export const DOC_REVIEWER_ROLE = 'document_reviewer';
export const DOC_APPROVER_ROLE = 'document_approver';

export const isMeaningfulContent = (content: unknown): boolean => {
  if (!content) return false;
  if (typeof content === 'object') {
    if ((content as ContentEnvelope).content !== undefined) return isMeaningfulContent((content as ContentEnvelope).content);
    if (Array.isArray(content) && content.length > 0) return true;
    return false;
  }
  if (typeof content !== 'string') return false;
  // Strip tags, entities, and whitespace
  const stripped = content
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, '')
    .replace(/\s+/g, '')
    .trim();
  return stripped.length > 0;
};

export const extractTemplateContent = (template?: DashboardItem | null): DocumentContentData => {
  if (!template) return { content: '', comments: [], suggestions: [], references: [], logo: null, logoText: '', logoTextRight: '', orientation: 'portrait', paperSize: 'A4', pagesState: null };

  let loadedData: DocumentContentData = {
    content: '',
    comments: [],
    suggestions: [],
    references: [],
    logo: null,
    logoText: '',
    logoTextRight: '',
    orientation: (template.orientation as string | undefined) || 'portrait',
    paperSize: (template.paperSize as string | undefined) || 'A4',
    pagesState: (template.pagesState as StoredPage[] | undefined) || null
  };

  // 1) Primary source: comments column (editor saves here during review/editing)
  if (template.comments) {
    try {
      let parsed: ContentEnvelope | string = template.comments as ContentEnvelope | string;
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed); } catch (_) {}
      }
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed); } catch (_) {}
      }
      if (parsed && typeof parsed === 'object') {
        if (parsed.content || parsed.logo) {
          loadedData.content = (parsed.content as string) || '';
          loadedData.comments = [];
          loadedData.suggestions = [];
          loadedData.references = (parsed.references && Array.isArray(parsed.references))
            ? parsed.references.filter(r => !r.isManual && r.refAnchor)
            : [];
          loadedData.manualReferences = parsed.manualReferences || (parsed.references && Array.isArray(parsed.references)
            ? parsed.references.filter(r => r.isManual || !r.refAnchor)
            : []);
          loadedData.logo = parsed.logo || null;
          loadedData.headerHTML = parsed.headerHTML ? stripCommentHighlights(parsed.headerHTML) : '';
          loadedData.footerHTML = parsed.footerHTML ? stripCommentHighlights(parsed.footerHTML) : '';
          loadedData.logoText = parsed.logoText || '';
          loadedData.logoTextRight = parsed.logoTextRight || '';
          if (parsed.orientation) loadedData.orientation = parsed.orientation;
          if (parsed.paperSize) loadedData.paperSize = parsed.paperSize;
          if (parsed.pagesState) loadedData.pagesState = parsed.pagesState;
        }
      } else if (typeof parsed === 'string' && parsed.includes('<')) {
        loadedData.content = parsed;
      }
    } catch (e) {
      if (typeof template.comments === 'string' && template.comments.includes('<')) {
        loadedData.content = template.comments;
      }
    }
  }

  // 2) Fallback: content column
  if (!loadedData.content && template.content) {
    try {
      let parsed: ContentEnvelope | string = template.content as ContentEnvelope | string;
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed); } catch (_) {}
      }
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed); } catch (_) {}
      }
      if (parsed && typeof parsed === 'object') {
        if (parsed.content) {
          loadedData.content = parsed.content as string;
          if (parsed.logo) loadedData.logo = parsed.logo;
          if (parsed.orientation) loadedData.orientation = parsed.orientation;
          if (parsed.paperSize) loadedData.paperSize = parsed.paperSize;
          if (parsed.pagesState) loadedData.pagesState = parsed.pagesState;
        } else if (parsed.sections && Array.isArray(parsed.sections)) {
          loadedData.content = parsed.sections.map(s => `<h3>${s.title || ''}</h3><div>${s.content || ''}</div>`).join('');
        }
      } else if (typeof parsed === 'string' && parsed.includes('<')) {
        loadedData.content = parsed;
      }
    } catch (parseError) {
      if (typeof template.content === 'string') {
        loadedData.content = template.content;
      }
    }
  }

  // Ensure content is a string
  if (Array.isArray(loadedData.content)) {
    loadedData.content = loadedData.content.join('');
  }

  // Strip highlights from main content
  loadedData.content = stripCommentHighlights(loadedData.content!);

  // Clean pagesState if present so individual pages don't carry highlight spans or comments
  if (loadedData.pagesState && Array.isArray(loadedData.pagesState)) {
    loadedData.pagesState = loadedData.pagesState.map(page => ({
      ...page,
      content: page.content ? stripCommentHighlights(page.content) : '',
      header: page.header ? { ...page.header, content: page.header.content ? stripCommentHighlights(page.header.content) : '' } : page.header,
      footer: page.footer ? { ...page.footer, content: page.footer.content ? stripCommentHighlights(page.footer.content) : '' } : page.footer,
    }));
  }

  // Always force comments and suggestions to empty array for documents created from templates
  loadedData.comments = [];
  loadedData.suggestions = [];

  return loadedData;
};

export const extractDocumentContent = (doc?: DashboardItem | null): DocumentContentData => {
  if (!doc) return { content: '', comments: [], suggestions: [], references: [], logo: null, logoText: '', logoTextRight: '', orientation: 'portrait', paperSize: 'A4', pagesState: null };

  const extracted = extractCommentsPayload(doc);
  return {
    content: extracted.contentHtml || (doc.content as string | undefined) || '',
    comments: extracted.comments || [],
    suggestions: extracted.suggestions || [],
    references: extracted.references || [],
    manualReferences: extracted.manualReferences || [],
    headerHTML: extracted.headerHTML || (doc.headerHTML as string | undefined) || '',
    footerHTML: extracted.footerHTML || (doc.footerHTML as string | undefined) || '',
    logo: extracted.logo || doc.logo || null,
    logoText: extracted.logoText || (doc.logoText as string | undefined) || '',
    logoTextRight: extracted.logoTextRight || (doc.logoTextRight as string | undefined) || '',
    orientation: extracted.orientation || (doc.orientation as string | undefined) || 'portrait',
    paperSize: extracted.paperSize || (doc.paperSize as string | undefined) || 'A4',
    pagesState: extracted.pagesState || doc.pagesState || null
  };
};

export const mapParticipantRoleForDb = (role: string) => (role === 'commenter' ? 'viewer' : role);

const createDocumentHelpers = {
  roleColors,
  DOC_REVIEWER_ROLE,
  DOC_APPROVER_ROLE,
  extractTemplateContent,
  extractDocumentContent,
  mapParticipantRoleForDb,
};

export default createDocumentHelpers;
