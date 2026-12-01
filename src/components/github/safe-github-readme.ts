import DOMPurify from "dompurify";
import { marked } from "marked";

export { GitHubReadme } from "react-github-readme-md";

// GitHubReadme injects `marked.parse(readme)` unsanitized and has no option to
// change that. It parses with the shared `marked` instance, so a postprocess
// hook sanitizes its HTML before it reaches the DOM. The test renders the real
// component and fails if an upgrade stops sharing that instance.
// DOMPurify drops ids that match a `document` property ("title", "links",
// "images"), which breaks README anchors. A heading id cannot clobber those.
if (DOMPurify.isSupported) {
  DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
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
        ? DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form"] })
        : "",
  },
});
