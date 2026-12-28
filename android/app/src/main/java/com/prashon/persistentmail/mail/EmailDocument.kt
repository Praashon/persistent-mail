package com.prashon.persistentmail.mail

private const val CSP =
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';"

/**
 * Wraps email HTML that the server already sanitized in a self-contained document. Keep it in step
 * with `src/components/inbox/email-srcdoc.ts` in the web app.
 */
fun buildEmailDocument(sanitizedHtml: String, dark: Boolean): String {
    val scheme = if (dark) "dark" else "light"
    val bg = if (dark) "#0f0e0b" else "#ffffff"
    val fg = if (dark) "#e6e2dc" else "#242420"
    val muted = if (dark) "#c1c8c2" else "#414844"
    val link = if (dark) "#a5d0b9" else "#1b4332"
    val rule = if (dark) "#414844" else "#d5ddd7"
    val quoteBg = if (dark) "#2b2a26" else "#f1ede7"

    return """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<meta http-equiv="Content-Security-Policy" content="$CSP" />
<base target="_blank" />
<style>
  :root { color-scheme: $scheme; }
  html { background: $bg; }
  body {
    max-width: 68ch;
    margin: 0 auto;
    padding: 24px 28px;
    background: $bg;
    color: $fg;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans",
      "Liberation Sans", Arial, sans-serif;
    font-size: 15.5px;
    line-height: 1.75;
    overflow-wrap: anywhere;
  }
  p { margin: 0 0 1em; }
  h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.25em 0 0.5em; font-weight: 600; }
  h1:first-child, h2:first-child, h3:first-child { margin-top: 0; }
  h1 { font-size: 1.5em; }
  h2 { font-size: 1.3em; }
  h3 { font-size: 1.15em; }
  h4, h5, h6 { font-size: 1em; }
  ul, ol { margin: 0 0 1em; padding-left: 1.5em; }
  li { margin: 0.25em 0; }
  hr { border: 0; border-top: 1px solid $rule; margin: 1.5em 0; }
  a { color: $link; text-decoration: underline; text-underline-offset: 3px; }
  blockquote {
    margin: 0 0 1em;
    padding: 8px 16px;
    background: $quoteBg;
    color: $muted;
    border-radius: 6px;
  }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, "Liberation Mono", monospace;
    font-size: 13.5px;
    background: $quoteBg;
    border-radius: 4px;
  }
  pre { margin: 0 0 1em; padding: 10px 12px; line-height: 1.6; overflow-x: auto; white-space: pre-wrap; }
  code { padding: 1px 4px; }
  pre code { padding: 0; background: none; }
  table { width: 100%; border-collapse: collapse; margin: 0; }
  td, th { padding: 3px 4px; vertical-align: top; text-align: left; overflow-wrap: break-word; }
  /* Spacers left over from the email's layout. */
  p:empty, div:empty, a:empty { display: none; }
  /* Collapsed, not hidden: hiding a cell would move the rest of its row under the wrong heading. */
  td:empty, th:empty { padding: 0; }
  @media (max-width: 480px) { body { padding: 16px 14px; } }
  img, video, audio, iframe, object, embed, form, input, button, script, style, link {
    display: none !important;
  }
</style>
</head>
<body>$sanitizedHtml</body>
</html>"""
}
