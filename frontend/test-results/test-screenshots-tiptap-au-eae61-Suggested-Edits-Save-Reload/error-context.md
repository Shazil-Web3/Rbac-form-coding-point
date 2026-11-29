# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: test-screenshots\tiptap-audit.spec.js >> Test 1: Suggested Edits Save/Reload
- Location: test-screenshots\tiptap-audit.spec.js:18:1

# Error details

```
Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/
Call log:
  - navigating to "http://localhost:3000/", waiting until "load"

```

# Page snapshot

```yaml
- generic [ref=e3]:
  - generic [ref=e6]:
    - heading "This site can’t be reached" [level=1] [ref=e7]
    - paragraph [ref=e8]:
      - strong [ref=e9]: localhost
      - text: refused to connect.
    - generic [ref=e10]:
      - paragraph [ref=e11]: "Try:"
      - list [ref=e12]:
        - listitem [ref=e13]: Checking the connection
        - listitem [ref=e14]:
          - link "Checking the proxy and the firewall" [ref=e15] [cursor=pointer]:
            - /url: "#buttons"
    - generic [ref=e16]: ERR_CONNECTION_REFUSED
  - generic [ref=e17]:
    - button "Reload" [ref=e19] [cursor=pointer]
    - button "Details" [ref=e20] [cursor=pointer]
```

# Test source

```ts
  1   | const { test, expect } = require('@playwright/test');
  2   | const path = require('path');
  3   | const fs = require('fs');
  4   | 
  5   | // Ensure test-screenshots directory exists
  6   | const screenshotDir = path.join(__dirname, 'test-screenshots');
  7   | if (!fs.existsSync(screenshotDir)) {
  8   |   fs.mkdirSync(screenshotDir, { recursive: true });
  9   | }
  10  | 
  11  | async function takeScreenshot(page, name) {
  12  |   const screenshotPath = path.join(screenshotDir, `${name}.png`);
  13  |   await page.screenshot({ path: screenshotPath, fullPage: true });
  14  |   return screenshotPath;
  15  | }
  16  | 
  17  | // Helper to login as Admin or Gabe
  18  | async function login(page, email, password) {
  19  |   await page.goto('http://localhost:3000/login');
> 20  |   await page.waitForSelector('input[type="email"], input[name="email"], input#email', { timeout: 10000 }).catch(() => {});
      |              ^ Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/
  21  | 
  22  |   // Fill credentials if login form exists
  23  |   const emailInput = await page.$('input[type="email"], input[name="email"], input#email');
  24  |   if (emailInput) {
  25  |     await emailInput.fill(email);
  26  |     const passInput = await page.$('input[type="password"], input[name="password"], input#password');
  27  |     if (passInput) {
  28  |       await passInput.fill(password);
  29  |     }
  30  |     const submitBtn = await page.$('button[type="submit"], button:has-text("Login"), button:has-text("Sign in")');
  31  |     if (submitBtn) {
  32  |       await submitBtn.click();
  33  |       await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  34  |     }
  35  |   }
  36  |   // Wait a bit for auth to complete
  37  |   await page.waitForTimeout(2000);
  38  | }
  39  | 
  40  | // Helper to navigate to a template or document editor
  41  | async function openEditor(page, type, id) {
  42  |   if (type === 'template') {
  43  |     await page.goto(`http://localhost:3000/templates/${id}/edit`);
  44  |   } else {
  45  |     await page.goto(`http://localhost:3000/documents/${id}/edit`);
  46  |   }
  47  |   await page.waitForTimeout(3000);
  48  | }
  49  | 
  50  | // Helper to check disconnect banner visibility and position
  51  | async function checkDisconnectBanner(page) {
  52  |   const banner = page.locator('.tt-disconnect-banner');
  53  |   const isVisible = await banner.isVisible().catch(() => false);
  54  | 
  55  |   if (isVisible) {
  56  |     const bannerBox = await banner.boundingBox();
  57  |     const toolbar = page.locator('.tt-bar');
  58  |     const toolbarBox = await toolbar.boundingBox();
  59  | 
  60  |     // Banner should be directly under toolbar (within 5px)
  61  |     const verticalGap = bannerBox.y - (toolbarBox.y + toolbarBox.height);
  62  | 
  63  |     return {
  64  |       visible: true,
  65  |       position: 'pinned-under-toolbar',
  66  |       verticalGap,
  67  |       bannerBox,
  68  |       toolbarBox
  69  |     };
  70  |   }
  71  | 
  72  |   return { visible: false };
  73  | }
  74  | 
  75  | // Helper to check socket connection status in UI
  76  | async function checkSocketStatus(page) {
  77  |   // Check for connection indicator in toolbar or status area
  78  |   const connectedIndicator = page.locator('.socket-status-connected, .connection-status:has-text("Connected"), [data-testid="socket-connected"]');
  79  |   const disconnectedIndicator = page.locator('.socket-status-disconnected, .connection-status:has-text("Disconnected"), [data-testid="socket-disconnected"]');
  80  |   const reconnectingIndicator = page.locator('.socket-status-reconnecting, .connection-status:has-text("Reconnecting"), [data-testid="socket-reconnecting"]');
  81  | 
  82  |   const connected = await connectedIndicator.isVisible().catch(() => false);
  83  |   const disconnected = await disconnectedIndicator.isVisible().catch(() => false);
  84  |   const reconnecting = await reconnectingIndicator.isVisible().catch(() => false);
  85  | 
  86  |   // Also check the disconnect banner (shows when disconnected)
  87  |   const disconnectBanner = page.locator('.tt-disconnect-banner');
  88  |   const bannerVisible = await disconnectBanner.isVisible().catch(() => false);
  89  | 
  90  |   let status = 'unknown';
  91  |   if (connected) status = 'connected';
  92  |   else if (reconnecting) status = 'reconnecting';
  93  |   else if (disconnected || bannerVisible) status = 'disconnected';
  94  | 
  95  |   return { status, connected, disconnected, reconnecting, bannerVisible };
  96  | }
  97  | 
  98  | // Helper to type in editor and verify sync
  99  | async function typeInEditor(page, text) {
  100 |   // Find the ProseMirror editor area
  101 |   const editor = page.locator('.tiptap-page .ProseMirror').first();
  102 |   await editor.click();
  103 |   await page.waitForTimeout(500);
  104 |   await editor.fill(''); // Clear first
  105 |   await page.keyboard.type(text, { delay: 50 });
  106 |   await page.waitForTimeout(1000); // Wait for debounce and socket flush
  107 | }
  108 | 
  109 | // Helper to get editor content
  110 | async function getEditorContent(page) {
  111 |   const editor = page.locator('.tiptap-page .ProseMirror').first();
  112 |   return await editor.textContent();
  113 | }
  114 | 
  115 | // Helper to check what socket rooms are joined
  116 | async function getJoinedRooms(page) {
  117 |   return await page.evaluate(() => {
  118 |     if (window.socket && window.socket.io && window.socket.io.engine) {
  119 |       // Socket.IO v4 stores rooms in the socket object
  120 |       return Array.from(window.socket.rooms || []);
```