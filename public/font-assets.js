// Keep the server-rendered heads and in-app language changes on the same font files.
export const BRAND_STYLESHEET = "/brand.css?v=retired-samples-1";
export const BRAND_FONT_WEIGHTS = [400, 500, 600];

export function brandFontUrls(language = "en", { includeLatin = true } = {}) {
  const subsets = [
    ...(includeLatin ? ["latin"] : []),
    ...(["ar", "ur"].includes(language) ? ["arabic"] : [])
  ];
  return subsets.flatMap(subset => BRAND_FONT_WEIGHTS.map(weight =>
    `/fonts/readex-pro-${subset}-${weight}-normal.woff2`
  ));
}

export function fontPreloads(language = "en", options) {
  return brandFontUrls(language, options).map(href =>
    `<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>`
  ).join("");
}

export function brandFontHead(language = "en") {
  return `${fontPreloads(language)}<link rel="stylesheet" href="${BRAND_STYLESHEET}">`;
}

export function ensureBrandFontPreloads(language) {
  for (const href of brandFontUrls(language)) {
    if ([...document.head.querySelectorAll('link[rel="preload"][as="font"]')].some(link => link.getAttribute("href") === href)) continue;
    const link = document.createElement("link");
    link.rel = "preload";
    link.href = href;
    link.as = "font";
    link.type = "font/woff2";
    link.crossOrigin = "anonymous";
    document.head.append(link);
  }
}
