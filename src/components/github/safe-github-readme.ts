import DOMPurify from "dompurify";
import { marked } from "marked";

export { GitHubReadme } from "react-github-readme-md";

// GitHubReadme injects `marked.parse(readme)` unsanitized and has no option to
// change that. It parses with the shared `marked` instance, so a postprocess
// hook sanitizes its HTML before it reaches the DOM. The test renders the real
// component and fails if an upgrade stops sharing that instance.
// DOMPurify drops ids that match a `document` property ("title", "links",
// "images"), which breaks README anchors. A heading id cannot clobber those.
// README markup must not restyle the page (a fixed, full-viewport link is a
// click hijack), so `style` is forbidden and `class` is limited to the tokens
// GitHub's own output uses. `data:` URLs are dropped from every URL attribute.
const CLASS_ALLOWLIST = /^(language-.+|markdown-alert.*|octicon.*|mr-2)$/;
const URL_ATTRS = new Set(["src", "srcset", "href", "xlink:href", "poster"]);
const DATA_URL = /^\s*data:/i;

if (DOMPurify.isSupported) {
  DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
    const name = data.attrName;
    if (name === "class") {
      data.attrValue = data.attrValue
        .split(/\s+/)
        .filter((token) => CLASS_ALLOWLIST.test(token))
        .join(" ");
      if (!data.attrValue) data.keepAttr = false;
    } else if (URL_ATTRS.has(name)) {
      const candidates =
        name === "srcset"
          ? data.attrValue.split(",").map((c) => c.trim())
          : [data.attrValue];
      if (candidates.some((c) => DATA_URL.test(c))) data.keepAttr = false;
    }
    if (data.attrName === "id" && /^H[1-6]$/.test(node.nodeName)) {
      data.forceKeepAttr = true;
    }
  });
}

marked.use({
  hooks: {
    // Without a DOM (server) DOMPurify cannot sanitize, so emit nothing.
    postprocess: (html: string) =>
      DOMPurify.isSupported
        ? DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form"], FORBID_ATTR: ["style"] })
        : "",
  },
});
