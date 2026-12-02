// Read-only browser fixtures. Real persistence/ownership is covered by test:launch.
import assert from "node:assert/strict";
import { LANGS, CATEGORIES } from "../public/config.js";
import { STRINGS } from "../public/i18n.js";
import { CUSTOM_JOB_TITLE, displayJobTitle } from "../public/job-titles.js";
import { adCard } from "../server/ad-presentation.js";
import { launchBrowser } from "./test-browser.mjs";
import { assertNoSelectionJump } from "./brand-browser-assertions.mjs";

const required={
  kitchen:["Kitchen supervisor","Food prep / commis","Steward / dishwasher","Steward supervisor","Butcher","Juice maker"],
  service_crew:["Captain / head waiter","Host / hostess"],cafe:["Café supervisor"],
  cleaning:["Cleaning supervisor"],shop_sales:["Store keeper / stock"],salon:["Barber","Nail technician","Makeup artist"]
};
for(const [category,titles]of Object.entries(required)){
  const preset=CATEGORIES.find(item=>item.key===category).titles;
  assert.equal(new Set(preset).size,preset.length);
  for(const title of titles){assert.ok(preset.includes(title));assert.match(STRINGS.ar.jobs[title],/[\u0600-\u06ff]/);}
}
const literal={kind:"seeking",category:"kitchen",job_title:"Cook",job_title_custom:true,poster_name:"Fixture",area:"Salmiya",benefits:[],description:"Fixture",salary:null};
assert.equal(displayJobTitle(literal,STRINGS.ar.jobs),"Cook");
assert.match(adCard(literal,{language:"ar"}),/<h1[^>]*>Cook<\/h1>/);
assert.doesNotMatch(adCard({...literal,job_title:'<b>Cook & prep</b>'},{language:"ar"}),/<b>Cook & prep<\/b>/,"Manual text is escaped, not interpreted as HTML.");
const origin=process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const browser=await launchBrowser("generated-artifacts/worker-titles");
const {send,evaluate,navigate,until,click,fill,viewport,inspect}=browser;
try{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`(() => {
    window.__titleAds=[];window.__titleWrites=[];
    const nativeFetch=window.fetch.bind(window),reply=(body,status=200)=>Promise.resolve(new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}}));
    window.fetch=(input,options={})=>{
      const url=new URL(typeof input==="string"?input:input.url,location.href),method=(options.method||input.method||"GET").toUpperCase();
      if(url.pathname==="/api/account/me")return reply({authenticated:true,id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",email:"titles@example.invalid",phone:"",business:null,defaultMethod:"email",whatsappLoginEnabled:false,emailLoginAvailable:true,phoneLoginAvailable:false,loginAvailable:true,csrfToken:"fixture-csrf"});
      if(url.pathname==="/api/account/ads")return reply({ads:window.__titleAds});
      const owned=url.pathname.match(/^\\/api\\/account\\/ads\\/([^/]+)$/);
      if(owned&&method==="GET")return reply({ad:window.__titleAds.find(ad=>ad.id===owned[1])});
      if(url.pathname==="/api/ads"&&method==="GET")return reply(window.__titleAds.map(ad=>({...ad,whatsapp:null})));
      const edit=url.pathname.match(/^\\/api\\/ads\\/([^/]+)$/);
      if((url.pathname==="/api/ads"&&method==="POST")||(edit&&method==="PUT")){
        const ad=JSON.parse(options.body);ad.id=edit?edit[1]:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        ad.created_at=new Date().toISOString();ad.expires_at="2099-01-01T00:00:00.000Z";
        window.__titleWrites.push({method,...ad});window.__titleAds=[ad];return reply({id:ad.id},method==="POST"?201:200);
      }
      if(url.pathname.startsWith("/api/")&&!["GET","HEAD"].includes(method))throw new Error("Unexpected mutation in worker-title visual test");
      return nativeFetch(input,options);
    };
  })();`});
  for(const width of [375,1280]){
    await viewport(width);
    for(const {code:lang}of LANGS){
      await navigate(`${origin}/?lang=${lang}`);
      await until('document.querySelector("#accountBtn")?.textContent!==""&&!!document.querySelector("#list .empty")',"signed-in empty browse");
      await click("#workerInviteBtn");await until('!document.querySelector("#post").hidden',"worker form");
      for(const {key:category}of CATEGORIES.filter(item=>item.titles)){
        await click(`[data-worker-category="${category}"]`);
        const options=await evaluate('[...document.querySelectorAll("[data-worker-job]")].map(el=>({value:el.dataset.workerJob,label:el.textContent}))');
        assert.equal(options.at(-1).value,CUSTOM_JOB_TITLE);
        assert.equal(options.at(-1).label,lang==="ar"?"وظيفة أخرى…":"Something else…");
        for(const title of required[category])assert.equal(options.find(option=>option.value===title).label,STRINGS[lang].jobs[title]);
        await click(`[data-worker-job="${CUSTOM_JOB_TITLE}"]`);
        await fill("#workerOtherInput","Food prep supervisor");
        await inspect(`custom job ${category}`,lang,width);
        assert.equal(await evaluate('document.querySelector("[name=category]").value'),category);
        assert.equal(await evaluate('document.querySelector("#workerOtherWrap").hidden'),false);
        const preset=CATEGORIES.find(item=>item.key===category).titles[0];
        await click(`[data-worker-job="${preset}"]`);
        assert.equal(await evaluate('document.querySelector("#workerOtherWrap").hidden'),true,"Switching to a preset hides the custom field.");
      }
      await click('[data-worker-category="kitchen"]');await click(`[data-worker-job="${CUSTOM_JOB_TITLE}"]`);
      await fill("#workerOtherInput","");await click("#workerStepNext");
      assert.equal(await evaluate("document.activeElement.id"),"workerOtherInput");
      const manual=lang==="ar"?"مشرف تحضير طعام":"Food prep supervisor";
      await fill("#workerOtherInput",manual);
      await fill("#lang",lang==="ar"?"en":"ar");await fill("#lang",lang);
      assert.equal(await evaluate('document.querySelector("#workerOtherInput").value'),manual,"Language changes retain manual input.");
      await click("#workerStepNext");await fill("#workerNameInput","Fixture Worker");await fill("#workerNoteInput","Experienced worker available in Kuwait.");await click("#workerStepNext");
      await fill("#workerContactNumber","10000001");await click("#workerInKuwait");await inspect("custom title preview",lang,width);
      assert.equal(await evaluate('document.querySelector("#workerPreview .ticket-copy strong").textContent'),manual);
      await click("#workerStepNext");await until('!!document.querySelector("#done").getClientRects().length',"custom ad published");
      const original=(await evaluate("window.__titleAds"))[0];
      assert.equal(original.category,"kitchen");assert.equal(original.job_title,manual);assert.equal(original.job_title_custom,true);
      await click("#viewAd");
      assert.equal(await evaluate('document.querySelector("#list .ticket-copy strong").textContent'),manual);
      await click("#accountBtn");await until('!!document.querySelector("#myAds").getClientRects().length&&!!document.querySelector("[data-my-ad-action=edit]")',"account editing");
      await click("[data-my-ad-action=edit]");await until('!!document.querySelector("#workerOtherInput").getClientRects().length',"edit custom title");
      assert.equal(await evaluate('document.querySelector("[name=category]").value'),"kitchen");
      assert.equal(await evaluate('document.querySelector("[name=job_title]").value'),CUSTOM_JOB_TITLE);
      assert.equal(await evaluate('document.querySelector("#workerOtherInput").value'),manual);
      await fill("#workerOtherInput","Cook");await click("#workerStepNext");await click("#workerStepNext");await click("#workerStepNext");
      await until('!!document.querySelector("#done").getClientRects().length',"custom ad edited");
      const edited=(await evaluate("window.__titleAds"))[0];
      assert.equal(edited.id,original.id);assert.equal(edited.job_title,"Cook");assert.equal(edited.category,"kitchen");assert.equal(edited.job_title_custom,true);
      assert.deepEqual((await evaluate("window.__titleWrites")).map(ad=>ad.method),["POST","PUT"]);
      await fill("#lang","ar");await click("#viewAd");
      assert.equal(await evaluate('document.querySelector("#list .ticket-copy strong").textContent'),"Cook","Manual titles remain literal even when a preset translation exists.");
      await fill("#lang",lang);await click("#accountBtn");
      await until('!!document.querySelector("#myAds").getClientRects().length&&!!document.querySelector("[data-my-ad-action=edit]:not(:disabled)")',"bilingual edit account");
      await click("[data-my-ad-action=edit]");await until('!!document.querySelector("#workerOtherInput").getClientRects().length',"bilingual editor");
      assert.equal(await evaluate('document.querySelector("#workerOtherWrap + .bilingual-add").textContent'),lang==="ar"?"+ أضف النسخة الإنجليزية":"+ Add Arabic version");
      await click("#workerOtherWrap + .bilingual-add");
      const titles={en:"Food prep supervisor",ar:"مشرف تحضير طعام"},notes={en:"Experienced in a busy kitchen.",ar:"لدي خبرة في مطبخ مزدحم."};
      await fill("#workerOtherInput",titles[lang]);await fill("#workerOtherInput-translation",titles[lang==="ar"?"en":"ar"]);
      await inspect("manual bilingual job titles",lang,width);
      await click("#workerStepNext");
      await click(".worker-note-field + .bilingual-add");
      await fill("#workerNoteInput",notes[lang]);await fill("#workerNoteInput-translation",notes[lang==="ar"?"en":"ar"]);
      await inspect("manual bilingual notes",lang,width);
      await assertNoSelectionJump(evaluate,click,'[data-experience="3-5"]');
      await assertNoSelectionJump(evaluate,click,'[data-language="en"]');
      await evaluate('document.querySelector(".worker-extra-details").open=true');
      await assertNoSelectionJump(evaluate,click,'#transferRadios label:has([value="ready"])');
      await inspect("centered selectable worker options",lang,width);
      await click("#workerStepNext");await click("#workerStepNext");
      await until('!!document.querySelector("#done").getClientRects().length',"bilingual save");
      const bilingual=(await evaluate("window.__titleAds"))[0];
      assert.equal(bilingual.id,original.id);
      for(const language of ["en","ar"]){assert.equal(bilingual[`title_${language}`],titles[language]);assert.equal(bilingual[`note_${language}`],notes[language]);}
      await click("#viewAd");
      for(const language of ["en","ar"]){
        await fill("#lang",language);
        assert.equal(await evaluate('document.querySelector("#list .ticket-copy strong").textContent'),titles[language]);
        assert.equal(await evaluate('document.querySelector("#list .detail-description").textContent'),notes[language]);
      }
    }
  }
  assert.deepEqual(browser.errors,[]);assert.deepEqual(browser.cspErrors,[]);
  console.log("PASS all requested presets/Arabic labels, final custom option in every category, phone/desktop layouts, errors, language changes, preview/cards and same-ID editing with literal manual titles. No database writes.");
}finally{await browser.close();}
