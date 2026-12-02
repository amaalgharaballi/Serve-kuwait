// Never include request values, arbitrary error messages or stack contents.
// An allowlisted source location is sufficient to identify a rendering failure.
const sourceFiles = [
  "server/index.js", "server/ad-detail-page.js", "server/ad-presentation.js",
  "server/public-pages.js", "public/ad-labels.js", "public/worker-fields.js",
  "public/brand.js", "public/bilingual-text.js"
];
const errorNames = new Set(["ReferenceError", "TypeError", "SyntaxError", "RangeError", "Error", "AggregateError"]);
export function safeRequestFailure(error, method, url) {
  const path = String(url || "").split("?")[0];
  const route = /^\/a\/[^/]+$/.test(path) ? "/a/:id"
    : /^\/b\/[^/]+$/.test(path) ? "/b/:slug"
    : path.startsWith("/api/") ? "/api/*"
    : ["/", "/privacy", "/admin", "/robots.txt", "/sitemap.xml"].includes(path) ? path : "/other";
  let location = "";
  for (const line of String(error?.stack || "").split("\n").slice(1)) {
    if (!/^\s+at\s/.test(line)) continue;
    for (const file of sourceFiles) {
      const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = line.match(new RegExp(`(?:/|\\b)(${escaped}:\\d{1,6}:\\d{1,6})(?=\\)|\\s|$)`));
      if (match) { location = match[1]; break; }
    }
    if (location) break;
  }
  const verb = ["GET","HEAD","POST","PUT","PATCH","DELETE","OPTIONS"].includes(method) ? method : "OTHER";
  const name = errorNames.has(error?.name) ? error.name : "Error";
  return ["Request failed", verb, route, name, location].filter(Boolean).join(" ");
}
