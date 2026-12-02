// Read-only checks against the default archived-phone configuration.
import assert from "node:assert/strict";
import { launchBrowser } from "./test-browser.mjs";
import { LANGS } from "../public/config.js";
import { renderBusinessAccount, renderPersonalAccountDetails } from "../public/account-view.js";

const origin=process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const settings=await (await fetch(`${origin}/api/account/me`)).json();
assert.equal(settings.whatsappLoginEnabled,false,"Run against the default WHATSAPP_LOGIN_ENABLED=false app.");
assert.equal(settings.defaultMethod,"email");
assert.equal(settings.phoneLoginAvailable,false);
const contact="96510000001";
const businessOptions={business:{name:"Archived test",area:"Salmiya",whatsapp:contact},labels:key=>key,areaLabel:value=>value,jobLabel:value=>value,phoneFormat:value=>value};
assert.ok(!renderBusinessAccount(businessOptions).includes('data-employer-action="link-phone"'));
assert.ok(renderBusinessAccount(businessOptions).includes(`https://wa.me/${contact}`));
assert.ok(renderBusinessAccount({...businessOptions,whatsappLoginEnabled:true}).includes('data-employer-action="link-phone"'));
assert.match(renderPersonalAccountDetails({lang:"en",phoneFormat:value=>value}),/id="workerPhoneVerificationNotice" hidden/);
const browser=await launchBrowser("generated-artifacts/email-only-check");
const {send,evaluate,navigate,until,click,fill,viewport,inspect}=browser;
try{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`(() => {
    const original=window.fetch.bind(window);window.__writes=[];
    window.fetch=(input,options={})=>{
      const url=new URL(typeof input==="string"?input:input.url,location.href);
      if(url.pathname.startsWith("/api/")&&!["GET","HEAD"].includes((options.method||input.method||"GET").toUpperCase())){
        window.__writes.push(url.pathname);throw new Error("Email-only visual checks must not send codes");
      }return original(input,options);
    };
  })();`});
  for(const width of [375,390,1280]){
    await viewport(width);
    for(const {code:lang} of LANGS){
      await navigate(`${origin}/?lang=${lang}&account=1`);
      await until('document.querySelector("#employerDialog")?.open&&!!document.querySelector("[data-login-email]")',"email-only sign-in");
      assert.equal(await evaluate(`(() => {
        const visible=selector=>!!document.querySelector(selector)?.getClientRects().length;
        return visible("[data-login-email]")&&!visible("[data-login-phone]")&&!visible("[data-method-toggle]")&&!visible("[data-login-method]")&&document.querySelector("[data-login-method]").value==="email";
      })()`),true);
      await inspect("email-only sign-in",lang,width);
      await click("#closeEmployerDialog");
      await click("#workerInviteBtn");
      await click('[data-worker-category="cafe"]');await click('[data-worker-job="Barista"]');await click("#workerStepNext");
      await fill("#workerNameInput","Test Worker");await click("#workerStepNext");await click("#workerInKuwait");
      await until('!!document.querySelector("#workerInlineAuth")?.getClientRects().length',"worker email verification");
      assert.equal(await evaluate(`(() => {
        const visible=selector=>!!document.querySelector(selector)?.getClientRects().length;
        return visible("#workerLoginEmail")&&!visible("#workerLoginPhone")&&!visible("#workerLoginMethod")&&!visible("#workerSwitchMethod")&&document.querySelector("#workerLoginMethod").value==="email";
      })()`),true);
      assert.equal(await evaluate('!!document.querySelector("[name=contact_number]")&&!!document.querySelector("[name=contact_country]")'),true,"Ad WhatsApp contact fields remain intact.");
      await inspect("worker email-only verification",lang,width);
      assert.deepEqual(await evaluate("window.__writes"),[]);
    }
  }
  assert.deepEqual(browser.errors,[]);assert.deepEqual(browser.cspErrors,[]);
  console.log("PASS email-only popup/worker verification in EN/AR at 375/390px and desktop; phone selectors/verification prompts archived, business and worker WhatsApp contacts retained, flag restoration supported. No codes sent.");
}finally{await browser.close();}
