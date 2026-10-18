---
name: hive-vuln-xss
description: Spot cross-site scripting during code review — unescaped output of attacker-influenced data into HTML, attributes, JS context, or URLs. Use when reviewing a template, view, response serializer, or any code that writes a value into a page or client-rendered DOM.
---

# Cross-Site Scripting (XSS)

## Insecure pattern

Data that an attacker can influence (query string, form field, header,
stored record written earlier by another user, a third-party API response
rendered back to the browser) reaches an HTML, attribute, JavaScript, or URL
context without the encoding that context requires. The three contexts need
different encoding — HTML-entity encoding does not neutralize a payload
placed inside a `<script>` block or an `onclick=` attribute — so check the
specific sink, not just "is this escaped."

Framework defaults usually auto-escape (JSX children, Vue/Angular
interpolation, Django/Jinja2 autoescape, Rails ERB). The finding is almost
always where a developer **opted out** of the default:

- `dangerouslySetInnerHTML`, `v-html`, `[innerHTML]`, `{% autoescape off %}`,
  `|safe`, `.html_safe`, `Markup(...)`, `innerHTML =`, `document.write(...)`.
- A raw string concatenated into a URL used as `href`/`src`, enabling
  `javascript:` URIs.
- A value echoed back in an HTTP header or inline `<style>` without the
  encoding that CSS or header context requires.
- Server-rendered JSON embedded in a `<script>` tag without JS-string
  escaping (`</script>` inside the payload can break out of the tag).

## Source → sink

1. **Source**: anything outside the application's control — request
   parameters, headers, cookies, uploaded filenames, a record a different
   tenant or user wrote (stored XSS), an upstream API response rendered
   without re-validation.
2. **Path**: trace whether the value is encoded, validated against an
   allowlist, or passed through a sanitizer (e.g. DOMPurify) between the
   source and the sink. A value that only passes through logging,
   formatting, or a database round-trip is still tainted — storage does not
   sanitize.
3. **Sink**: the write into HTML body, an attribute, a `<script>` body, a
   URL, or an API response that the client then injects via one of the
   opt-out APIs above.

## Common false positive

- The opted-out call renders a constant defined in source code, not a value
  derived from the request or from stored user data. Confirm by tracing the
  argument back to its origin before flagging — a literal string passed to
  `dangerouslySetInnerHTML` is not a finding.
- The value is encoded earlier in the same path by a library call the
  review did not notice (e.g. a serializer that already HTML-escapes).
  Verify the actual output of that call, not just its name.
- Markdown-to-HTML conversion through a known-safe renderer configured with
  sanitization enabled is not a finding by itself; check the renderer's
  configuration, not the presence of Markdown rendering.

## Reporting

Cite the sink API and the specific context (HTML body, attribute, script,
URL) in `impact`. `fix_text` names the matching safe API (context-aware
encoding or the framework's default interpolation) rather than a generic
"sanitize input."

## Sources

ASVS 5.0.0 V1 (Encoding & Sanitization), V3 (Web Frontend Security); OWASP
Top 10:2025 A05 (Injection); CWE-79.
