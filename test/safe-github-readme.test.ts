import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const MALICIOUS = `
# Title

<img src="x" onerror="alert(1)">
<script>alert(2)</script>
<a href="javascript:alert(3)">raw link</a>
[markdown link](javascript:alert(4))
<svg onload="alert(5)"></svg>
<iframe src="https://evil.example"></iframe>
<style>body{display:none}</style>
<form action="https://evil.example"><input name="password"></form>

> [!NOTE]
> an alert block

<p align="center"><img src="https://example.com/logo.png" width="80" alt="logo"></p>

<a style="position:fixed;inset:0;z-index:99999;display:block" href="https://evil.example">overlay-style</a>
<a class="fixed inset-0 z-50 block" href="https://evil.example">overlay-class</a>
<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" alt="data-src">
<img src="https://example.com/a.png" srcset="https://example.com/a.png 1x, data:image/png;base64,AAAA 2x" alt="data-srcset">
<a href="data:text/html,hi">data-href</a>

[safe link](https://example.com)

| a | b |
| - | - |
| 1 | 2 |

\`\`\`js
const x = 1;
\`\`\`
`;

test("README HTML is sanitized before injection and keeps normal markup", async () => {
  const dom = new JSDOM("<!doctype html><div id=root></div>");
  const globals = globalThis as Record<string, unknown>;
  globals.window = dom.window;
  globals.document = dom.window.document;
  globals.fetch = async () => new Response(MALICIOUS);

  // Imported after the DOM globals exist, as in a browser.
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { GitHubReadme } = await import(
    "../src/components/github/safe-github-readme"
  );

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  root.render(React.createElement(GitHubReadme, { src: "https://x/README.md" }));

  for (let i = 0; i < 100 && !container.querySelector(".markdown-body"); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const body = container.querySelector(".markdown-body");
  assert.ok(body, "README rendered");

  assert.equal(body.querySelector("script, iframe, style, form"), null);
  for (const el of body.querySelectorAll("*")) {
    for (const { name, value } of el.attributes) {
      assert.ok(!name.startsWith("on"), `event handler ${name} survived`);
      assert.ok(!/^\s*javascript:/i.test(value), `javascript: URL in ${name}`);
    }
  }

  assert.equal(body.querySelector("[style]"), null, "style attribute survived");
  for (const el of body.querySelectorAll("[class]")) {
    for (const token of el.classList) {
      assert.match(token, /^(language-.+|markdown-alert.*|octicon.*|mr-2)$/);
    }
  }
  for (const el of body.querySelectorAll("[src],[srcset],[href],[poster]")) {
    for (const a of ["src", "srcset", "href", "poster"]) {
      assert.ok(!/data:/i.test(el.getAttribute(a) ?? ""), `data: URL in ${a}`);
    }
  }

  assert.ok(body.querySelector("h1#title"), "heading id");
  assert.ok(body.querySelector('a[href="https://example.com"]'), "link");
  assert.ok(
    body.querySelector('p[align="center"] img[width="80"][src$="logo.png"]'),
    "raw HTML image",
  );
  assert.equal(body.querySelectorAll("td").length, 2);
  assert.ok(body.querySelector("pre code.language-js"), "code block");
  assert.ok(body.querySelector(".markdown-alert-note svg path"), "alert icon");

  root.unmount();
});
