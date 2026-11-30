import assert from "node:assert/strict";
import { LANGS } from "../public/config.js";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { assertBrandPage } from "./brand-browser-assertions.mjs";

export async function unusedPort() {
  const server=createServer(); await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const port=server.address().port; await new Promise(resolve=>server.close(resolve)); return port;
}
export async function launchBrowser(outputDir="generated-artifacts/launch-check") {
  const profile=await mkdtemp(`${tmpdir()}/launch-browser-`),port=await unusedPort();
  await mkdir(outputDir,{recursive:true});
  const child=spawn("chromium",["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-gpu",
    `--user-data-dir=${profile}`,`--remote-debugging-port=${port}`,"--remote-allow-origins=*","about:blank"],{stdio:"ignore"});
  let target;
  for(let i=0;i<100;i++) {
    try{target=(await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json())).find(page=>page.type==="page");if(target)break;}catch{}
    await delay(50);
  }
  assert.ok(target,"Chromium must start.");
  const socket=new WebSocket(target.webSocketDebuggerUrl),pending=new Map(),errors=[],cspErrors=[];
  await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
  let sequence=0;
  socket.addEventListener("message",event=>{
    const message=JSON.parse(event.data);
    if(message.method==="Runtime.exceptionThrown")errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);
    if(message.method==="Log.entryAdded"&&/Content Security Policy|Refused to (?:load|execute|apply)/i.test(message.params.entry.text))cspErrors.push(message.params.entry.text);
    const entry=pending.get(message.id);if(!entry)return;pending.delete(message.id);clearTimeout(entry.timer);
    message.error?entry.reject(new Error(message.error.message)):entry.resolve(message.result);
  });
  function send(method,params={}) {
    const id=++sequence;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`Browser command timed out: ${method}`));},20000);
      pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function evaluate(expression) {
    const response=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if(response.exceptionDetails)throw new Error(response.exceptionDetails.exception?.description||response.exceptionDetails.text);
    return response.result.value;
  }
  async function until(expression,label) {
    for(let i=0;i<150;i++){if(await evaluate(expression))return;await delay(50);}
    throw new Error(`Timed out: ${label}. `+await evaluate('JSON.stringify({form:document.querySelector("#err")?.textContent,auth:document.querySelector("#workerAuthError")?.textContent,modal:document.querySelector("#employerContent .err")?.textContent,body:document.body.innerText.slice(-500)})'));
  }
  const click=selector=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el?.getClientRects().length)throw new Error("Control not visible: "+${JSON.stringify(selector)});el.scrollIntoView({block:"center"});el.click()})()`);
  const fill=(selector,value)=>evaluate(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(node=>node.matches("input,select,textarea"));if(!el)throw new Error("Missing control: "+${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}))})()`);
  const navigate=async url=>{await send("Page.navigate",{url});await until(`location.href===${JSON.stringify(url)}&&document.readyState==="complete"`,"navigation");};
  const viewport=width=>send("Emulation.setDeviceMetricsOverride",{width,height:width===375?812:900,deviceScaleFactor:1,mobile:width===375});
  async function screenshot(label) {
    const image=await send("Page.captureScreenshot",{format:"png"});
    await writeFile(`${outputDir}/${label.replaceAll(/[^a-zA-Z0-9-]/g,"-")}.png`,Buffer.from(image.data,"base64"));
  }
  async function inspect(label,lang,width) {
    await evaluate("document.fonts.ready");await delay(40);
    await assertBrandPage(evaluate, `${label} ${lang} ${width}px`);
    const issues=await evaluate(`(()=>{
      const width=document.documentElement.clientWidth,visible=el=>el.getClientRects().length>0;
      const scrollsHorizontally=el=>{
        for(let parent=el.parentElement;parent;parent=parent.parentElement){
          const overflow=getComputedStyle(parent).overflowX;
          if(["auto","scroll"].includes(overflow)&&parent.scrollWidth>parent.clientWidth+1)return true;
        }return false;
      };
      const issues=[...document.querySelectorAll("h1,h2,h3,p,label,button,input,textarea,select,a,summary,.listing-chip")].filter(visible)
        .filter(el=>!el.closest("details:not([open]) .menu-items")).flatMap(el=>{
          const rect=el.getBoundingClientRect();
          const clipped=!["SELECT","INPUT"].includes(el.tagName)&&el.scrollWidth>el.clientWidth+3;
          return ((!scrollsHorizontally(el)&&(rect.left < -1||rect.right>width+1))||clipped)?[{name:el.id||el.name||el.textContent.slice(0,35),left:rect.left,right:rect.right,clipped}]:[];
        });
      if(document.documentElement.scrollWidth>width+1)issues.push({name:"document overflow"});
      for(const group of document.querySelectorAll(".phone-control,header .wrap,.header-actions,.context-actions,.roles,.admin-row-actions")){
        const children=[...group.children].filter(visible);
        for(let i=0;i<children.length;i++)for(let j=i+1;j<children.length;j++){
          const a=children[i].getBoundingClientRect(),b=children[j].getBoundingClientRect();
          if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>2&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2)issues.push({name:"overlap",group:group.className});
        }
        if(group.matches(".phone-control")&&children.length===2){
          const a=children[0].getBoundingClientRect(),b=children[1].getBoundingClientRect();
          if(a.right>b.left+1||Math.abs(a.top-b.top)>1)issues.push({name:"phone prefix must stay on left"});
        }
      }return issues;
    })()`);
    if(issues.length)await screenshot(`${label}-FAIL-${lang}-${width}`);
    assert.deepEqual(issues,[],`${label} ${lang} at ${width}px must fit without clipping/overlap.`);
    if(["en","ar"].includes(lang)&&width===375)await screenshot(`${label}-${lang}-${width}`);
  }
  async function matrix(label) {
    if(process.env.LAUNCH_LAYOUT_LABELS&&!process.env.LAUNCH_LAYOUT_LABELS.split(",").includes(label))return;
    for(const width of [375,1280]){await viewport(width);for(const {code:language} of LANGS){await fill("#lang",language);await inspect(label,language,width);}}
    await viewport(375);await fill("#lang","en");console.log(`PASS 375px + desktop, enabled languages: ${label}`);
  }
  await send("Runtime.enable");await send("Page.enable");await send("Log.enable");await viewport(375);
  return {send,evaluate,until,click,fill,navigate,viewport,inspect,matrix,screenshot,errors,cspErrors,
    async close(){socket.close();child.kill("SIGTERM");await delay(100);await rm(profile,{recursive:true,force:true});}};
}
