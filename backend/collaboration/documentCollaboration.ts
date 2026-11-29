// Real-time editing of documents over Socket.IO.
// A document is a room named after its document id. Before a socket may join or change anything,
// assertUserDocumentAccess must pass. Handled events:
//   joinDocument, textChange, cursorMove, addDocElements, batchDeleteElements,
//   removeComment, updateCommentStatus, updateCommentReplies,
//   removeSuggestedEdit, updateSuggestedEditStatus, updateSuggestedEditReplies.
// The special room "template-editor" is used while a template is being drafted: it only relays, nothing is stored.
import { assertUserDocumentAccess } from "../documents/resourceAccessChecks";
import { isContentLocked, lockedMessage } from "../documents/contentLock";
import type {
  AddDocElementsPayload, AuthenticatedSocket, BatchDeleteElementsPayload, CollaborationDependencies, CursorMovePayload,
  JoinDocumentPayload, RemoveCommentPayload, RemoveSuggestedEditPayload, TextChangePayload, UpdateCommentRepliesPayload,
  UpdateCommentStatusPayload, UpdateSuggestedEditRepliesPayload, UpdateSuggestedEditStatusPayload,
} from "../types/socketEvents";

export function registerDocumentCollaboration(socket: AuthenticatedSocket, { io, pool }: CollaborationDependencies): void {
  // Every event that stores something goes through here: published / archived documents are locked for live editing,
  // comments and suggestions too, exactly like the HTTP API.
  const onWrite = <T extends { docId?: unknown }>(event: string, handler: (payload: T) => unknown) => {
    socket.on(event, async (payload: T) => {
      const docId = payload?.docId;
      try {
        if (docId && docId !== "template-editor") {
          const [rows] = await pool.execute<{ status: string }[]>("SELECT status FROM documents WHERE document_id = ?", [String(docId)]);
          if (isContentLocked(rows?.[0]?.status)) {
            socket.emit("documentAccessDenied", { docId, error: lockedMessage(rows[0].status) });
            return;
          }
        }
      } catch (error) {
        console.error(`Could not check the document lock for ${event}:`, error);
        return;
      }
      await handler(payload);
    });
  };

  socket.on("joinDocument", async ({ docId }: JoinDocumentPayload) => {
    try {
      const userId = socket.user?.userId;
      if (!userId || !docId) {
        socket.emit("documentAccessDenied", { docId, error: "Authentication or document ID missing" });
        return;
      }

      // Authorize document access BEFORE joining room or retrieving data
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool);
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted to access unauthorized document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Access denied to document" });
        return;
      }

      // ONLY AFTER authorization: Join room
      socket.join(docId);

      // Fetch document content from database
      const [documents] = await pool.execute(
        'SELECT content, elements, structured_data FROM documents WHERE document_id = ?',
        [docId]
      );

      if (documents.length > 0) {
        const documentData = documents[0];
        const content = JSON.parse(documentData.content || '{}');
        const elements = JSON.parse(documentData.elements || '{}');
        const structuredData = JSON.parse(documentData.structured_data || '{"pages": [{"id": "page1", "blocks": []}]}');

        // Send both legacy content and structured data
        socket.emit("loadDocument", {
          content,
          blocks: structuredData.pages[0]?.blocks || [],
          document: structuredData
        });

        socket.emit("loadDocElements", {
          comments: elements.comments || [],
          suggestedEdits: elements.suggestedEdits || [],
          headerHTML: elements.headerHTML || '',
          footerHTML: elements.footerHTML || '',
          logo: elements.logo || null,
          logoText: elements.logoText || '',
          logoTextRight: elements.logoTextRight || ''
        });
      }
    } catch (error) {
      console.error('Error fetching document:', error);
      socket.emit("documentError", { docId, error: "Failed to load document" });
    }
  });


  onWrite("textChange", async ({ docId, content, blocks, document, headerHTML, footerHTML, logo, logoText, logoTextRight, userId: senderUserId }: TextChangePayload) => {
    try {
      if (!docId) return;

      const userId = socket.user?.userId;
      if (!userId) {
        socket.emit("documentAccessDenied", { docId, error: "Unauthenticated" });
        return;
      }

      // Template editor special case
      if (docId !== "template-editor") {
        const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'edit');
        if (!isAuthorized) {
          console.warn(`🔒 Access denied: User ${userId} attempted unauthorized textChange on document ${docId}`);
          socket.emit("documentAccessDenied", { docId, error: "Unauthorized document edit" });
          return;
        }
      }

      const pages = document?.pages || [{ id: 'page1', blocks: blocks || [] }];

      const structuredData = {
        pages,
        updatedAt: new Date().toISOString()
      };

      // Fetch existing elements to preserve comments/suggestions
      const [existingDocs] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let elements: Record<string, any> = {};
      if (existingDocs.length > 0 && existingDocs[0].elements) {
        try {
          elements = typeof existingDocs[0].elements === 'string' ? JSON.parse(existingDocs[0].elements) : existingDocs[0].elements;
        } catch (e) {
          console.error('Error parsing existing elements:', e);
        }
      }

      // Merge header/footer/logo if provided
      if (headerHTML !== undefined) elements.headerHTML = headerHTML;
      if (footerHTML !== undefined) elements.footerHTML = footerHTML;
      if (logo !== undefined) elements.logo = logo;
      if (logoText !== undefined) elements.logoText = logoText;
      if (logoTextRight !== undefined) elements.logoTextRight = logoTextRight;

      // Update content, structured_data, and elements
      await pool.execute(
        'UPDATE documents SET content = ?, structured_data = ?, elements = ? WHERE document_id = ?',
        [JSON.stringify(content), JSON.stringify(structuredData), JSON.stringify(elements), docId]
      );

      // Relay to everyone else in the document room, never back to the sender (no echo).
      socket.to(docId).emit("updateDocument", {
        docId,
        content,
        userId: senderUserId ?? userId,
        blocks: blocks || [],
        document: structuredData,
        headerHTML,
        footerHTML,
        logo: elements.logo,
        logoText: elements.logoText,
        logoTextRight: elements.logoTextRight
      });

      console.log(`Document content changed:
      - Document ID: ${docId}
      - Content Length: ${JSON.stringify(content).length} characters
      - Blocks Count: ${blocks ? blocks.length : 0}
      - Pages Count: ${pages.length}
      - Timestamp: ${new Date().toISOString()}`);
    } catch (error) {
      console.error('Error updating document content:', error);
    }
  });

  onWrite("addDocElements", async (data: AddDocElementsPayload) => {
    try {
      const { docId, comment, suggestededit } = data;
      if (!docId) return;

      const userId = socket.user?.userId;
      if (!userId) {
        socket.emit("documentAccessDenied", { docId, error: "Unauthenticated" });
        return;
      }

      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        if (comment) {
          io.to(docId).emit("receiveDocElements", { comment });
          console.log(`New template comment added: 
            - Comment ID: ${comment.id}
            - Author: ${comment.author || comment.user}
            - Timestamp: ${new Date().toISOString()}`);
        }

        if (suggestededit) {
          io.to(docId).emit("receiveDocElements", { suggestededit });
          console.log(`New template suggested edit added: 
            - Suggested Edit ID: ${suggestededit.id}
            - Author: ${suggestededit.author || suggestededit.user}
            - Timestamp: ${new Date().toISOString()}`);
        }
        return;
      }

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized addDocElements on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized document edit" });
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements
        ? JSON.parse(documents[0].elements)
        : { comments: [], suggestedEdits: [] };

      // Add new element
      if (comment) {
        currentElements.comments = currentElements.comments || [];
        currentElements.comments.push(comment);
      }

      if (suggestededit) {
        currentElements.suggestedEdits = currentElements.suggestedEdits || [];
        currentElements.suggestedEdits.push(suggestededit);
      }

      // Update elements in database
      await pool.execute(
        'UPDATE documents SET elements = ? WHERE document_id = ?',
        [JSON.stringify(currentElements), docId]
      );

      // Emit to all clients in the document
      if (comment) {
        io.to(docId).emit("receiveDocElements", { comment });
        console.log(`New comment added: 
          - Document ID: ${docId}
          - Comment ID: ${comment.id}
          - Author: ${comment.author || comment.user}
          - Timestamp: ${new Date().toISOString()}`);
      }

      if (suggestededit) {
        io.to(docId).emit("receiveDocElements", { suggestededit });
        console.log(`New suggested edit added: 
          - Document ID: ${docId}
          - Suggested Edit ID: ${suggestededit.id}
          - Author: ${suggestededit.author || suggestededit.user}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error adding document elements:', error);
    }
  });

  onWrite("removeComment", async ({ docId, commentId }: RemoveCommentPayload) => {
    try {
      if (!docId || !commentId) return;

      const userId = socket.user?.userId;
      if (!userId) return;

      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("commentRemoved", { commentId });
        console.log(`Template comment removed: 
          - Comment ID: ${commentId}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized removeComment on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized" });
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements
        ? JSON.parse(documents[0].elements)
        : { comments: [], suggestedEdits: [] };

      // Remove comment
      const removedComments = currentElements.comments.filter(
        (comment: any) => comment.id === commentId
      );

      currentElements.comments = currentElements.comments.filter(
        (comment: any) => comment.id !== commentId
      );

      // Update elements in database
      await pool.execute(
        'UPDATE documents SET elements = ? WHERE document_id = ?',
        [JSON.stringify(currentElements), docId]
      );

      io.to(docId).emit("commentRemoved", { commentId });

      console.log(`Comment removed: 
        - Document ID: ${docId}
        - Comment ID: ${commentId}
        - Removed Comment Details: ${JSON.stringify(removedComments[0])}
        - Timestamp: ${new Date().toISOString()}`);
    } catch (error) {
      console.error('Error removing comment:', error);
    }
  });

  onWrite("removeSuggestedEdit", async ({ docId, suggestededitId }: RemoveSuggestedEditPayload) => {
    try {
      if (!docId || !suggestededitId) return;

      const userId = socket.user?.userId;
      if (!userId) return;

      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("suggestedEditRemoved", { suggestededitId });
        console.log(`Template suggested edit removed: 
          - Suggested Edit ID: ${suggestededitId}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized removeSuggestedEdit on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized" });
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements
        ? JSON.parse(documents[0].elements)
        : { comments: [], suggestedEdits: [] };

      const removedEdits = currentElements.suggestedEdits.filter(
        (edit: any) => edit.id === suggestededitId
      );

      currentElements.suggestedEdits = currentElements.suggestedEdits.filter(
        (edit: any) => edit.id !== suggestededitId
      );

      // Update elements in database
      await pool.execute(
        'UPDATE documents SET elements = ? WHERE document_id = ?',
        [JSON.stringify(currentElements), docId]
      );

      io.to(docId).emit("suggestedEditRemoved", { suggestededitId });

      console.log(`Suggested edit removed: 
        - Document ID: ${docId}
        - Suggested Edit ID: ${suggestededitId}
        - Removed Edit Details: ${JSON.stringify(removedEdits[0])}
        - Timestamp: ${new Date().toISOString()}`);
    } catch (error) {
      console.error('Error removing Suggested edit:', error);
    }
  });

  onWrite("batchDeleteElements", async ({ docId, deletions }: BatchDeleteElementsPayload) => {
    try {
      if (!docId || !Array.isArray(deletions)) return;

      const userId = socket.user?.userId;
      if (!userId) return;

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized batchDeleteElements on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized" });
        return;
      }

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();

        // 1. Fetch current document state
        const [documents] = await connection.execute(
          'SELECT elements FROM documents WHERE document_id = ?',
          [docId]
        );

        let currentElements = documents[0]?.elements
          ? JSON.parse(documents[0].elements)
          : { comments: [], suggestedEdits: [] };

        // 2. Process deletions
        const removalReport = {
          timestamp: new Date().toISOString(),
          docId,
          removedComments: [] as any[],
          removedEdits: [] as any[]
        };

        deletions.forEach(({ type, id }) => {
          if (type === 'comment') {
            const comment = currentElements.comments.find((c: any) => c.id === id);
            if (comment) {
              removalReport.removedComments.push({
                id,
                user: comment.user,
                text: comment.text,
                timestamp: comment.timestamp
              });
              currentElements.comments = currentElements.comments.filter((c: any) => c.id !== id);
            }
          } else if (type === 'suggestededit') {
            const edit = currentElements.suggestedEdits.find((e: any) => e.id === id);
            if (edit) {
              removalReport.removedEdits.push({
                id,
                user: edit.user,
                originalText: edit.selectedText,
                suggestedText: edit.text,
                timestamp: edit.timestamp
              });
              currentElements.suggestedEdits = currentElements.suggestedEdits.filter((e: any) => e.id !== id);
            }
          }
        });

        // 3. Update database
        await connection.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?',
          [JSON.stringify(currentElements), docId]
        );

        await connection.commit();

        // 4. Notify clients and log
        removalReport.removedComments.forEach(({ id }) => {
          io.to(docId).emit("commentRemoved", { commentId: id });
        });

        removalReport.removedEdits.forEach(({ id }) => {
          io.to(docId).emit("suggestedEditRemoved", { suggestededitId: id });
        });

        console.log(`Batch deletion processed:
        - Document: ${docId}
        - Total Removals: ${deletions.length}
        - Comments Removed: ${removalReport.removedComments.length}
        - Edits Removed: ${removalReport.removedEdits.length}
        - Details: ${JSON.stringify(removalReport, null, 2)}`);

      } catch (error) {
        await connection.rollback();
        console.error('Batch deletion failed:', {
          docId,
          error: (error as Error).message,
          stack: (error as Error).stack,
          timestamp: new Date().toISOString()
        });
      } finally {
        connection.release();
      }
    } catch (outerErr) {
      console.error('Error in batchDeleteElements:', outerErr);
    }
  });

  onWrite("updateCommentStatus", async ({ docId, commentId, status }: UpdateCommentStatusPayload) => {
    try {
      if (!docId || !commentId) return;

      const userId = socket.user?.userId;
      if (!userId) return;

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized updateCommentStatus on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized" });
        return;
      }

      // Fetch current elements
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements
        ? JSON.parse(documents[0].elements)
        : { comments: [], suggestedEdits: [] };

      const commentIndex = currentElements.comments.findIndex(
        (comment: any) => comment.id === commentId
      );

      if (commentIndex !== -1) {
        const oldStatus = currentElements.comments[commentIndex].status;
        currentElements.comments[commentIndex].status = status;

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?',
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateCommentStatus", { commentId, status });

        console.log(`Comment status updated: 
          - Document ID: ${docId}
          - Comment ID: ${commentId}
          - Old Status: ${oldStatus}
          - New Status: ${status}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating comment status:', error);
    }
  });

  onWrite("updateCommentReplies", async ({ docId, commentId, reply }: UpdateCommentRepliesPayload) => {
    try {
      if (!docId || !commentId) return;

      const userId = socket.user?.userId;
      if (!userId) return;

      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("updateCommentReplies", { commentId, reply });
        console.log(`Template comment reply added: 
          - Comment ID: ${commentId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized updateCommentReplies on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized" });
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements
        ? JSON.parse(documents[0].elements)
        : { comments: [], suggestedEdits: [] };

      const commentIndex = currentElements.comments.findIndex(
        (comment: any) => comment.id === commentId
      );

      if (commentIndex !== -1) {
        if (!currentElements.comments[commentIndex].replies) {
          currentElements.comments[commentIndex].replies = [];
        }
        currentElements.comments[commentIndex].replies.push(reply);

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?',
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateCommentReplies", { commentId, reply });

        console.log(`Comment reply added: 
          - Document ID: ${docId}
          - Comment ID: ${commentId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating comment replies:', error);
    }
  });

  onWrite("updateSuggestedEditStatus", async ({ docId, suggestededitId, status }: UpdateSuggestedEditStatusPayload) => {
    try {
      if (!docId || !suggestededitId) return;

      const userId = socket.user?.userId;
      if (!userId) return;

      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("updateSuggestedEditStatus", { suggestededitId, status });
        console.log(`Template suggested edit status updated: 
          - Suggested Edit ID: ${suggestededitId}
          - New Status: ${status}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized updateSuggestedEditStatus on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized" });
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements
        ? JSON.parse(documents[0].elements)
        : { comments: [], suggestedEdits: [] };

      const editIndex = currentElements.suggestedEdits.findIndex(
        (edit: any) => edit.id === suggestededitId
      );

      if (editIndex !== -1) {
        const oldStatus = currentElements.suggestedEdits[editIndex].status;
        currentElements.suggestedEdits[editIndex].status = status;

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?',
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateSuggestedEditStatus", { suggestededitId, status });

        console.log(`Suggested edit status updated: 
          - Document ID: ${docId}
          - Suggested Edit ID: ${suggestededitId}
          - Old Status: ${oldStatus}
          - New Status: ${status}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating suggested edit status:', error);
    }
  });

  onWrite("updateSuggestedEditReplies", async ({ docId, suggestededitId, reply }: UpdateSuggestedEditRepliesPayload) => {
    try {
      if (!docId || !suggestededitId) return;

      const userId = socket.user?.userId;
      if (!userId) return;

      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("updateSuggestedEditReplies", { suggestededitId, reply });
        console.log(`Template suggested edit reply added: 
          - Suggested Edit ID: ${suggestededitId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Verify document authorization
      const isAuthorized = await assertUserDocumentAccess(docId, userId, pool, 'comment');
      if (!isAuthorized) {
        console.warn(`🔒 Access denied: User ${userId} attempted unauthorized updateSuggestedEditReplies on document ${docId}`);
        socket.emit("documentAccessDenied", { docId, error: "Unauthorized" });
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?',
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements
        ? JSON.parse(documents[0].elements)
        : { comments: [], suggestedEdits: [] };

      const suggestededitIndex = currentElements.suggestedEdits.findIndex(
        (suggestededit: any) => suggestededit.id === suggestededitId
      );

      if (suggestededitIndex !== -1) {
        if (!currentElements.suggestedEdits[suggestededitIndex].replies) {
          currentElements.suggestedEdits[suggestededitIndex].replies = [];
        }
        currentElements.suggestedEdits[suggestededitIndex].replies.push(reply);

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?',
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateSuggestedEditReplies", { suggestededitId, reply });

        console.log(`Suggested edit reply added: 
          - Document ID: ${docId}
          - Suggested Edit ID: ${suggestededitId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating suggested edit replies:', error);
    }
  });

  socket.on("cursorMove", ({ docId, cursorPosition }: CursorMovePayload) => {
    if (!docId) return;
    const authUserId = socket.user?.userId;
    const authUserName = socket.user?.email || `User-${authUserId}`;
    socket.to(docId).emit("cursorUpdate", { userId: authUserId, cursorPosition, userName: authUserName });
  });

  socket.on("disconnect", () => {
  });
}
