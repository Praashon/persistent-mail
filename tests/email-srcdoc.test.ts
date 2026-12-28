import { buildEmailSrcDoc } from "@/components/inbox/email-srcdoc";
import { describe, expect, it } from "vitest";

describe("buildEmailSrcDoc", () => {
  it.each([false, true])(
    "keeps the strict policy and loads nothing external (dark: %s)",
    (dark) => {
      const doc = buildEmailSrcDoc("<p>Hello</p>", dark);
      expect(doc).toContain(
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';" />`,
      );
      expect(doc).toContain('<meta name="referrer" content="no-referrer" />');
      // The policy has to come before any content it is meant to restrict.
      expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<style>"));
      expect(doc).not.toMatch(/https?:|url\(|@import|@font-face|<script|<link|<img|src=/i);
      expect(doc).toContain("<body><p>Hello</p></body>");
    },
  );

  it("uses the light and dark reading colours", () => {
    expect(buildEmailSrcDoc("", false)).toMatch(/background: #ffffff;\s+color: #242420;/);
    expect(buildEmailSrcDoc("", true)).toMatch(/background: #0f0e0b;\s+color: #e6e2dc;/);
  });

  it("collapses empty table cells without removing them, so columns stay aligned", () => {
    const css = buildEmailSrcDoc("");
    expect(css).toContain("td:empty, th:empty { padding: 0; }");
    expect(css).not.toMatch(/td:empty[^}]*display: none/);
  });
});
