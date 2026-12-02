// Read-only dialog geometry checks; never request a login code or change data.
import assert from "node:assert/strict";
import { launchBrowser } from "./test-browser.mjs";
import { LANGS } from "../public/config.js";

const origin=process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const browser=await launchBrowser("generated-artifacts/modal-check");
const {send,evaluate,navigate,until,click,viewport,screenshot}=browser;
async function centered(selector,label){
  await until(`!!document.querySelector(${JSON.stringify(selector)})?.open`,"open "+label);
  await until(`(() => {
    const d=document.querySelector(${JSON.stringify(selector)}),p=d.querySelector(".serve-modal-panel").getBoundingClientRect();
    const v=window.visualViewport;
    return Math.abs(p.top+p.height/2-((v?.offsetTop||0)+(v?.height||innerHeight)/2))<2;
  })()`,"center "+label);
  const layout=await evaluate(`(() => {
    const d=document.querySelector(${JSON.stringify(selector)}),panel=d.querySelector(".serve-modal-panel"),p=panel.getBoundingClientRect();
    const v=window.visualViewport,x=v?.offsetLeft||0,y=v?.offsetTop||0,w=v?.width||innerWidth,h=v?.height||innerHeight;
    return {horizontal:Math.abs(p.left+p.width/2-(x+w/2))<2,vertical:Math.abs(p.top+p.height/2-(y+h/2))<2,
      fits:p.left>=x+15&&p.right<=x+w-15&&p.top>=y+15&&p.bottom<=y+h-15,
      maxWidth:p.width<=421,fixed:getComputedStyle(d).position==="fixed",flex:getComputedStyle(d).display==="flex",
      scrollable:getComputedStyle(panel).overflowY==="auto"};
  })()`);
  assert.ok(Object.values(layout).every(Boolean),label+": "+JSON.stringify(layout));
}
try{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`(() => {
    const original=window.fetch.bind(window);window.__modalWrites=[];
    window.fetch=(input,options={})=>{
      const url=new URL(typeof input==="string"?input:input.url,location.href);
      if(url.pathname.startsWith("/api/")&&!["GET","HEAD"].includes((options.method||input.method||"GET").toUpperCase())){
        window.__modalWrites.push(url.pathname);throw new Error("Dialog layout checks must not send codes or write data");
      }return original(input,options);
    };
  })();`});
  for(const width of [375,390,412,1280]){
    await viewport(width);
    for(const {code:lang} of LANGS){
      await navigate(`${origin}/?lang=${lang}`);
      await until('document.querySelector("#lang")?.options.length===2&&!!document.querySelector("#list .ad,#list .empty")',"home ready");
      await evaluate('window.scrollTo(0,500);document.querySelector("#accountBtn").click()');
      await centered("#employerDialog","sign-in "+width+" "+lang);
      await screenshot(`sign-in-${lang}-${width}`);
      if(width<600){
        await send("Emulation.setDeviceMetricsOverride",{width,height:360,deviceScaleFactor:1,mobile:true});
        await centered("#employerDialog","short viewport "+width+" "+lang);
        assert.equal(await evaluate('(()=>{const p=document.querySelector("#employerDialog .serve-modal-panel");return p.scrollHeight>p.clientHeight})()'),true);
        await viewport(width);
      }
      await click("#closeEmployerDialog");
      await evaluate(`import("/confirmation.js?v=centered-modal-1").then(({confirmAction})=>{
        window.__modalConfirmation=confirmAction({title:"Confirm",message:"A centered confirmation",confirmLabel:"Remove",cancelLabel:"Cancel",lang:${JSON.stringify(lang)}});
      })`);
      await centered("#confirmActionDialog","confirmation "+width+" "+lang);
      await click('#confirmActionDialog [data-confirm="cancel"]');
      assert.equal(await evaluate("window.__modalConfirmation"),false);
      assert.deepEqual(await evaluate("window.__modalWrites"),[]);
    }
  }
  await viewport(390);
  await navigate(`${origin}/?lang=en`);
   await until('document.querySelector("#lang")?.options.length===2&&!!document.querySelector("#list .ad,#list .empty")',"keyboard fixture ready");
  await evaluate(`(() => {
    window.__originalVisualViewport=Object.getOwnPropertyDescriptor(window,"visualViewport");
    window.__keyboardViewport=Object.assign(new EventTarget(),{width:390,height:330,offsetTop:120,offsetLeft:0});
    Object.defineProperty(window,"visualViewport",{configurable:true,value:window.__keyboardViewport});
    document.querySelector("#accountBtn").click();
  })()`);
  await centered("#employerDialog","keyboard visual viewport");
  await evaluate(`(() => {
    const tall=document.createElement("div");tall.textContent="Scrollable form content. ".repeat(120);
    document.querySelector("#employerContent").append(tall);
    Object.assign(window.__keyboardViewport,{height:300,offsetTop:145,offsetLeft:10,width:370});
    window.__keyboardViewport.dispatchEvent(new Event("resize"));
    window.__keyboardViewport.dispatchEvent(new Event("scroll"));
  })()`);
  await centered("#employerDialog","keyboard movement with tall form");
  assert.equal(await evaluate('(()=>{const p=document.querySelector("#employerDialog .serve-modal-panel");p.scrollTop=100;return p.scrollTop>0})()'),true);
  await click("#closeEmployerDialog");
  await evaluate(`(() => {
    if(window.__originalVisualViewport)Object.defineProperty(window,"visualViewport",window.__originalVisualViewport);
    else delete window.visualViewport;
  })()`);
  await navigate(`${origin}/admin?lang=en`);
  await until('!!document.querySelector("#adminLogin")?.getClientRects().length',"admin page ready");
  await click("#adminLogin");
  await centered("#employerDialog","admin sign-in");
  assert.deepEqual(browser.errors,[]);
  assert.deepEqual(browser.cspErrors,[]);
  console.log("PASS centered sign-in/admin/confirmation dialogs, EN/AR at 375/390/412px and desktop, scrolled pages, short viewports, simulated keyboard offsets and internal scrolling. No codes sent or data changed.");
}finally{await browser.close();}
