# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: tiptap-audit.spec.js >> TipTap Editor - Bug Fixes Verification >> Test 3: Live Collaboration - Template (Admin and Gabe in same template room)
- Location: test-screenshots\tiptap-audit.spec.js:223:3

# Error details

```
Test timeout of 30000ms exceeded.
```

# Page snapshot

```yaml
- generic [ref=e1]:
  - generic [ref=e4]:
    - generic [ref=e5]:
      - heading "Welcome Back" [level=3] [ref=e6]
      - text: Sign in to continue
    - generic [ref=e7]:
      - generic [ref=e9]:
        - generic "Email" [ref=e11]: "* Email"
        - generic [ref=e15]:
          - img "mail" [ref=e17]
          - textbox "* Email" [ref=e20]:
            - /placeholder: Email address
            - text: admin123@gmail.com
      - generic [ref=e22]:
        - generic "Password" [ref=e24]: "* Password"
        - generic [ref=e28]:
          - img "lock" [ref=e30]
          - textbox "* Password" [active] [ref=e33]:
            - /placeholder: Password
            - text: admin123
          - img "eye-invisible" [ref=e35] [cursor=pointer]
      - button "Sign In" [ref=e44] [cursor=pointer]
    - separator [ref=e46]:
      - generic [ref=e47]: Need to create an organization?
    - button "Register New Organization" [ref=e48] [cursor=pointer]
  - iframe [ref=e50]:
    - generic [ref=f1e2]:
      - generic [ref=f1e3]: "Compiled with problems:"
      - button "Dismiss" [ref=f1e4] [cursor=pointer]: ×
      - generic [ref=f1e5]:
        - generic [ref=f1e6]:
          - generic [ref=f1e7]: ERROR in src/components/TipTapEditor/TipTapEditor.tsx:278:45
          - generic [ref=f1e8]:
            - text: "TS2339: Property 'headerHTML' does not exist on type '{}'."
            - generic [ref=f1e9]:
              - text: "276 | templateId: tplId, 277 | content: html,"
              - generic [ref=f1e10]: ">"
              - text: "278 | headerHTML: headerFooterRef.current.headerHTML || '', |"
              - generic [ref=f1e11]: ^
              - generic [ref=f1e12]: ^
              - generic [ref=f1e13]: ^
              - generic [ref=f1e14]: ^
              - generic [ref=f1e15]: ^
              - generic [ref=f1e16]: ^
              - generic [ref=f1e17]: ^
              - generic [ref=f1e18]: ^
              - generic [ref=f1e19]: ^
              - generic [ref=f1e20]: ^
              - text: "279 | footerHTML: headerFooterRef.current.footerHTML || '', 280 | userId: currentUser?.id, 281 | timestamp: Date.now()"
        - generic [ref=f1e21]:
          - generic [ref=f1e22]: ERROR in src/components/TipTapEditor/TipTapEditor.tsx:279:45
          - generic [ref=f1e23]:
            - text: "TS2339: Property 'footerHTML' does not exist on type '{}'."
            - generic [ref=f1e24]:
              - text: "277 | content: html, 278 | headerHTML: headerFooterRef.current.headerHTML || '',"
              - generic [ref=f1e25]: ">"
              - text: "279 | footerHTML: headerFooterRef.current.footerHTML || '', |"
              - generic [ref=f1e26]: ^
              - generic [ref=f1e27]: ^
              - generic [ref=f1e28]: ^
              - generic [ref=f1e29]: ^
              - generic [ref=f1e30]: ^
              - generic [ref=f1e31]: ^
              - generic [ref=f1e32]: ^
              - generic [ref=f1e33]: ^
              - generic [ref=f1e34]: ^
              - generic [ref=f1e35]: ^
              - text: "280 | userId: currentUser?.id, 281 | timestamp: Date.now() 282 | });"
```