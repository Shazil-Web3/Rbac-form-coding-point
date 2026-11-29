// Adds the editor's own commands to TipTap's command types, so `editor.commands.insertPageBreak()` and
// `chain().setVideo(...)` are known to TypeScript. Each command is defined in the extension named in its comment.
import '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    // PageBreak.ts
    pageBreak: {
      insertPageBreak: () => ReturnType;
    };
    // OutlineKeys.ts
    outlineKeys: {
      setOutlineHeading: (level: number) => ReturnType;
    };
    // ReferenceAnchor.ts
    referenceAnchor: {
      toggleReferenceAnchor: () => ReturnType;
    };
    // VideoBlock.ts
    videoBlock: {
      setVideo: (attrs: Record<string, unknown>) => ReturnType;
    };
    // LockedHeading.ts
    headingLock: {
      /** `force` makes it follow the toolbar's decision ('lock' | 'unlock'). */
      toggleHeadingLock: (force?: 'lock' | 'unlock') => ReturnType;
    };
    // LockedText.ts
    textLock: {
      toggleTextLock: (force?: 'lock' | 'unlock') => ReturnType;
    };
    // SuggestedEdit.ts
    suggestedEdit: {
      addSuggestedEdit: (suggestion: { id: string; from: number; to: number; text: string }) => ReturnType;
      acceptSuggestedEdit: (id: string) => ReturnType;
      declineSuggestedEdit: (id: string) => ReturnType;
      hoverSuggestedEdit: (id: string | null) => ReturnType;
    };
    // flow/PageNodes.js (not converted yet)
    pageHeaderFooter: {
      /** The second argument some callers pass is ignored. */
      updateHeaderContent: (left?: string, ignored?: string) => ReturnType;
      updateFooterContent: (left?: string, right?: string) => ReturnType;
    };
    // flow/PageNodes.ts
    pageLayout: {
      updatePageWidth: (width: number) => ReturnType;
      updatePageHeight: (height: number) => ReturnType;
      updateMargins: (margins: Partial<{ top: number; bottom: number; left: number; right: number }>) => ReturnType;
      /** pageIndex is 0-based; orientation null = follow the whole document. */
      setPageOrientation: (pageIndex: number, orientation: 'portrait' | 'landscape' | null) => ReturnType;
      clearPageOrientations: () => ReturnType;
    };
    // CommentThread.ts
    commentThread: {
      addCommentThread: (comment: { id: string; from: number; to: number }) => ReturnType;
      removeCommentThread: (id: string) => ReturnType;
      setCommentThreadStatus: (args: { id: string; status: string }) => ReturnType;
      hoverCommentThread: (id: string | null) => ReturnType;
    };
    // TableCells.ts
    tableCellsPlus: {
      mergeCellsLikeOld: () => ReturnType;
      deleteWholeTable: () => ReturnType;
      splitCellInto: (parts: { rows?: number; cols?: number }) => ReturnType;
      /** options null removes the dropdown; applyBelow does the same for the cells beneath. */
      setCellDropdown: (args: { options: string[] | null; applyBelow?: boolean }) => ReturnType;
    };
  }

  // The heading extension's storage (LockedHeading.ts); it also carries the lock state for LockedText.ts.
  interface Storage {
    // DocMention.ts
    docMention: { obsoleteIds: Array<string | number> };
    // TrackedChanges.ts
    trackedChanges: { enabled: boolean; user: Record<string, any> | null; role: string; onTyping: (() => void) | null };
    heading: {
      user: { id?: string | number; userId?: string | number; _id?: string | number; role?: string | null; email?: string | null } | null;
      lastResult: { lock: boolean; denied: boolean; partial: boolean; none?: boolean } | null;
      textResult: { lock: boolean; denied: boolean; partial: boolean; none?: boolean } | null;
    };
  }
}

export {};
