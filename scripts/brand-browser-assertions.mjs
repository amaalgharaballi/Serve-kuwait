import assert from "node:assert/strict";

// Read-only checks shared by the public, worker, employer and admin journeys.
function inspectBrandPage() {
  const issues = [];
  const width = document.documentElement.clientWidth;
  const visible = element => Boolean(element?.getClientRects().length);
  const bands = [...document.querySelectorAll(".dome-band")].filter(visible);
  const headerBand = document.querySelector("header + .dome-band");
  const footerBand = document.querySelector("footer .dome-band");
  if (bands.length !== 2 || !visible(headerBand) || !visible(footerBand)) {
    issues.push("Every screen needs a header band and a footer band.");
  }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const band of bands) {
    const rect = band.getBoundingClientRect();
    if (Math.abs(rect.width - width) > 1) issues.push("Dome bands must span the viewport.");
    if (Math.abs(rect.height - (width >= 760 ? 44 : 36)) > 1) issues.push("Single-row dome bands must have matching responsive heights.");
    const own = getComputedStyle(band), pseudo = getComputedStyle(band, "::before");
    const pattern = pseudo.backgroundImage.includes("dome-wave-tile") ? pseudo : own;
    if (!pattern.backgroundImage.includes("dome-wave-tile.svg")) issues.push("The original dome-wave tile must be used.");
    if (pattern.backgroundSize !== "64px 44px" || pattern.backgroundPosition !== "0px 50%") issues.push("The single wave row must stay centered and aligned.");
    if (reduced && pattern.animationName !== "none") issues.push("Reduced motion must stop the dome bands.");
    if (!reduced && (pattern.animationName === "none" || pattern.animationDuration !== "6s" ||
        pattern.animationTimingFunction !== "linear")) issues.push("The pattern must drift smoothly every six seconds.");
  }
  const trust = document.querySelector(".trust-strip");
  if (!trust || !trust.textContent.includes("Free for workers. Always.") ||
      !trust.textContent.includes("مجاناً للعمال. دائماً.")) issues.push("The bilingual worker trust strip is missing.");
  if (trust && getComputedStyle(trust).backgroundColor !== "rgb(242, 179, 61)") issues.push("The trust strip must be sand.");
  if (trust && parseFloat(getComputedStyle(trust.querySelector("strong")).fontSize) < 24) issues.push("The trust headline must stay large.");
  if (trust && footerBand && !(trust.compareDocumentPosition(footerBand) & Node.DOCUMENT_POSITION_FOLLOWING)) {
    issues.push("The trust strip must be above the footer wave.");
  }
  const legal = document.querySelector('footer a[href*="/privacy"]');
  if (!legal) issues.push("The footer privacy link must remain available.");
  const adPage = Boolean(document.querySelector(".public-ad-page .ad-contact"));
  const expectedBackground = adPage ? "rgb(14, 76, 146)" : "rgb(247, 245, 240)";
  if (getComputedStyle(document.body).backgroundColor !== expectedBackground) issues.push("The page background does not match its screen type.");
  for (const heading of document.querySelectorAll("h1,h2,h3,strong,b")) {
    if (visible(heading) && Number(getComputedStyle(heading).fontWeight) > 600) issues.push("Headings must use a shipped font weight.");
  }
  for (const title of document.querySelectorAll(".ticket-copy strong,.ad-page-card h1,.business-ticket-copy h3,.account-ticket-title a")) {
    if (!visible(title)) continue;
    const style=getComputedStyle(title);
    if(style.color!=="rgb(14, 76, 146)"||style.fontWeight!=="600"||parseFloat(style.fontSize)<19)issues.push("Ad titles must be prominent brand blue at shipped bold weight.");
  }
  for(const control of document.querySelectorAll(".role,.category-chip,.worker-choice,#transferRadios label")){
    if(!visible(control))continue;
    const style=getComputedStyle(control),rect=control.getBoundingClientRect();
    if(style.alignItems!=="center")issues.push("Selectable controls must vertically center their content.");
    if(Math.abs(parseFloat(style.paddingLeft)-parseFloat(style.paddingRight))>.5)issues.push("Selectable controls need equal inline padding.");
    if(control.scrollWidth>control.clientWidth+1||control.scrollHeight>control.clientHeight+1)issues.push("Selectable controls must not clip their text.");
    const icon=control.querySelector("svg,input[type=radio]");
    if(icon){const box=icon.getBoundingClientRect();if(Math.abs(box.top+box.height/2-rect.top-rect.height/2)>2)issues.push("Control icons must share the control's vertical center.");}
  }
  return [...new Set(issues)];
}

export async function assertBrandPage(evaluate, label) {
  const issues = await evaluate(`(${inspectBrandPage.toString()})()`);
  assert.deepEqual(issues, [], `${label}: the approved shared brand system must be present.`);
}

export async function assertNoSelectionJump(evaluate, click, selector) {
  const measure=()=>evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.width,r.height]})()`);
  const before=await measure();await click(selector);const after=await measure();
  assert.ok(before.every((value,index)=>Math.abs(value-after[index])<1),`${selector}: selection must not resize the control.`);
}
