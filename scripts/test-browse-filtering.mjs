// Browser-only fixtures: never sends codes or writes to the application's database.
import assert from "node:assert/strict";
import { LANGS } from "../public/config.js";
import { launchBrowser } from "./test-browser.mjs";

const origin=process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const date=new Date().toISOString();
const fixtures=["hiring","seeking"].flatMap((kind,index)=>["cafe","cleaning"].map((category,position)=>({
  id:`bbbbbbbb-bbbb-4bbb-8bbb-${String(index*2+position+1).padStart(12,"0")}`,
  kind,category,job_title:category==="cafe"?"Barista":"Cleaner (commercial)",
  poster_name:kind==="hiring"?"Fixture business":"Fixture worker",area:"Salmiya",salary:220,
  description:"Shared filter match for browsing.",created_at:date,expires_at:"2099-01-01T00:00:00.000Z",
  is_sample:true,whatsapp:null,benefits:[],can_transfer:kind==="seeking"?"ready":null
})));
const browser=await launchBrowser("generated-artifacts/browse-filtering");
const {send,evaluate,navigate,until,click,fill,viewport}=browser;
async function assertTab(kind,{category="",query=""}={}){
  const expected=(await evaluate("window.__browseAds")).filter(ad=>ad.kind===kind&&(!category||ad.category===category)&&(!query||ad.description.toLowerCase().includes(query)));
  const tab=kind==="hiring"?"roleJob":"roleWorker";
  await until(`document.querySelector("#${tab}")?.getAttribute("aria-pressed")==="true"&&document.querySelectorAll("#list .ad").length===${expected.length}`,"selected tab and count");
  const actual=await evaluate(`({
    ids:[...document.querySelectorAll("#list .ad")].map(el=>el.id.slice(3)).sort(),
    classes:[...document.querySelectorAll("#list .ad")].map(el=>el.classList.contains("ad-${kind}")),
    count:Number(document.querySelector("#count").textContent.match(/\\d+/)?.[0]),
    notice:!!document.querySelector("#demoNote")
  })`);
  assert.deepEqual(actual.ids,expected.map(ad=>ad.id).sort(),"Never mix worker and business-job ads.");
  assert.ok(actual.classes.every(Boolean));assert.equal(actual.count,expected.length);
  assert.equal(actual.notice,false,"Remove the general sample-listings notice, not the sample ads.");
}
async function releaseRead(){
  const completed=await evaluate("window.__browseCompleted");
  await evaluate("window.__releaseBrowse();true");
  await until(`window.__browseCompleted>${completed}`,"held listing refresh completed");
}
try{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`(() => {
    window.__browseAds=${JSON.stringify(fixtures)};window.__browseCompleted=0;window.__browseWrites=[];window.__unexpectedWrites=[];
    const nativeFetch=window.fetch.bind(window);
    const reply=(data,status=200,listing=false)=>{
      const response=new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
      if(listing){const json=response.json.bind(response);response.json=async()=>{const data=await json();setTimeout(()=>window.__browseCompleted++,0);return data;};}
      return response;
    };
    window.fetch=(input,options={})=>{
      const url=new URL(typeof input==="string"?input:input.url,location.href),method=(options.method||input.method||"GET").toUpperCase();
      if(url.pathname==="/api/account/me")return Promise.resolve(reply({
        authenticated:true,id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",email:"browse@example.invalid",phone:"",
        business:{name:"Fixture business",area:"Salmiya",about:"Fixture cafe.",whatsapp:"96510000001",slug:"fixture-business"},
        defaultMethod:"email",whatsappLoginEnabled:false,phoneLoginAvailable:false,emailLoginAvailable:true,loginAvailable:true,csrfToken:"fixture-csrf"
      }));
      if(["/api/account/ads","/api/employer/ads"].includes(url.pathname)&&method==="GET")return Promise.resolve(reply([]));
      if(url.pathname==="/api/ads"&&method==="GET"){
        const snapshot=structuredClone(window.__browseAds);
        if(window.__holdBrowse){window.__holdBrowse=false;return new Promise(resolve=>{window.__releaseBrowse=()=>{window.__releaseBrowse=null;resolve(reply(snapshot,200,true));};});}
        return Promise.resolve(reply(snapshot,200,true));
      }
      if(url.pathname==="/api/ads"&&method==="POST"){
        const ad=JSON.parse(options.body);window.__browseWrites.push(ad.kind);
        ad.id="dddddddd-dddd-4ddd-8ddd-"+String(window.__browseWrites.length).padStart(12,"0");
        ad.created_at=${JSON.stringify(date)};ad.expires_at="2099-01-01T00:00:00.000Z";ad.is_sample=false;
        window.__browseAds.push(ad);return Promise.resolve(reply({id:ad.id},201));
      }
      if(url.pathname.startsWith("/api/")&&!["GET","HEAD"].includes(method)){window.__unexpectedWrites.push(url.pathname);throw new Error("Unexpected write in read-only filtering test");}
      return nativeFetch(input,options);
    };
  })();`});
  await viewport(375);
  for(const {code:lang} of LANGS){
    for(const [route,kind] of [["","seeking"],["&tab=jobs","hiring"],["&kind=hiring","hiring"],["&tab=workers","seeking"]]){
      await navigate(`${origin}/?lang=${lang}${route}`);await assertTab(kind);
    }
    const workerId=fixtures.find(ad=>ad.kind==="seeking").id;
    await navigate(`${origin}/?lang=${lang}#ad-${workerId}`);await assertTab("seeking");
    await until(`!!document.querySelector("#ad-${workerId} .detail")`,"worker deep link expanded");
    await evaluate("window.__holdBrowse=true");await click("#roleWorker");
    await until("!!window.__releaseBrowse","held worker-tab refresh");
    await click("#roleJob");await assertTab("hiring");await releaseRead();await assertTab("hiring");
    assert.equal(await evaluate("location.hash"),"","Changing tabs must discard the old worker-ad fragment.");
    await evaluate("history.back()");await assertTab("seeking");
    await evaluate("history.forward()");await assertTab("hiring");
    for(const kind of ["hiring","seeking"]){
      await click(kind==="hiring"?"#roleJob":"#roleWorker");await assertTab(kind);
      for(const category of ["cafe","cleaning"]){
        await click(`[data-category="${category}"]`);await assertTab(kind,{category});
        await fill("#q","shared");await assertTab(kind,{category,query:"shared"});
      }
      await fill("#q","no-listing-matches");await assertTab(kind,{category:"cleaning",query:"no-listing-matches"});
      await click("#clear");await assertTab(kind);
    }
    // A late pre-posting refresh must not erase the newly published job.
    await evaluate("window.__holdBrowse=true");await click("#roleWorker");
    await until("!!window.__releaseBrowse","held pre-posting refresh");await click("#postBtn");
    await until('!document.querySelector("#post").hidden',"business job form");
    for(const [name,value] of Object.entries({category:"cafe",job_title:"Barista",salary_h:"240",description:"Shared fresh job in Kuwait."}))await fill(`[name=${name}]`,value);
    await click("[name=isBusiness]");await click("[name=noFees]");await click("#submitBtn");
    await until('!!document.querySelector("#done").getClientRects().length',"published job confirmation");
    await releaseRead();await click("#viewAd");await assertTab("hiring");
    await click("#roleJob");await click("#workerInviteBtn");
    await click('[data-worker-category="cafe"]');await click('[data-worker-job="Barista"]');await click("#workerStepNext");
    await fill("#workerNameInput","Filter Worker");await fill("#workerNoteInput","Shared worker experience in Kuwait.");await click("#workerStepNext");
    await click("#workerInKuwait");await fill("#workerContactNumber","10000001");await click("#workerStepNext");
    await until('!!document.querySelector("#done").getClientRects().length',"published worker confirmation");
    if(lang==="en"){await click("#viewAd");await assertTab("seeking");}
    else{await click("#back");await assertTab("hiring");await click("#roleWorker");await assertTab("seeking");}
    assert.deepEqual(await evaluate("window.__browseWrites"),["hiring","seeking"]);
    assert.deepEqual(await evaluate("window.__unexpectedWrites"),[]);
  }
  assert.deepEqual(browser.errors,[]);assert.deepEqual(browser.cspErrors,[]);
  console.log("PASS isolated Jobs/Workers and counts: defaults, deep links, tab clicks, categories, search/clear, Back/Forward, delayed refreshes and both posting flows in EN/AR; sample ads retained without the general notice. No database writes.");
}finally{await browser.close();}
