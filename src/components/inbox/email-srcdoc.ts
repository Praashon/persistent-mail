/**
 * Wraps server-sanitized email HTML in a self-contained document for a
 * `<iframe sandbox="" referrerPolicy="no-referrer">` viewer.
 * Never loads scripts, forms, images, fonts, or external stylesheets.
 */
export function buildEmailSrcDoc(sanitizedHtml: string, dark = false): string {
  const bg = dark ? "#0f0e0b" : "#ffffff";
  const fg = dark ? "#e6e2dc" : "#1c1c18";
  const muted = dark ? "#c1c8c2" : "#414844";
  const link = dark ? "#a5d0b9" : "#1b4332";
  const quoteBg = dark ? "#2b2a26" : "#f1ede7";
  const csp = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="referrer" content="no-referrer" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<base target="_blank" />
<style>
  :root { color-scheme: ${dark ? "dark" : "light"}; }
  html, body {
    margin: 0;
    padding: 18px 20px;
    background: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
    line-height: 1.6;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  a { color: ${link}; text-decoration: underline; }
  blockquote {
    margin: 12px 0;
    padding: 8px 14px;
    background: ${quoteBg};
    color: ${muted};
    border-radius: 6px;
  }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12.5px;
    background: ${quoteBg};
    border-radius: 4px;
  }
  pre { padding: 10px 12px; overflow-x: auto; white-space: pre-wrap; }
  code { padding: 1px 4px; }
  table { border-collapse: collapse; max-width: 100%; }
  td, th { padding: 6px 8px; text-align: left; }
  img, video, audio, iframe, object, embed, form, input, button, script, style, link {
    display: none !important;
  }
</style>
</head>
<body>${sanitizedHtml}</body>
</html>`;
}
