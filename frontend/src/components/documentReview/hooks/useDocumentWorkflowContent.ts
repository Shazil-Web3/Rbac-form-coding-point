import { useState, useEffect, useRef, useCallback } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import apiClient from '../../../api/apiClient';
import { debounce } from 'lodash';
import { stripCommentHighlights } from '../../../utils/templateUtils';
import { asApiError } from '../../../utils/apiError';
import type { AuthUser } from '../../../types';
import type { PreviewItem } from '../../new/tailwind/UnifiedPreviewModal/previewTypes';
import type { PreviewComment, PreviewSuggestion } from '../previewItemTypes';
import type { ExtractedCommentsPayload } from './useTemplatePreviewState';
/* Document workflow preview: saves via REST only (no template socket rooms). */

const cleanPayloadContent = (content: any): any => {
  if (!content) return "";
  if (typeof content === 'string' && content.trim().startsWith('[')) {
    try {
      const blocks = JSON.parse(content);
      if (Array.isArray(blocks)) {
        const cleanedBlocks = blocks.map((block: any) => {
          if (block && typeof block.content === 'string') {
            return {
              ...block,
              content: stripCommentHighlights(block.content)
            };
          }
          return block;
        });
        return JSON.stringify(cleanedBlocks);
      }
    } catch (e) {}
  }
  return stripCommentHighlights(content);
};

/**
 * Loads, edits and saves the content of the document preview: HTML, comments, suggestions, references,
 * header / footer / logo / page layout. Saves through the REST API only (no socket rooms for documents).
 */
export const useDocumentWorkflowContent = (
  parsedTemplate: PreviewItem | null,
  initialData: (Partial<ExtractedCommentsPayload> & { content?: any }) | null | undefined,
  currentUser: AuthUser | null | undefined,
  pagesContainerRef: RefObject<HTMLElement | null> | undefined,
  setParsedTemplate?: Dispatch<SetStateAction<PreviewItem | null>>,
  readOnly = false
) => {
  const [contentHtml, setContentHtml] = useState<any>("");
  const [contentLoaded, setContentLoaded] = useState(false);
  const [comments, setComments] = useState<PreviewComment[]>([]);
  const [suggestions, setSuggestions] = useState<PreviewSuggestion[]>([]);
  const [references, setReferences] = useState<any[]>([]);
  const [manualReferences, setManualReferences] = useState<any[]>([]);
  const [logo, setLogo] = useState<any>(null);
  const [headerHTML, setHeaderHTML] = useState("");
  const [footerHTML, setFooterHTML] = useState("");
  const [logoText, setLogoText] = useState("");
  const [logoTextRight, setLogoTextRight] = useState("");
  const [orientation, setOrientation] = useState("portrait");
  const [paperSize, setPaperSize] = useState("A4");
  const [pagesState, setPagesState] = useState<any>(null);
  
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedContent, setLastSavedContent] = useState<any>("");

  // Refs for debouncing/callbacks
  const parsedTemplateRef = useRef(parsedTemplate);
  const currentUserRef = useRef(currentUser);
  const lastSavedContentRef = useRef("");
  const lastSavedPayloadRef = useRef("");
  const contentHtmlRef = useRef<any>("");
  const commentsRef = useRef<PreviewComment[]>([]);       // always-fresh comments — avoids stale closure
  const suggestionsRef = useRef<PreviewSuggestion[]>([]);    // always-fresh suggestions — avoids stale closure
  const referencesRef = useRef<any[]>([]);     // always-fresh references
  const manualReferencesRef = useRef<any[]>([]); // always-fresh manual references
  const logoRef = useRef<any>(null);          // always-fresh logo
  const headerHTMLRef = useRef("");
  const footerHTMLRef = useRef("");
  const logoTextRef = useRef("");
  const logoTextRightRef = useRef("");
  const orientationRef = useRef("portrait");
  const paperSizeRef = useRef("A4");
  const pagesStateRef = useRef<any>(null);
  const lastTypingTimeRef = useRef(0);
  const debouncedSaveRef = useRef<ReturnType<typeof debounce> | null>(null);
  const contentLoadedRef = useRef(false);

  // Sync refs
  useEffect(() => { contentLoadedRef.current = contentLoaded; }, [contentLoaded]);
  useEffect(() => { parsedTemplateRef.current = parsedTemplate; }, [parsedTemplate]);
  useEffect(() => { currentUserRef.current = currentUser; }, [currentUser]);
  useEffect(() => { lastSavedContentRef.current = lastSavedContent; }, [lastSavedContent]);
  useEffect(() => { contentHtmlRef.current = contentHtml; }, [contentHtml]);
  useEffect(() => { commentsRef.current = comments; }, [comments]);
  useEffect(() => { suggestionsRef.current = suggestions; }, [suggestions]);
  useEffect(() => { referencesRef.current = references; }, [references]);
  useEffect(() => { manualReferencesRef.current = manualReferences; }, [manualReferences]);
  useEffect(() => { logoRef.current = logo; }, [logo]);
  useEffect(() => { headerHTMLRef.current = headerHTML; }, [headerHTML]);
  useEffect(() => { footerHTMLRef.current = footerHTML; }, [footerHTML]);
  useEffect(() => { logoTextRef.current = logoText; }, [logoText]);
  useEffect(() => { logoTextRightRef.current = logoTextRight; }, [logoTextRight]);
  useEffect(() => { orientationRef.current = orientation; }, [orientation]);
  useEffect(() => { paperSizeRef.current = paperSize; }, [paperSize]);
  useEffect(() => { pagesStateRef.current = pagesState; }, [pagesState]);

  // Init from initialData
  useEffect(() => {
    if (initialData) {
      // Handle both contentHtml (Template style) and content (Document style)
      let initialHtml = initialData.contentHtml || initialData.content || "";
      
      // If it's a JSON string, try to parse it
      if (typeof initialHtml === 'string' && initialHtml.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(initialHtml);
          if (parsed && (typeof parsed.content === 'string' || Array.isArray(parsed.content))) {
            initialHtml = parsed.content;
          }
        } catch (e) {}
      }      setContentHtml(initialHtml);
      setLastSavedContent(initialHtml);
      setComments(initialData.comments || []);
      setSuggestions(initialData.suggestions || []);
      setReferences((initialData.references && Array.isArray(initialData.references))
        ? initialData.references.filter((r: any) => !r.isManual && r.refAnchor)
        : []);
      setManualReferences(initialData.manualReferences || (initialData.references && Array.isArray(initialData.references)
        ? initialData.references.filter((r: any) => r.isManual || !r.refAnchor)
        : []));
      if (initialData.logo) setLogo(initialData.logo);
      setHeaderHTML(initialData.headerHTML || "");
      setFooterHTML(initialData.footerHTML || "");
      setLogoText(initialData.logoText || "");
      setLogoTextRight(initialData.logoTextRight || "");
      if (initialData.orientation) setOrientation(initialData.orientation);
      if (initialData.paperSize) setPaperSize(initialData.paperSize);
      if (initialData.pagesState) setPagesState(initialData.pagesState);
      setContentLoaded(true);

      const initialPayload = {
        content: initialHtml,
        comments: initialData.comments || [],
        suggestions: initialData.suggestions || [],
        references: (initialData.references && Array.isArray(initialData.references))
          ? initialData.references.filter((r: any) => !r.isManual && r.refAnchor)
          : [],
        manualReferences: initialData.manualReferences || (initialData.references && Array.isArray(initialData.references)
          ? initialData.references.filter((r: any) => r.isManual || !r.refAnchor)
          : []),
        headerHTML: initialData.headerHTML || "",
        footerHTML: initialData.footerHTML || "",
        logo: initialData.logo || null,
        logoText: initialData.logoText || "",
        logoTextRight: initialData.logoTextRight || "",
        orientation: initialData.orientation || "portrait",
        paperSize: initialData.paperSize || "A4",
        pagesState: initialData.pagesState || null
      };
      lastSavedPayloadRef.current = JSON.stringify(initialPayload);
    }
  }, [initialData]);

  // Load latest content AND comments/suggestions on mount or document change
  useEffect(() => {

    const loadSavedContent = async () => {
      const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
      if (!documentId) return;
      try {
        const response = await apiClient.get(`/api/get_document/${documentId}`);
        const templateData = response.data;

        // Extract HTML content (prefer comments.content > content field)
        let loadedContent = null;
        let loadedComments = [];
        let loadedSuggestions = [];
        let loadedReferences = [];
        let loadedManualReferences = [];
        let loadedLogo = null;
        let loadedHeaderHTML = '';
        let loadedFooterHTML = '';
        let loadedLogoText = '';
        let loadedLogoTextRight = '';
        let loadedOrientation = 'portrait';
        let loadedPaperSize = 'A4';
        let loadedPagesState = null;

        if (templateData?.comments) {
          try {
            let commentsCol = templateData.comments;
            if (typeof commentsCol === 'string') {
              try { commentsCol = JSON.parse(commentsCol); } catch (_) {}
            }
            if (typeof commentsCol === 'string') {
              try { commentsCol = JSON.parse(commentsCol); } catch (_) {}
            }
            if (commentsCol && typeof commentsCol === 'object') {
              if (typeof commentsCol.content === 'string') loadedContent = commentsCol.content;
              if (Array.isArray(commentsCol.comments)) loadedComments = commentsCol.comments;
              if (Array.isArray(commentsCol.suggestions)) loadedSuggestions = commentsCol.suggestions;
              if (Array.isArray(commentsCol.references)) loadedReferences = commentsCol.references;
              if (Array.isArray(commentsCol.manualReferences)) loadedManualReferences = commentsCol.manualReferences;
              if (commentsCol.logo) loadedLogo = commentsCol.logo;
              if (typeof commentsCol.headerHTML === 'string') loadedHeaderHTML = commentsCol.headerHTML;
              if (typeof commentsCol.footerHTML === 'string') loadedFooterHTML = commentsCol.footerHTML;
              if (typeof commentsCol.logoText === 'string') loadedLogoText = commentsCol.logoText;
              if (typeof commentsCol.logoTextRight === 'string') loadedLogoTextRight = commentsCol.logoTextRight;
              if (commentsCol.orientation) loadedOrientation = commentsCol.orientation;
              if (commentsCol.paperSize) loadedPaperSize = commentsCol.paperSize;
              if (commentsCol.pagesState) loadedPagesState = commentsCol.pagesState;
            }
          } catch (e) { /* ignore parse error, fall through */ }
        }

        // Fallback: extract content from content field if not in comments column
        if (loadedContent === null && templateData?.content) {
          try {
            const contentField = typeof templateData.content === 'string' && templateData.content.trim().startsWith('{')
              ? JSON.parse(templateData.content)
              : templateData;
            loadedContent = typeof contentField?.content === 'string' ? contentField.content : templateData.content;
            if (!loadedHeaderHTML && typeof contentField?.headerHTML === 'string') loadedHeaderHTML = contentField.headerHTML;
            if (!loadedFooterHTML && typeof contentField?.footerHTML === 'string') loadedFooterHTML = contentField.footerHTML;
            if (loadedOrientation === 'portrait' && contentField?.orientation) loadedOrientation = contentField.orientation;
            if (loadedPaperSize === 'A4' && contentField?.paperSize) loadedPaperSize = contentField.paperSize;
            if (!loadedPagesState && contentField?.pagesState) loadedPagesState = contentField.pagesState;
          } catch (e) {
            loadedContent = templateData.content;
          }
        }

        if (loadedContent !== null) {
          // Original content is NOT underlined: the author's text stays plain, and only what a reviewer types afterwards is
          // underlined with that user's mark (client request, meeting of 2026-11-08).
          const ownedContent = loadedContent;
          setContentHtml(ownedContent);
          setLastSavedContent(ownedContent);
        }
        if (loadedComments.length > 0) setComments(loadedComments);
        if (loadedSuggestions.length > 0) setSuggestions(loadedSuggestions);
        if (loadedReferences.length > 0) setReferences(loadedReferences);
        if (loadedManualReferences.length > 0) setManualReferences(loadedManualReferences);
        if (loadedLogo) setLogo(loadedLogo);
        if (loadedHeaderHTML) setHeaderHTML(loadedHeaderHTML);
        if (loadedFooterHTML) setFooterHTML(loadedFooterHTML);
        if (loadedLogoText) setLogoText(loadedLogoText);
        if (loadedLogoTextRight) setLogoTextRight(loadedLogoTextRight);
        if (loadedOrientation) setOrientation(loadedOrientation);
        if (loadedPaperSize) setPaperSize(loadedPaperSize);
        if (loadedPagesState) setPagesState(loadedPagesState);

        const loadedPayload = {
          content: loadedContent,
          comments: loadedComments,
          suggestions: loadedSuggestions,
          references: loadedReferences,
          manualReferences: loadedManualReferences,
          headerHTML: loadedHeaderHTML,
          footerHTML: loadedFooterHTML,
          logo: loadedLogo,
          logoText: loadedLogoText,
          logoTextRight: loadedLogoTextRight,
          orientation: loadedOrientation,
          paperSize: loadedPaperSize,
          pagesState: loadedPagesState
        };
        lastSavedPayloadRef.current = JSON.stringify(loadedPayload);
      } catch (error) {
        console.error('Error loading saved template content:', error);
      }
    };

    loadSavedContent();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, [parsedTemplate?.document_id, parsedTemplate?.id]);

  // Unified debounced auto-save for content, comments, suggestions, and logos
  useEffect(() => {
    debouncedSaveRef.current = debounce(async (content) => {
      const documentId = parsedTemplateRef.current?.document_id || parsedTemplateRef.current?.id;
      const user = currentUserRef.current;
      if (!documentId) return;

      const cleanContent = cleanPayloadContent(content);

      const currentPayload = {
        content: cleanContent,
        comments: commentsRef.current || [],
        suggestions: suggestionsRef.current || [],
        references: referencesRef.current || [],
        manualReferences: manualReferencesRef.current || [],
        headerHTML: headerHTMLRef.current || '',
        footerHTML: footerHTMLRef.current || '',
        logo: logoRef.current,
        logoText: logoTextRef.current || '',
        logoTextRight: logoTextRightRef.current || '',
        orientation: orientationRef.current || 'portrait',
        paperSize: paperSizeRef.current || 'A4',
        pagesState: pagesStateRef.current || null
      };
      const currentPayloadStr = JSON.stringify(currentPayload);

      // Deep compare against last saved payload to avoid redundant saves
      if (lastSavedPayloadRef.current === currentPayloadStr) {
        console.log('⏭️ Save skipped: payload is identical to last saved');
        return;
      }

      console.log('📤 Sending save request to backend for document:', documentId);

      try {
        setIsSaving(true);
        // Include logo in the save data so it's preserved in the comments column
        const commentsPayload = {
          ...currentPayload,
          lastModified: new Date().toISOString(),
          lastModifiedBy: user?.id
        };
        const response = await apiClient.put(
          `/api/update_document_content/${documentId}`,
          { content: cleanContent, comments: JSON.stringify(commentsPayload), userId: user?.id, timestamp: Date.now() }
        );
        console.log('📥 Save response received:', response.status, response.data);

        if (response?.data?.success || (response.status >= 200 && response.status < 300)) {
           console.log('✅ Save successful!');
           setLastSavedContent(content);
           lastSavedPayloadRef.current = currentPayloadStr;
           
           // Sync status and approvers if they were returned (e.g. reverted to pending)
           if (response.data?.status && setParsedTemplate) {
             setParsedTemplate(prev => ({
               ...prev,
               status: response.data.status,
               template_approvers: response.data.template_approvers
             }));
           }
        } else {
           console.warn('⚠️ Save API returned non-success:', response.status, response.data);
        }
      } catch (error) {
        console.error('❌ Error saving content:', asApiError(error).message, asApiError(error).response?.data);
      } finally {
        setIsSaving(false);
      }
    }, 1500);

    return () => {
      if (debouncedSaveRef.current) {
        debouncedSaveRef.current.flush();
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, []);

  // Content, header, footer, logo or orientation change effect (triggering auto-save and socket)
  useEffect(() => {
    contentHtmlRef.current = contentHtml;
    headerHTMLRef.current = headerHTML;
    footerHTMLRef.current = footerHTML;
    logoRef.current = logo;
    logoTextRef.current = logoText;
    logoTextRightRef.current = logoTextRight;
    orientationRef.current = orientation;
    paperSizeRef.current = paperSize;
    pagesStateRef.current = pagesState;
    
    if (!contentLoadedRef.current) return;
    if (readOnly) return;
    
    const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
    if (!documentId) return;

    if (!contentHtml || (typeof contentHtml === 'string' && contentHtml.trim() === "")) return;

    if (debouncedSaveRef.current) {
      debouncedSaveRef.current(contentHtml);
    }
  }, [contentHtml, lastSavedContent, headerHTML, footerHTML, logo, logoText, logoTextRight, orientation, paperSize, pagesState, parsedTemplate, currentUser, readOnly]);


  // Helper: read the LIVE DOM content from the editor pages container.
  // This captures highlight spans (<span data-comment-id>, <span data-suggestededit-id>)
  // that were injected by CommentCore.applyHighlight() but never propagated to contentHtml state.
  const readFreshDomContent = useCallback(() => {
    const container = pagesContainerRef?.current;
    if (!container) return contentHtmlRef.current; // fallback to stale ref

    // Collect top-level blocks from all pages, deduplicated by block ID
    const allPageContents = container.querySelectorAll('.page-content');
    if (!allPageContents || allPageContents.length === 0) return contentHtmlRef.current;

    const seenBlockIds = new Set();
    const blockHtmlParts: string[] = [];

    allPageContents.forEach(pc => {
      const blocks = pc.querySelectorAll('[data-block-id]');
      blocks.forEach(block => {
        const blockId = block.getAttribute('data-block-id');

        // Skip blocks nested inside other blocks (artifact of extractContents)
        let parent = block.parentElement;
        let isNested = false;
        while (parent && parent !== pc) {
          if (parent.hasAttribute('data-block-id')) {
            isNested = true;
            break;
          }
          parent = parent.parentElement;
        }

        if (!isNested && !seenBlockIds.has(blockId)) {
          seenBlockIds.add(blockId);
          blockHtmlParts.push(block.outerHTML);
        }
      });
    });

    return blockHtmlParts.length > 0 ? blockHtmlParts.join('') : contentHtmlRef.current;
  }, [pagesContainerRef]);

  const manualSaveContent = async (contentOverride = null) => {
    if (readOnly) return true;
    const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
    // FIX: Read fresh DOM content to capture any highlights that may not have
    // propagated to contentHtml state yet (e.g., user clicks Save right after adding comment)
    const freshDom = readFreshDomContent();
    const toSave = contentOverride ?? freshDom;

    if (!documentId || !toSave) return false;
    
    try {
        if (debouncedSaveRef.current) debouncedSaveRef.current.cancel();
        setIsSaving(true);

        const cleanToSave = cleanPayloadContent(toSave);

        const currentPayload = {
          content: cleanToSave,
          comments: commentsRef.current || [],
          suggestions: suggestionsRef.current || [],
          references: referencesRef.current || [],
          manualReferences: manualReferencesRef.current || [],
          headerHTML: headerHTMLRef.current || '',
          footerHTML: footerHTMLRef.current || '',
          logo: logoRef.current,
          logoText: logoTextRef.current || '',
          logoTextRight: logoTextRightRef.current || ''
        };

        const commentsPayload = {
          ...currentPayload,
          lastModified: new Date().toISOString(),
          lastModifiedBy: currentUser?.id
        };

        const response = await apiClient.put(
            `/api/update_document_content/${documentId}`, 
            { 
              content: cleanToSave, 
              comments: JSON.stringify(commentsPayload),
              userId: currentUser?.id, 
              timestamp: Date.now() 
            }
        );
        
        if (response.data?.success || (response.status >= 200 && response.status < 300)) {
            setLastSavedContent(cleanToSave);
            lastSavedPayloadRef.current = JSON.stringify(currentPayload);
            
            // Sync status and approvers if they were returned
            if (response.data?.status && setParsedTemplate) {
              setParsedTemplate(prev => ({
                ...prev,
                status: response.data.status,
                template_approvers: response.data.template_approvers
              }));
            }
            return true;
        }
    } catch(e) { console.error(e); } 
    finally { setIsSaving(false); }
    return false;
  };

  // Instant Save handlers for comments/suggestions
  const handleCommentsChange = useCallback(async (updatedComments: PreviewComment[]) => {
    const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
    const currentSuggestions = suggestionsRef.current; // always-fresh, never overwrites saved suggestions
    if (!documentId) return;
    
    setComments(updatedComments);
    
    // FIX: Read LIVE DOM content which includes highlight spans added by applyHighlight()
    // Without this, contentHtmlRef.current is stale and doesn't contain the highlight markup,
    // so when the user saves without typing, the highlights are lost on reload.
    const freshContent = readFreshDomContent();
    
    // Update content state so auto-save and socket effects use the fresh content
    if (freshContent !== contentHtmlRef.current) {
      setContentHtml(freshContent);
      setLastSavedContent(freshContent); // prevent auto-save from re-saving stale content
    }

    try {
      const cleanContent = cleanPayloadContent(freshContent);
      const currentPayload = {
        content: cleanContent,
        comments: updatedComments,
        suggestions: currentSuggestions,
        references: updatedComments, 
        manualReferences: manualReferencesRef.current || [],
        headerHTML: headerHTMLRef.current || '',
        footerHTML: footerHTMLRef.current || '',
        logo: logoRef.current,
        logoText: logoTextRef.current || '',
        logoTextRight: logoTextRightRef.current || ''
      };
      lastSavedPayloadRef.current = JSON.stringify(currentPayload);

      const commentsData = {
        ...currentPayload,
        lastModified: new Date().toISOString(),
        lastModifiedBy: currentUser?.id
      };
      
      const response = await apiClient.put(`/api/update_document_content/${documentId}`,
        { content: cleanContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );

      // Sync status and approvers if they were returned
      if (response.data?.status && setParsedTemplate) {
        setParsedTemplate(prev => ({
          ...prev,
          status: response.data.status,
          template_approvers: response.data.template_approvers
        }));
      }
    } catch (e) { console.error(e); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, [parsedTemplate, currentUser, readFreshDomContent]);

  const handleSuggestionsChange = useCallback(async (updatedSuggestions: PreviewSuggestion[]) => {
    const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
    const currentComments = commentsRef.current; // always-fresh, never overwrites saved comments
    if (!documentId) return;
    
    setSuggestions(updatedSuggestions);
    
    // FIX: Read LIVE DOM content which includes highlight spans added by applyHighlight()
    const freshContent = readFreshDomContent();
    
    // Update content state so auto-save and socket effects use the fresh content
    if (freshContent !== contentHtmlRef.current) {
      setContentHtml(freshContent);
      setLastSavedContent(freshContent); // prevent auto-save from re-saving stale content
    }

    try {
      const cleanContent = cleanPayloadContent(freshContent);
      const currentPayload = {
        content: cleanContent,
        comments: currentComments,
        suggestions: updatedSuggestions,
        manualReferences: manualReferencesRef.current || [],
        headerHTML: headerHTMLRef.current || '',
        footerHTML: footerHTMLRef.current || '',
        logo: logoRef.current,
        logoText: logoTextRef.current || '',
        logoTextRight: logoTextRightRef.current || ''
      };
      lastSavedPayloadRef.current = JSON.stringify(currentPayload);

      const commentsData = {
        ...currentPayload,
        lastModified: new Date().toISOString(),
        lastModifiedBy: currentUser?.id
      };
      
      const response = await apiClient.put(`/api/update_document_content/${documentId}`,
        { content: cleanContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );

      // Sync status and approvers if they were returned
      if (response.data?.status && setParsedTemplate) {
        setParsedTemplate(prev => ({
          ...prev,
          status: response.data.status,
          template_approvers: response.data.template_approvers
        }));
      }
    } catch (e) { console.error(e); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, [parsedTemplate, currentUser, readFreshDomContent]);

  const handleReferencesChange = useCallback(async (updatedReferences: any[]) => {
    const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
    const currentComments = commentsRef.current;
    const currentSuggestions = suggestionsRef.current;
    const currentManualReferences = manualReferencesRef.current;
    if (!documentId) return;
    
    setReferences(updatedReferences);
    
    // Read LIVE DOM content to capture any highlights
    const freshContent = readFreshDomContent();
    
    // Update content state so auto-save uses the fresh content
    if (freshContent !== contentHtmlRef.current) {
      setContentHtml(freshContent);
      setLastSavedContent(freshContent);
    }

    try {
      const cleanContent = cleanPayloadContent(freshContent);
      const currentPayload = {
        content: cleanContent,
        comments: currentComments,
        suggestions: currentSuggestions,
        references: updatedReferences,
        manualReferences: currentManualReferences,
        headerHTML: headerHTMLRef.current || '',
        footerHTML: footerHTMLRef.current || '',
        logo: logoRef.current,
        logoText: logoTextRef.current || '',
        logoTextRight: logoTextRightRef.current || ''
      };
      lastSavedPayloadRef.current = JSON.stringify(currentPayload);

      const commentsData = {
        ...currentPayload,
        lastModified: new Date().toISOString(),
        lastModifiedBy: currentUser?.id
      };
      
      const response = await apiClient.put(`/api/update_document_content/${documentId}`,
        { content: cleanContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );

      // Sync status and approvers if they were returned
      if (response.data?.status && setParsedTemplate) {
        setParsedTemplate(prev => ({
          ...prev,
          status: response.data.status,
          template_approvers: response.data.template_approvers
        }));
      }
    } catch (e) { console.error(e); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, [parsedTemplate, currentUser, readFreshDomContent]);

  const handleManualReferencesChange = useCallback(async (updatedManualReferences: any[]) => {
    const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
    const currentComments = commentsRef.current;
    const currentSuggestions = suggestionsRef.current;
    const currentReferences = referencesRef.current;
    if (!documentId) return;
    
    setManualReferences(updatedManualReferences);
    
    // Read LIVE DOM content to capture any highlights
    const freshContent = readFreshDomContent();
    
    // Update content state so auto-save uses the fresh content
    if (freshContent !== contentHtmlRef.current) {
      setContentHtml(freshContent);
      setLastSavedContent(freshContent);
    }

    try {
      const cleanContent = cleanPayloadContent(freshContent);
      const currentPayload = {
        content: cleanContent,
        comments: currentComments,
        suggestions: currentSuggestions,
        references: currentReferences,
        manualReferences: updatedManualReferences,
        headerHTML: headerHTMLRef.current || '',
        footerHTML: footerHTMLRef.current || '',
        logo: logoRef.current,
        logoText: logoTextRef.current || '',
        logoTextRight: logoTextRightRef.current || ''
      };
      lastSavedPayloadRef.current = JSON.stringify(currentPayload);

      const commentsData = {
        ...currentPayload,
        lastModified: new Date().toISOString(),
        lastModifiedBy: currentUser?.id
      };
      
      const response = await apiClient.put(`/api/update_document_content/${documentId}`,
        { content: cleanContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );

      // Sync status and approvers if they were returned
      if (response.data?.status && setParsedTemplate) {
        setParsedTemplate(prev => ({
          ...prev,
          status: response.data.status,
          template_approvers: response.data.template_approvers
        }));
      }
    } catch (e) { console.error(e); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, [parsedTemplate, currentUser, readFreshDomContent]);

  const emitCommentAdd = () => {};
  const emitCommentUpdate = () => {};
  const emitCommentDelete = () => {};
  const emitSuggestionAdd = () => {};
  const emitSuggestionUpdate = () => {};
  const emitSuggestionDelete = () => {};


  return {
    contentLoaded,
    contentHtml,
    setContentHtml,
    comments,
    suggestions,
    logo,
    setLogo,
    headerHTML,
    footerHTML,
    setHeaderHTML,
    setFooterHTML,
    logoText,
    setLogoText,
    logoTextRight,
    setLogoTextRight,
    orientation,
    setOrientation,
    paperSize,
    setPaperSize,
    pagesState,
    setPagesState,
    isSaving,
    lastSavedContent,
    manualSaveContent,
    handleCommentsChange,
    handleSuggestionsChange,
    references,
    handleReferencesChange,
    manualReferences,
    handleManualReferencesChange,
    pagesContainerRef,
    socketUpdateKey: 0,
    lastTypingTimeRef,
    emitCommentAdd,
    emitCommentUpdate,
    emitCommentDelete,
    emitSuggestionAdd,
    emitSuggestionUpdate,
    emitSuggestionDelete
  };
};
