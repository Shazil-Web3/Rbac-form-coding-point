import { useState, useEffect, useRef, useCallback } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import apiClient from '../../../api/apiClient';
import { debounce } from 'lodash';
import { socket } from '../../../utils/SocketProvider';
import { asApiError } from '../../../utils/apiError';
import type { AuthUser } from '../../../types';
import type { PreviewItem } from '../../new/tailwind/UnifiedPreviewModal/previewTypes';
import type { PreviewComment, PreviewSuggestion } from '../previewItemTypes';
import type { ExtractedCommentsPayload } from './useTemplatePreviewState';

/**
 * Loads, edits and saves the content of the template preview: HTML, comments, suggestions, references,
 * header / footer / logo / page layout. Auto-saves (debounced), saves on demand, and keeps other
 * people's changes in sync through the socket.
 */
export const useTemplateContent = (
  parsedTemplate: PreviewItem,
  initialData: Partial<ExtractedCommentsPayload> | null | undefined,
  currentUser: AuthUser | null | undefined,
  pagesContainerRef: RefObject<HTMLElement | null> | undefined,
  setParsedTemplate?: Dispatch<SetStateAction<PreviewItem>>,
  readOnly = false
) => {
  const [contentHtml, setContentHtml] = useState<any>("");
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
  const debouncedSocketEmitRef = useRef<ReturnType<typeof debounce> | null>(null);
  const lastSocketUpdateRef = useRef(0);
  // True while applying a socket-received content update: the content-change effect below
  // must NEVER re-emit received content back to the server (idle-peer echo loop).
  const isRemoteUpdateRef = useRef(false);
  // Guard to prevent the debounced auto-save from firing immediately after
  // initial load with a stale suggestionsRef (which could overwrite resolved suggestions).
  const isInitialLoadRef = useRef(true);
  const contentLoadedRef = useRef(false);

  // Sync refs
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
      if (initialData.contentHtml) {
        setContentHtml(initialData.contentHtml || "");
        setLastSavedContent(initialData.contentHtml || "");
        contentLoadedRef.current = true;
      }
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
      if (initialData.orientation) {
        setOrientation(initialData.orientation);
        orientationRef.current = initialData.orientation;
      }
      if (initialData.paperSize) {
        setPaperSize(initialData.paperSize);
        paperSizeRef.current = initialData.paperSize;
      }
      if (initialData.pagesState) {
        setPagesState(initialData.pagesState);
        pagesStateRef.current = initialData.pagesState;
      }

      const initialPayload = {
        content: initialData.contentHtml || "",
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

  // Load latest content AND comments/suggestions on mount or template change
  useEffect(() => {
    const loadSavedContent = async () => {
      const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
      if (!templateId) return;
      try {
        // Use the full template endpoint so we get the 'comments' column
        // which contains both the HTML content and the comments/suggestions arrays
        const response = await apiClient.get(`/api/get_template/${templateId}`);
        const templateData = response.data;

        // Extract HTML content (prefer comments.content > content field)
        let loadedContent: any = null;
        let loadedComments: PreviewComment[] = [];
        let loadedSuggestions: PreviewSuggestion[] = [];
        let loadedReferences: any[] = [];
        let loadedManualReferences: any[] = [];
        let loadedLogo: any = null;
        let loadedHeaderHTML = '';
        let loadedFooterHTML = '';
        let loadedLogoText = '';
        let loadedLogoTextRight = '';
        let loadedOrientation = 'portrait';
        let loadedPaperSize = 'A4';
        let loadedPagesState: any = null;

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
        // Always set comments/suggestions/logo from the fresh DB data
        // (even if empty — that's the ground truth)
        setComments(loadedComments);
        setSuggestions(loadedSuggestions);
        setReferences(loadedReferences.filter((r: any) => !r.isManual && r.refAnchor));
        setManualReferences(loadedManualReferences.length > 0 ? loadedManualReferences : loadedReferences.filter((r: any) => r.isManual || !r.refAnchor));
        if (loadedLogo) setLogo(loadedLogo);
        setHeaderHTML(loadedHeaderHTML || "");
        setFooterHTML(loadedFooterHTML || "");
        setLogoText(loadedLogoText || "");
        setLogoTextRight(loadedLogoTextRight || "");
        const finalOrientation = loadedOrientation || orientationRef.current || initialData?.orientation || "portrait";
        const finalPaperSize = loadedPaperSize || paperSizeRef.current || initialData?.paperSize || "A4";
        const finalPagesState = loadedPagesState || pagesStateRef.current || initialData?.pagesState || null;
        setOrientation(finalOrientation);
        orientationRef.current = finalOrientation;
        setPaperSize(finalPaperSize);
        paperSizeRef.current = finalPaperSize;
        setPagesState(finalPagesState);
        pagesStateRef.current = finalPagesState;

        const initialPayload = {
          content: loadedContent || "",
          comments: loadedComments || [],
          suggestions: loadedSuggestions || [],
          references: loadedReferences.filter((r: any) => !r.isManual && r.refAnchor) || [],
          manualReferences: loadedManualReferences.length > 0 ? loadedManualReferences : loadedReferences.filter((r: any) => r.isManual || !r.refAnchor) || [],
          headerHTML: loadedHeaderHTML || "",
          footerHTML: loadedFooterHTML || "",
          logo: loadedLogo || null,
          logoText: loadedLogoText || "",
          logoTextRight: loadedLogoTextRight || "",
          orientation: loadedOrientation || "portrait",
          paperSize: loadedPaperSize || "A4",
          pagesState: loadedPagesState || null
        };
        lastSavedPayloadRef.current = JSON.stringify(initialPayload);
        contentLoadedRef.current = true;
        isInitialLoadRef.current = false;
      } catch (error) {
        console.error('Error loading saved content:', error);
        contentLoadedRef.current = true;
        isInitialLoadRef.current = false;
      }
    };
    loadSavedContent();
    // Allow auto-save to fire only after 3 seconds, giving all refs time to settle
    const initialLoadTimer = setTimeout(() => {
      isInitialLoadRef.current = false;
    }, 3000);
    return () => clearTimeout(initialLoadTimer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, [parsedTemplate?.id, parsedTemplate?.template_id]);

  // Debounced Save Logic
  useEffect(() => {
    debouncedSaveRef.current = debounce(async (content: any) => {
      console.log('💾 Auto-save triggered for content length:', content?.length);
      const tpl = parsedTemplateRef.current;
      const user = currentUserRef.current;
      const templateId = tpl?.id || tpl?.template_id;

      if (!contentLoadedRef.current) {
        console.log('⏭️ Save skipped: editor content not loaded from DB yet');
        return;
      }

      if (!templateId || !content) {
        console.log('⏭️ Save skipped: no ID or content');
        return;
      }

      // Guard: Don't auto-save within the first 3 seconds of mount.
      // Refs (suggestionsRef, commentsRef) may not have settled yet from the initial
      // DB load, and saving now would overwrite resolved suggestion history with empty arrays.
      if (isInitialLoadRef.current) {
        console.log('⏭️ Save skipped: initial load guard active');
        return;
      }

      const currentPayload = {
        content,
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

      if (currentPayloadStr === lastSavedPayloadRef.current) {
        console.log('⏭️ Save skipped: payload is identical to last saved');
        return;
      }

      console.log('📤 Sending save request to backend for template:', templateId);

      try {
        setIsSaving(true);
        // Include logo in the save data so it's preserved in the comments column
        const commentsPayload = {
          ...currentPayload,
          lastModified: new Date().toISOString(),
          lastModifiedBy: user?.id
        };
        const response = await apiClient.put(
          `/api/update_template_content/${templateId}`,
          { content, comments: JSON.stringify(commentsPayload), userId: user?.id, timestamp: Date.now() }
        );
        console.log('📥 Save response received:', response.status, response.data);

        if (response?.data?.success || (response.status >= 200 && response.status < 300)) {
           console.log('✅ Save successful!');
           setLastSavedContent(content);
           lastSavedPayloadRef.current = currentPayloadStr;
           // The server may have sent the template back to "pending_review" (content changed while "reviewed"):
           // show the new status and reviewer list without a reload.
           if (response.data?.status && setParsedTemplate) {
             setParsedTemplate((prev) => ({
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
  }, [setParsedTemplate]);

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
    
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (!templateId) return;
    if (readOnly) return;
    // Socket-received content must never be saved or re-emitted: the peer already has it.
    if (isRemoteUpdateRef.current) {
      isRemoteUpdateRef.current = false;
      return;
    }
    // For header/footer/logo/orientation, deduplication is handled via commentsPayload comparison
    if (!contentHtml) return;

    if (debouncedSaveRef.current) {
      debouncedSaveRef.current(contentHtml);
    }

    if (!debouncedSocketEmitRef.current) {
        debouncedSocketEmitRef.current = debounce((content: any, hHTML: string, fHTML: string, tId: string | number, uId: any) => {
            socket.emit('updateTemplateContent', { 
                templateId: tId, 
                content,
                headerHTML: hHTML,
                footerHTML: fHTML,
                userId: uId,
                timestamp: Date.now()
            });
        }, 300);
    }
    debouncedSocketEmitRef.current(contentHtml, headerHTML, footerHTML, templateId, currentUser?.id);

    return () => {
      if (debouncedSocketEmitRef.current) {
        debouncedSocketEmitRef.current.flush();
      }
    };
  }, [contentHtml, lastSavedContent, headerHTML, footerHTML, logo, logoText, logoTextRight, orientation, paperSize, pagesState, parsedTemplate, currentUser, readOnly]);


  // Helper: read the LIVE DOM content from the editor pages container.
  // This captures highlight spans (<span data-comment-id>, <span data-suggestededit-id>)
  // that were injected by CommentCore.applyHighlight() but never propagated to contentHtml state.
  const readFreshDomContent = useCallback(() => {
    const container = pagesContainerRef?.current as HTMLElement | null | undefined;
    if (!container) return contentHtmlRef.current; // fallback to stale ref

    // Collect top-level blocks from all pages, deduplicated by block ID
    const allPageContents = container.querySelectorAll('.page-content');
    if (!allPageContents || allPageContents.length === 0) return contentHtmlRef.current;

    const seenBlockIds = new Set<string | null>();
    const blockHtmlParts: string[] = [];

    allPageContents.forEach((pc: Element) => {
      const blocks = pc.querySelectorAll('[data-block-id]');
      blocks.forEach((block: Element) => {
        const blockId = block.getAttribute('data-block-id');

        // Skip blocks nested inside other blocks (artifact of extractContents)
        let parent: Element | null = block.parentElement;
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

  const manualSaveContent = async (contentOverride: any = null) => {
    if (readOnly) return true;
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    // FIX: Read fresh DOM content to capture any highlights that may not have
    // propagated to contentHtml state yet (e.g., user clicks Save right after adding comment)
    const freshDom = readFreshDomContent();
    const toSave = contentOverride ?? freshDom;

    if (!templateId || !toSave) return false;
    
    try {
        if (debouncedSaveRef.current) debouncedSaveRef.current.cancel();
        setIsSaving(true);

        const currentPayload = {
          content: toSave,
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
            `/api/update_template_content/${templateId}`, 
            { 
              content: toSave, 
              comments: JSON.stringify(commentsPayload),
              userId: currentUser?.id, 
              timestamp: Date.now() 
            }
        );
        
        if (response.data?.success || (response.status >= 200 && response.status < 300)) {
            setLastSavedContent(toSave);
            lastSavedPayloadRef.current = JSON.stringify(currentPayload);
            return true;
        }
    } catch(e) { console.error(e); } 
    finally { setIsSaving(false); }
    return false;
  };

  // Instant Save handlers for comments/suggestions
  const handleCommentsChange = useCallback(async (updatedComments: PreviewComment[]) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    const currentSuggestions = suggestionsRef.current; // always-fresh, never overwrites saved suggestions
    if (!templateId) return;
    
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
      const currentPayload = {
        content: freshContent,
        comments: updatedComments,
        suggestions: currentSuggestions,
        references: referencesRef.current || [],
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
      
      await apiClient.put(`/api/update_template_content/${templateId}`,
        { content: freshContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );
      socket.emit('commentsUpdated', { templateId, comments: updatedComments });
    } catch (e) { console.error(e); }
  }, [parsedTemplate, currentUser, readFreshDomContent]);

  const handleSuggestionsChange = useCallback(async (updatedSuggestions: PreviewSuggestion[]) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    const currentComments = commentsRef.current; // always-fresh, never overwrites saved comments
    if (!templateId) return;

    // MERGE: preserve any resolved (approved/declined) suggestions that aren't in the
    // incoming list. This prevents a race where a new suggestion save drops history entries
    // that were saved by a different action.
    const incomingIds = new Set(updatedSuggestions.map((s: PreviewSuggestion) => s.id));
    const preservedResolved = (suggestionsRef.current || []).filter(
      (s: PreviewSuggestion) => !incomingIds.has(s.id) && (s.status === 'approved' || s.status === 'declined')
    );
    const mergedSuggestions = [...updatedSuggestions, ...preservedResolved];
    
    setSuggestions(mergedSuggestions);
    
    // FIX: Read LIVE DOM content which includes highlight spans added by applyHighlight()
    const freshContent = readFreshDomContent();
    
    // Update content state so auto-save and socket effects use the fresh content
    if (freshContent !== contentHtmlRef.current) {
      setContentHtml(freshContent);
      setLastSavedContent(freshContent); // prevent auto-save from re-saving stale content
    }

    try {
      const currentPayload = {
        content: freshContent,
        comments: currentComments,
        suggestions: mergedSuggestions,
        references: referencesRef.current || [],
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
      
      await apiClient.put(`/api/update_template_content/${templateId}`,
        { content: freshContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );
      socket.emit('suggestionsUpdated', { templateId, suggestions: mergedSuggestions });
    } catch (e) { console.error(e); }
  }, [parsedTemplate, currentUser, readFreshDomContent]);

  // Socket Logic
  useEffect(() => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (!templateId) return;

    socket.emit('joinTemplate', { templateId, mode: 'preview' });
    socket.emit('joinTemplateRoom', {
        templateId,
        userId: currentUser?.id,
        userEmail: currentUser?.email,
        userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
        role: currentUser?.role
    });

    const handleContentUpdate = (data: any) => {
        if (data.userId !== currentUser?.id) {
             const now = Date.now();
             if (now - lastSocketUpdateRef.current < 1000) return;

             // If user is actively typing, don't overwrite their local state with socket updates
             if (now - lastTypingTimeRef.current < 3000) return;

             lastSocketUpdateRef.current = now;

             const contentChanged = data.content !== undefined && data.content !== contentHtmlRef.current;
             const headerChanged = data.headerHTML !== undefined && data.headerHTML !== headerHTMLRef.current;
             const footerChanged = data.footerHTML !== undefined && data.footerHTML !== footerHTMLRef.current;
             if (!contentChanged && !headerChanged && !footerChanged) return;

             // Mark the incoming state as remote BEFORE updating it, so the content-change
             // effect never re-emits received content back to the server.
             isRemoteUpdateRef.current = true;

             if (contentChanged) {
                setContentHtml(data.content);
                setLastSavedContent(data.content);
             }

             if (headerChanged) {
                setHeaderHTML(data.headerHTML || "");
             }

             if (footerChanged) {
                setFooterHTML(data.footerHTML || "");
             }
        }
    };
    
    // Comment/Suggestion handlers
    const handleCommentAdded = ({ comment }: any) => {
        setComments(prev => {
             const updated = [...prev, comment];
             handleCommentsChange(updated); 
             return updated; 
        });
    };
    const handleCommentUpdated = ({ commentId, updates }: any) => {
        setComments(prev => {
             const updated = prev.map(c => c.id === commentId ? { ...c, ...updates } : c);
             handleCommentsChange(updated);
             return updated;
        });
    };
    const handleCommentDeleted = ({ commentId }: any) => {
        setComments(prev => {
             const updated = prev.filter(c => c.id !== commentId);
             handleCommentsChange(updated);
             return updated;
        });
    };
    
    const handleSuggestionAdded = ({ suggestion }: any) => {
         setSuggestions(prev => {
             const updated = [...prev, suggestion];
             handleSuggestionsChange(updated);
             return updated;
         });
    };
    const handleSuggestionUpdated = ({ suggestionId, updates }: any) => {
         setSuggestions(prev => {
             const updated = prev.map(s => s.id === suggestionId ? { ...s, ...updates } : s);
             handleSuggestionsChange(updated);
             return updated;
         });
    };
    const handleSuggestionDeleted = ({ suggestionId }: any) => {
         setSuggestions(prev => {
             const updated = prev.filter(s => s.id !== suggestionId);
             handleSuggestionsChange(updated);
             return updated;
         });
    };

    socket.on('templateContentUpdated', handleContentUpdate);
    socket.on('templateContentUpdate', handleContentUpdate); // Listen to legacy event too
    
    socket.on('commentAdded', handleCommentAdded);
    socket.on('commentUpdated', handleCommentUpdated);
    socket.on('commentDeleted', handleCommentDeleted);
    socket.on('suggestionAdded', handleSuggestionAdded);
    socket.on('suggestionUpdated', handleSuggestionUpdated);
    socket.on('suggestionDeleted', handleSuggestionDeleted);

    socket.on('templateApproversUpdated', ({ templateId: updatedId, template_approvers, status }: any) => {
        if (setParsedTemplate && String(updatedId) === String(templateId)) {
            setParsedTemplate((prev: PreviewItem) => ({
                ...prev,
                template_approvers,
                status
            }));
        }
    });

    return () => {
        socket.off('templateContentUpdated', handleContentUpdate);
        socket.off('templateContentUpdate', handleContentUpdate);
        
        socket.off('commentAdded', handleCommentAdded);
        socket.off('commentUpdated', handleCommentUpdated);
        socket.off('commentDeleted', handleCommentDeleted);
        socket.off('suggestionAdded', handleSuggestionAdded);
        socket.off('suggestionUpdated', handleSuggestionUpdated);
        socket.off('suggestionDeleted', handleSuggestionDeleted);
        socket.off('templateApproversUpdated');
        
        socket.emit('leaveTemplate', { templateId });
        socket.emit('leaveTemplateRoom', { templateId });
    };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the hook runs on the listed values only (adding the rest would change when it runs)
  }, [parsedTemplate?.id, parsedTemplate?.template_id]);

  // Emitters
  const emitCommentAdd = (comment: PreviewComment) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (templateId) socket.emit('addComment', { templateId, comment });
  };
  const emitCommentUpdate = (commentId: string | number, updates: Partial<PreviewComment>) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (templateId) socket.emit('updateComment', { templateId, commentId, updates });
  };
  const emitCommentDelete = (commentId: string | number) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (templateId) socket.emit('deleteComment', { templateId, commentId });
  };
  const emitSuggestionAdd = (suggestion: PreviewSuggestion) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (templateId) socket.emit('addSuggestion', { templateId, suggestion });
  };
  const emitSuggestionUpdate = (suggestionId: string | number, updates: Partial<PreviewSuggestion>) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (templateId) socket.emit('updateSuggestion', { templateId, suggestionId, updates });
  };
  const emitSuggestionDelete = (suggestionId: string | number) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    if (templateId) socket.emit('deleteSuggestion', { templateId, suggestionId });
  };

  const handleReferencesChange = useCallback(async (updatedReferences: any[]) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    const currentComments = commentsRef.current;
    const currentSuggestions = suggestionsRef.current;
    const currentManualReferences = manualReferencesRef.current;
    if (!templateId) return;
    
    setReferences(updatedReferences);
    
    // Read LIVE DOM content to capture any highlights
    const freshContent = readFreshDomContent();
    
    // Update content state so auto-save uses the fresh content
    if (freshContent !== contentHtmlRef.current) {
      setContentHtml(freshContent);
      setLastSavedContent(freshContent);
    }

    try {
      const currentPayload = {
        content: freshContent,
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
      
      await apiClient.put(`/api/update_template_content/${templateId}`,
        { content: freshContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );
      socket.emit('referencesUpdated', { templateId, references: updatedReferences });
    } catch (e) { console.error(e); }
  }, [parsedTemplate, currentUser, readFreshDomContent]);

  const handleManualReferencesChange = useCallback(async (updatedManualReferences: any[]) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    const currentComments = commentsRef.current;
    const currentSuggestions = suggestionsRef.current;
    const currentReferences = referencesRef.current;
    if (!templateId) return;
    
    setManualReferences(updatedManualReferences);
    
    // Read LIVE DOM content to capture any highlights
    const freshContent = readFreshDomContent();
    
    // Update content state so auto-save uses the fresh content
    if (freshContent !== contentHtmlRef.current) {
      setContentHtml(freshContent);
      setLastSavedContent(freshContent);
    }

    try {
      const currentPayload = {
        content: freshContent,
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
      
      await apiClient.put(`/api/update_template_content/${templateId}`,
        { content: freshContent, comments: JSON.stringify(commentsData), userId: currentUser?.id }
      );
      socket.emit('manualReferencesUpdated', { templateId, manualReferences: updatedManualReferences });
    } catch (e) { console.error(e); }
  }, [parsedTemplate, currentUser, readFreshDomContent]);


  return {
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
    lastTypingTimeRef,
    emitCommentAdd,
    emitCommentUpdate,
    emitCommentDelete,
    emitSuggestionAdd,
    emitSuggestionUpdate,
    emitSuggestionDelete
  };
};
