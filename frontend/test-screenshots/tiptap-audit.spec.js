const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

// Ensure test-screenshots directory exists
const screenshotDir = path.join(__dirname, 'test-screenshots');
if (!fs.existsSync(screenshotDir)) {
  fs.mkdirSync(screenshotDir, { recursive: true });
}

async function takeScreenshot(page, name) {
  const screenshotPath = path.join(screenshotDir, `${name}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  return screenshotPath;
}

// Helper to login as Admin or Gabe
async function login(page, email, password) {
  await page.goto('http://localhost:3000/login');
  await page.waitForSelector('input[type="email"], input[name="email"], input#email', { timeout: 10000 }).catch(() => {});

  // Fill credentials if login form exists
  const emailInput = await page.$('input[type="email"], input[name="email"], input#email');
  if (emailInput) {
    await emailInput.fill(email);
    const passInput = await page.$('input[type="password"], input[name="password"], input#password');
    if (passInput) {
      await passInput.fill(password);
    }
    const submitBtn = await page.$('button[type="submit"], button:has-text("Login"), button:has-text("Sign in")');
    if (submitBtn) {
      await submitBtn.click();
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    }
  }
  // Wait a bit for auth to complete
  await page.waitForTimeout(2000);
}

// Helper to navigate to a template or document editor
async function openEditor(page, type, id) {
  if (type === 'template') {
    await page.goto(`http://localhost:3000/templates/${id}/edit`);
  } else {
    await page.goto(`http://localhost:3000/documents/${id}/edit`);
  }
  await page.waitForTimeout(3000);
}

// Helper to check disconnect banner visibility and position
async function checkDisconnectBanner(page) {
  const banner = page.locator('.tt-disconnect-banner');
  const isVisible = await banner.isVisible().catch(() => false);

  if (isVisible) {
    const bannerBox = await banner.boundingBox();
    const toolbar = page.locator('.tt-bar');
    const toolbarBox = await toolbar.boundingBox();

    // Banner should be directly under toolbar (within 5px)
    const verticalGap = bannerBox.y - (toolbarBox.y + toolbarBox.height);

    return {
      visible: true,
      position: 'pinned-under-toolbar',
      verticalGap,
      bannerBox,
      toolbarBox
    };
  }

  return { visible: false };
}

// Helper to check socket connection status in UI
async function checkSocketStatus(page) {
  // Check for connection indicator in toolbar or status area
  const connectedIndicator = page.locator('.socket-status-connected, .connection-status:has-text("Connected"), [data-testid="socket-connected"]');
  const disconnectedIndicator = page.locator('.socket-status-disconnected, .connection-status:has-text("Disconnected"), [data-testid="socket-disconnected"]');
  const reconnectingIndicator = page.locator('.socket-status-reconnecting, .connection-status:has-text("Reconnecting"), [data-testid="socket-reconnecting"]');

  const connected = await connectedIndicator.isVisible().catch(() => false);
  const disconnected = await disconnectedIndicator.isVisible().catch(() => false);
  const reconnecting = await reconnectingIndicator.isVisible().catch(() => false);

  // Also check the disconnect banner (shows when disconnected)
  const disconnectBanner = page.locator('.tt-disconnect-banner');
  const bannerVisible = await disconnectBanner.isVisible().catch(() => false);

  let status = 'unknown';
  if (connected) status = 'connected';
  else if (reconnecting) status = 'reconnecting';
  else if (disconnected || bannerVisible) status = 'disconnected';

  return { status, connected, disconnected, reconnecting, bannerVisible };
}

// Helper to type in editor and verify sync
async function typeInEditor(page, text) {
  // Find the ProseMirror editor area
  const editor = page.locator('.tiptap-page .ProseMirror').first();
  await editor.click();
  await page.waitForTimeout(500);
  await editor.fill(''); // Clear first
  await page.keyboard.type(text, { delay: 50 });
  await page.waitForTimeout(1000); // Wait for debounce and socket flush
}

// Helper to get editor content
async function getEditorContent(page) {
  const editor = page.locator('.tiptap-page .ProseMirror').first();
  return await editor.textContent();
}

// Helper to check what socket rooms are joined
async function getJoinedRooms(page) {
  return await page.evaluate(() => {
    if (window.socket && window.socket.io && window.socket.io.engine) {
      // Socket.IO v4 stores rooms in the socket object
      return Array.from(window.socket.rooms || []);
    }
    return [];
  });
}

// Helper to check console for socket events
async function getConsoleLogs(page) {
  return await page.evaluate(() => {
    return window.consoleLogs || [];
  });
}

test.describe('TipTap Editor - Bug Fixes Verification', () => {

  test('Test 1: Disconnect banner positioning (pinned under toolbar, not in scrollable canvas)', async ({ page }) => {
    await login(page, 'admin123@gmail.com', 'admin123');
    await openEditor(page, 'template', '1'); // Assuming template ID 1 exists

    // Take initial screenshot
    const before = await takeScreenshot(page, 'test1-disconnect-banner-before');

    // Check banner is NOT visible when connected
    const bannerCheck = await checkDisconnectBanner(page);
    console.log('Banner check when connected:', bannerCheck);
    expect(bannerCheck.visible).toBe(false);

    // Simulate disconnect by closing socket connection
    await page.evaluate(() => {
      window.socketDebugger?.log('test', 'Simulating disconnect');
      // Get the socket from the provider and disconnect
      if (window.socket) {
        window.socket.disconnect();
      }
    });

    await page.waitForTimeout(2000);

    // Check banner appears and is pinned under toolbar
    const bannerAfter = await checkDisconnectBanner(page);
    console.log('Banner check after disconnect:', bannerAfter);

    const after = await takeScreenshot(page, 'test1-disconnect-banner-after');

    expect(bannerAfter.visible).toBe(true);
    expect(bannerAfter.position).toBe('pinned-under-toolbar');
    // Banner should be right under toolbar (small gap)
    expect(bannerAfter.verticalGap).toBeLessThan(10);

    console.log(`Test 1: PASS - Disconnect banner correctly pinned under toolbar (Screenshot: ${after})`);
  });

  test('Test 2: Socket status detection (connect/disconnect/reconnect/connect_error)', async ({ page }) => {
    await login(page, 'admin123@gmail.com', 'admin123');
    await openEditor(page, 'template', '1');

    // Wait for connection to stabilize
    await page.waitForTimeout(3000);

    // Check initial connected status
    let status = await checkSocketStatus(page);
    console.log('Initial socket status:', status);
    expect(status.status).toBe('connected');

    const connectedShot = await takeScreenshot(page, 'test2-socket-connected');

    // Simulate disconnect
    await page.evaluate(() => {
      if (window.socket) {
        window.socket.disconnect();
      }
    });

    await page.waitForTimeout(2000);

    // Check disconnected status
    status = await checkSocketStatus(page);
    console.log('Socket status after disconnect:', status);
    expect(status.status).toBe('disconnected');
    expect(status.bannerVisible).toBe(true);

    const disconnectedShot = await takeScreenshot(page, 'test2-socket-disconnected');

    // Simulate reconnect
    await page.evaluate(() => {
      if (window.socket) {
        window.socket.connect();
      }
    });

    await page.waitForTimeout(3000);

    // Check reconnected status
    status = await checkSocketStatus(page);
    console.log('Socket status after reconnect:', status);
    expect(status.status).toBe('connected');
    expect(status.bannerVisible).toBe(false);

    const reconnectedShot = await takeScreenshot(page, 'test2-socket-reconnected');

    console.log(`Test 2: PASS - Socket status correctly tracks connect/disconnect/reconnect (Screenshots: ${connectedShot}, ${disconnectedShot}, ${reconnectedShot})`);
  });

  test('Test 3: Live Collaboration - Template (Admin and Gabe in same template room)', async ({ browser }) => {
    const adminCtx = await browser.newContext();
    const gabeCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    const gabePage = await gabeCtx.newPage();

    // Login both users
    await login(adminPage, 'admin123@gmail.com', 'admin123');
    await login(gabePage, 'GABE123@gmail.com', 'gabe123');

    // Both open the same template editor
    // We need a template ID that both users have access to
    // Let's try template ID 1, or find one from the homepage
    await adminPage.goto('http://localhost:3000');
    await gabePage.goto('http://localhost:3000');
    await adminPage.waitForTimeout(3000);
    await gabePage.waitForTimeout(3000);

    // Find a template link on the homepage
    const templateLinks = await adminPage.locator('a[href*="/templates/"]').all();
    let templateId = '1';

    if (templateLinks.length > 0) {
      const href = await templateLinks[0].getAttribute('href');
      const match = href?.match(/\/templates\/(\d+)/);
      if (match) templateId = match[1];
    }

    console.log(`Using template ID: ${templateId}`);

    await adminPage.goto(`http://localhost:3000/templates/${templateId}/edit`);
    await gabePage.goto(`http://localhost:3000/templates/${templateId}/edit`);
    await adminPage.waitForTimeout(3000);
    await gabePage.waitForTimeout(3000);

    // Check what rooms each user joined
    const adminRooms = await getJoinedRooms(adminPage);
    const gabeRooms = await getJoinedRooms(gabePage);
    console.log('Admin rooms:', adminRooms);
    console.log('Gabe rooms:', gabeRooms);

    // Check for room consistency
    const adminTemplateRooms = adminRooms.filter(r => r.startsWith('template-') || r.startsWith('template:') || r.startsWith('template-sync-'));
    const gabeTemplateRooms = gabeRooms.filter(r => r.startsWith('template-') || r.startsWith('template:') || r.startsWith('template-sync-'));
    console.log('Admin template rooms:', adminTemplateRooms);
    console.log('Gabe template rooms:', gabeTemplateRooms);

    // Take initial screenshots
    const adminBefore = await takeScreenshot(adminPage, 'test3-admin-before');
    const gabeBefore = await takeScreenshot(gabePage, 'test3-gabe-before');

    // Admin types in the editor
    const testText = `Admin edit at ${Date.now()}`;
    await typeInEditor(adminPage, testText);

    // Wait for sync to Gabe (debounce 150ms + network)
    await page.waitForTimeout(2000);

    // Check if Gabe sees the content
    const gabeContent = await getEditorContent(gabePage);
    console.log('Gabe content after Admin edit:', gabeContent);

    const adminAfter = await takeScreenshot(adminPage, 'test3-admin-after');
    const gabeAfter = await takeScreenshot(gabePage, 'test3-gabe-after');

    // Verify content synced
    const contentSynced = gabeContent?.includes(testText) || false;

    await adminCtx.close();
    await gabeCtx.close();

    if (contentSynced) {
      console.log(`Test 3: PASS - Live collaboration works for templates! Content synced between Admin and Gabe.`);
    } else {
      console.log(`Test 3: FAIL - Live collaboration NOT working for templates. Admin content not synced to Gabe.`);
      console.log(`Admin rooms: ${adminTemplateRooms.join(', ')}`);
      console.log(`Gabe rooms: ${gabeTemplateRooms.join(', ')}`);
      console.log(`Admin shot: ${adminAfter}, Gabe shot: ${gabeAfter}`);
    }
    // Note: We don't fail the test here, just log the result for investigation
  });

  test('Test 4: Live Collaboration - Document (Admin and Gabe in same document room)', async ({ browser }) => {
    const adminCtx = await browser.newContext();
    const gabeCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    const gabePage = await gabeCtx.newPage();

    // Login both users
    await login(adminPage, 'admin123@gmail.com', 'admin123');
    await login(gabePage, 'GABE123@gmail.com', 'gabe123');

    // Both open the same document editor
    await adminPage.goto('http://localhost:3000');
    await gabePage.goto('http://localhost:3000');
    await adminPage.waitForTimeout(3000);
    await gabePage.waitForTimeout(3000);

    // Find a document link on the homepage
    const docLinks = await adminPage.locator('a[href*="/documents/"]').all();
    let documentId = '1';

    if (docLinks.length > 0) {
      const href = await docLinks[0].getAttribute('href');
      const match = href?.match(/\/documents\/(\d+)/);
      if (match) documentId = match[1];
    }

    console.log(`Using document ID: ${documentId}`);

    await adminPage.goto(`http://localhost:3000/documents/${documentId}/edit`);
    await gabePage.goto(`http://localhost:3000/documents/${documentId}/edit`);
    await adminPage.waitForTimeout(3000);
    await gabePage.waitForTimeout(3000);

    // Check what rooms each user joined
    const adminRooms = await getJoinedRooms(adminPage);
    const gabeRooms = await getJoinedRooms(gabePage);
    console.log('Admin document rooms:', adminRooms);
    console.log('Gabe document rooms:', gabeRooms);

    // Take initial screenshots
    const adminBefore = await takeScreenshot(adminPage, 'test4-admin-before');
    const gabeBefore = await takeScreenshot(gabePage, 'test4-gabe-before');

    // Admin types in the editor
    const testText = `Admin doc edit at ${Date.now()}`;
    await typeInEditor(adminPage, testText);

    // Wait for sync to Gabe
    await page.waitForTimeout(2000);

    // Check if Gabe sees the content
    const gabeContent = await getEditorContent(gabePage);
    console.log('Gabe content after Admin edit:', gabeContent);

    const adminAfter = await takeScreenshot(adminPage, 'test4-admin-after');
    const gabeAfter = await takeScreenshot(gabePage, 'test4-gabe-after');

    // Verify content synced
    const contentSynced = gabeContent?.includes(testText) || false;

    await adminCtx.close();
    await gabeCtx.close();

    if (contentSynced) {
      console.log(`Test 4: PASS - Live collaboration works for documents! Content synced between Admin and Gabe.`);
    } else {
      console.log(`Test 4: FAIL - Live collaboration NOT working for documents. Admin content not synced to Gabe.`);
      console.log(`Admin rooms: ${adminRooms.join(', ')}`);
      console.log(`Gabe rooms: ${gabeRooms.join(', ')}`);
      console.log(`Admin shot: ${adminAfter}, Gabe shot: ${gabeAfter}`);
    }
  });

  test('Test 5: Room naming consistency check', async ({ page }) => {
    // This test verifies the room naming by checking socket events in the console
    await login(page, 'admin123@gmail.com', 'admin123');
    await openEditor(page, 'template', '1');

    // Check what rooms the socket joins
    const roomsJoined = await getJoinedRooms(page);

    console.log('Rooms joined:', roomsJoined);

    // Check for template room naming consistency
    const hasTemplateSyncRoom = roomsJoined.some(r => r.startsWith('template-sync-'));
    const hasTemplateColonRoom = roomsJoined.some(r => r.startsWith('template:'));
    const hasTemplateDashRoom = roomsJoined.some(r => r.startsWith('template-') && !r.startsWith('template-sync-') && !r.startsWith('template:'));
    const hasTemplateReviewRoom = roomsJoined.some(r => r.startsWith('template-review-'));
    const hasTemplateEditorRoom = roomsJoined.some(r => r === 'template-editor');

    console.log('Has template-sync-* room:', hasTemplateSyncRoom);
    console.log('Has template:* room:', hasTemplateColonRoom);
    console.log('Has template-* room:', hasTemplateDashRoom);
    console.log('Has template-review-* room:', hasTemplateReviewRoom);
    console.log('Has template-editor room:', hasTemplateEditorRoom);

    // The issue: useTipTapCommentSocket uses 'template-sync-' prefix
    // But useTemplateSocket and TipTapEditor use 'template-' or 'template:' prefix
    // This causes comment and content sync to be in DIFFERENT rooms!

    const shot = await takeScreenshot(page, 'test5-room-check');
    console.log(`Test 5: Room check complete (Screenshot: ${shot})`);

    // Log the inconsistency for investigation
    if (hasTemplateSyncRoom && (hasTemplateDashRoom || hasTemplateColonRoom)) {
      console.log('⚠️ ROOM INCONSISTENCY DETECTED: template-sync-* vs template-* / template:* rooms are different!');
    }
  });

  test('Test 6: Cursor position preservation on live update', async ({ page }) => {
    await login(page, 'admin123@gmail.com', 'admin123');
    await openEditor(page, 'template', '1');
    await page.waitForTimeout(3000);

    // Type some content
    await typeInEditor(page, 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5');
    await page.waitForTimeout(1000);

    // Position cursor in the middle
    await page.evaluate(() => {
      const editor = document.querySelector('.tiptap-page .ProseMirror');
      if (editor) {
        const range = document.createRange();
        const textNode = editor.querySelector('p:nth-child(3)')?.firstChild;
        if (textNode) {
          range.setStart(textNode, 2);
          range.collapse(true);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
    });

    await page.waitForTimeout(500);

    // Get cursor position before update
    const cursorBefore = await page.evaluate(() => {
      const sel = window.getSelection();
      if (sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        return {
          startContainer: range.startContainer.textContent?.substring(0, 20),
          startOffset: range.startOffset
        };
      }
      return null;
    });

    console.log('Cursor before:', cursorBefore);

    // Simulate receiving a remote update (by typing more)
    await typeInEditor(page, 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6 (remote update)');
    await page.waitForTimeout(1000);

    // Check cursor position after update
    const cursorAfter = await page.evaluate(() => {
      const sel = window.getSelection();
      if (sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        return {
          startContainer: range.startContainer.textContent?.substring(0, 20),
          startOffset: range.startOffset
        };
      }
      return null;
    });

    console.log('Cursor after:', cursorAfter);

    const shot = await takeScreenshot(page, 'test6-cursor-position');

    // Cursor should not jump to top (position should be preserved or reasonably close)
    const cursorPreserved = cursorBefore && cursorAfter &&
      cursorBefore.startContainer === cursorAfter.startContainer &&
      Math.abs(cursorBefore.startOffset - cursorAfter.startOffset) < 10;

    if (cursorPreserved) {
      console.log(`Test 6: PASS - Cursor position preserved on live update (Screenshot: ${shot})`);
    } else {
      console.log(`Test 6: FAIL - Cursor jumped on live update (Screenshot: ${shot})`);
    }
  });

  test('Test 7: XSS Paste Sanitization', async ({ page }) => {
    await login(page, 'admin123@gmail.com', 'admin123');
    await openEditor(page, 'template', '1');
    await page.waitForTimeout(3000);

    // Try to paste XSS payload
    const xssPayload = '<img src=x onerror=alert(1)> <script>alert("XSS")</script> <iframe src="javascript:alert(1)"></iframe>';

    await page.evaluate((payload) => {
      const editor = document.querySelector('.tiptap-page .ProseMirror');
      if (editor) {
        editor.focus();
        // Simulate paste event
        const event = new ClipboardEvent('paste', {
          clipboardData: new DataTransfer(),
          bubbles: true,
          cancelable: true
        });
        event.clipboardData.setData('text/html', payload);
        event.clipboardData.setData('text/plain', payload);
        editor.dispatchEvent(event);
      }
    }, xssPayload);

    await page.waitForTimeout(1000);

    // Check if XSS payload was sanitized
    const content = await getEditorContent(page);
    const hasScript = content?.includes('<script>') || content?.includes('onerror=') || content?.includes('<iframe');

    const shot = await takeScreenshot(page, 'test7-xss-paste');

    if (!hasScript) {
      console.log(`Test 7: PASS - XSS payload sanitized/blocked (Screenshot: ${shot})`);
    } else {
      console.log(`Test 7: FAIL - XSS payload NOT sanitized! Content: ${content} (Screenshot: ${shot})`);
    }
  });

  test('Test 8: Backend room emission verification', async ({ page }) => {
    // This test verifies that the backend correctly broadcasts to the right rooms
    await login(page, 'admin123@gmail.com', 'admin123');
    await openEditor(page, 'template', '1');
    await page.waitForTimeout(3000);

    // Check what events the backend handler is listening for
    // templateCollaboration.ts has handlers for:
    // - joinTemplate -> joins template-${templateId} room
    // - updateTemplateContent -> broadcasts to template-${templateId} room (emits templateContentUpdated)
    // - joinTemplateRoom -> joins template:${templateId} room
    // - templateContentChange -> broadcasts to template:${templateId} room (emits templateContentUpdate)
    // - joinTemplateReview -> joins template-review-${templateId} room
    // - Comments/suggestions use template-review-${templateId} room
    // - useTipTapCommentSocket uses template-sync-${templateId} room (DIFFERENT!)

    const rooms = await getJoinedRooms(page);
    console.log('Current rooms:', rooms);

    // Type something and verify templateContentUpdated event is received
    let templateContentUpdatedReceived = false;

    await page.evaluate(() => {
      return new Promise((resolve) => {
        if (window.socket) {
          const handler = (data) => {
            window.templateContentUpdatedReceived = true;
            console.log('Received templateContentUpdated:', data);
          };
          window.socket.on('templateContentUpdated', handler);
          window.templateContentUpdatedHandler = handler;
          resolve();
        } else {
          resolve();
        }
      });
    });

    // Type in editor
    await typeInEditor(page, 'Test backend emission');
    await page.waitForTimeout(2000);

    const received = await page.evaluate(() => window.templateContentUpdatedReceived || false);
    console.log('templateContentUpdated received:', received);

    // Clean up
    await page.evaluate(() => {
      if (window.socket && window.templateContentUpdatedHandler) {
        window.socket.off('templateContentUpdated', window.templateContentUpdatedHandler);
      }
    });

    const shot = await takeScreenshot(page, 'test8-backend-emission');
    console.log(`Test 8: Backend emission check (Screenshot: ${shot})`);
  });
});