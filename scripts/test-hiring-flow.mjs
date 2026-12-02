// Real HTTP/session/browser journey against a private development process.
// Delivery providers are disabled; only the documented development code is used.
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { launchBrowser, unusedPort } from "./test-browser.mjs";
import { STRINGS } from "../public/i18n.js";

const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
assert.match(process.env.REPLIT_DEV_DATABASE_OID||"",/^\d+$/,"Confirm the development database before running this test.");
assert.equal((await pool.query("select oid::text from pg_database where datname=current_database()")).rows[0].oid,process.env.REPLIT_DEV_DATABASE_OID);
const marker=`hiring-audit-${randomUUID().slice(0,8)}`,emails=[`${marker}-worker@example.invalid`,...["en","ar"].map(lang=>`${marker}-${lang}@example.invalid`)];
const origin=`http://localhost:${await unusedPort()}`;
const server=spawn(process.execPath,["server/index.js"],{env:{
  ...process.env,PORT:new URL(origin).port,NODE_ENV:"development",REPLIT_DEPLOYMENT:"",
  SESSION_SECRET:randomUUID(),DEV_FIXED_OTP:"on",WHATSAPP_LOGIN_ENABLED:"false",
  WHATSAPP_TOKEN:"",WHATSAPP_PHONE_NUMBER_ID:"",RESEND_API_KEY:"",resend_api_key:"",EMAIL_FROM:"",ADMIN_IDS:""
},stdio:"ignore"});
let browser;
try{
  let ready=false;
  for(let i=0;i<150;i++){
    if(server.exitCode!==null)throw new Error("Isolated hiring test server exited.");
    try{if((await fetch(`${origin}/health`)).ok){ready=true;break;}}catch{}
    await delay(50);
  }
  assert.ok(ready,"Isolated server must start.");
  const config=await fetch(`${origin}/api/account/me`).then(response=>response.json());
  assert.equal(config.devFixedEmailOtp,true,"Never send real test email.");
  assert.equal(config.whatsappLoginEnabled,false);
  const workerAccount=(await pool.query("insert into accounts(email) values($1) returning id",[emails[0]])).rows[0].id;
  const workerId=(await pool.query(`insert into ads(account_id,kind,category,job_title,title,area,salary,description,note_en,poster_name,whatsapp)
    values($1,'seeking','cafe','Barista','Barista','Mangaf',170,$2,$2,$3,$4) returning id`,
    [workerAccount,"Experienced worker available for cafe work.",`${marker} Worker`,`9651${randomInt(1_000_000,9_999_999)}`])).rows[0].id;
  browser=await launchBrowser("generated-artifacts/hiring-audit");
  const {evaluate,fill,click,until,navigate,send,viewport,inspect}=browser;
  const api=async(path,method="GET",body)=>evaluate(`import("/api.js?v=launch-2").then(module=>module.requestApi(${JSON.stringify(path)},${JSON.stringify(method)},${JSON.stringify(body)}))`);
  async function layout(label,lang){
    for(const width of [375,390,1280]){await viewport(width);await inspect(label,lang,width);}
    await viewport(375);
  }
  async function bilingual(prefix,english,arabic,lang){
    const name=prefix==="title"?"job_other":"description";
    await fill(`[name=${name}]`,lang==="ar"?arabic:english);
    const other=`#${name}-translation`;
    if(!await evaluate(`Boolean(document.querySelector(${JSON.stringify(other)})?.getClientRects().length)`))
      await click(`label:has([name=${name}]) + .bilingual-add`);
    await fill(other,lang==="ar"?english:arabic);
  }
  for(const [index,lang] of ["en","ar"].entries()){
    await send("Network.clearBrowserCookies");
    await navigate(`${origin}/?lang=${lang}`);
    await until('document.querySelector("#list .ad")',"listing loaded");
    await click("#postBtn");
    await until('document.querySelector("[data-employer-form=identity]")?.getClientRects().length',"email sign-in");
    await fill("[data-employer-form=identity] [name=email]",emails[index+1]);
    await click("[data-employer-form=identity] [type=submit]");
    await until('document.querySelector("[data-employer-form=code]")',"requested email code");
    await fill("[name=code]","000000");
    await click("[data-employer-form=code] [type=submit]");
    await until('document.querySelector("[data-employer-form=profile]")',"required business profile");
    await fill("[data-employer-form=profile] [name=name]",`${marker} ${lang} Cafe`);
    await fill("[data-employer-form=profile] [name=area]","Salmiya");
    await fill("[data-employer-form=profile] [name=about]","A local cafe business in Kuwait.");
    await fill("[data-employer-form=profile] [name=whatsapp_number]",`1${randomInt(1_000_000,9_999_999)}`);
    await click("[data-employer-form=profile] [type=submit]");
    await until('!document.querySelector("#post").hidden&&!document.querySelector("#form").hidden',"employer job form");
    assert.equal(await evaluate('document.querySelector("#form").elements.area.value'),"Salmiya");
    assert.equal(await evaluate('document.querySelector("#legacyWorkerSection").getClientRects().length'),0,"No empty worker section in hiring.");
    assert.equal(await evaluate('document.querySelectorAll("#hiringBusinessSummary input,#hiringBusinessSummary select,.phone-control-static").length'),0);
    const identity=await evaluate('document.querySelector("#hiringBusinessSummary").textContent');
    assert.ok(identity.includes(lang==="ar"?"تنشر باسم:":"Posting as:"));
    assert.ok(identity.includes(`${marker} ${lang} Cafe`));
    await click(".hiring-summary-edit");
    await until('!document.querySelector("#myBusiness").hidden',"business summary links to full account screen");
    assert.equal(await evaluate('document.querySelector("#employerDialog").open'),false);
    await click("#myBusiness [data-employer-action=post]");
    await until('!document.querySelector("#post").hidden',"return to posting");

    await click("#submitBtn");
    const invalid=await evaluate('[...document.querySelectorAll("#form .field-error")].map(node=>node.textContent)');
    assert.ok(invalid.length>=5,`Show all missing fields, not just the first: ${invalid.length}`);
    assert.equal(await evaluate('document.activeElement.closest("#hiringCategoryChoices")?.id'),"hiringCategoryChoices");
    assert.ok(invalid.every(text=>lang==="ar"?/\p{Script=Arabic}/u.test(text)&&!text.includes("Please"):text.startsWith("Please")));
    await layout("all-errors",lang);
    const otherLang=lang==="ar"?"en":"ar";
    await fill("#lang",otherLang);
    assert.ok((await evaluate('[...document.querySelectorAll("#form .field-error")].map(node=>node.textContent)')).every(text=>otherLang==="ar"?/\p{Script=Arabic}/u.test(text):text.startsWith("Please")),"Existing errors switch languages too.");
    await fill("#lang",lang);
    const rejected=await evaluate(`import("/api.js?v=launch-2").then(async module=>{try{await module.requestApi("/api/ads","POST",{
      kind:"hiring",lang:${JSON.stringify(lang)},category:"",job_title:"",description:"",salary:-1,area:"Invalid branch",no_fees:false,validation_mode:"all"
    });return null;}catch(error){return error.details;}})`);
    for(const field of ["category","job_title","salary","area","description","no_fees"])
      assert.ok(rejected.errors.some(issue=>issue.field===field),`Server identifies ${field}.`);
    console.log(`PASS ${lang}: real email-code sign-in, required profile, read-only summary, complete translated client/server validation.`);

    for(const custom of [false,true]){
      if(custom){await click("#myBusiness [data-employer-action=post]");await until('!document.querySelector("#post").hidden',"new custom job");}
      await click(`[data-hiring-category="${custom?"kitchen":"cafe"}"]`);
      await click(`[data-hiring-job="${custom?"__custom_job_title__":"Barista"}"]`);
      if(custom)await bilingual("title","Food prep supervisor","مشرف تحضير الطعام",lang);
      await fill("[name=area]","Hawalli");
      await fill("[name=salary_h]",custom?"320":"250");
      await bilingual("note","We are hiring experienced staff for our local cafe.","نبحث عن موظفين ذوي خبرة للعمل في مقهى محلي.",lang);
      await click("[name=b_accommodation]");await click("[name=b_transport]");
      await click("[name=isBusiness]");await click("[name=noFees]");
      const benefits=await evaluate('document.querySelector("#benefitBoxes").textContent');
      for(const benefit of ["accommodation","transport","food"])assert.ok(benefits.includes(STRINGS[lang].benefits[benefit]));
      const acknowledgements=await evaluate('document.querySelector("#checksHiring").textContent');
      assert.ok(acknowledgements.includes(STRINGS.en.cNoFees)&&acknowledgements.includes(STRINGS.ar.cNoFees));
      assert.equal(await evaluate('getComputedStyle(document.querySelector("#form .form-actions")).position'),"static","Publish/Cancel must not cover fields.");
      await layout(custom?"custom-job-form":"preset-job-form",lang);
      await click("#submitBtn");
      await until('!document.querySelector("#done").hidden',"job published");
      let own=(await api("/api/employer/ads")).ads.filter(ad=>ad.kind==="hiring");
      assert.equal(own.length,1);
      let ad=own[0];const id=ad.id,link=`/a/${id}`;
      assert.equal(ad.category,custom?"kitchen":"cafe");assert.equal(ad.job_title_custom,custom);
      const stored=(await pool.query("select job_title_custom,job_title_manual from ads where id=$1",[id])).rows[0];
      assert.equal(stored.job_title_custom,false,"Hiring titles must satisfy the unchanged production legacy CHECK.");
      assert.equal(stored.job_title_manual,custom,"The additive flag preserves custom titles without migrating old rows.");
      assert.equal(ad.area,"Hawalli");assert.equal(ad.salary,custom?320:250);
      assert.deepEqual([...ad.benefits].sort(),["accommodation","transport"]);
      if(custom){assert.equal(ad.title_en,"Food prep supervisor");assert.equal(ad.title_ar,"مشرف تحضير الطعام");}
      for(const displayLang of ["en","ar"]){
        await navigate(`${origin}/?tab=jobs&lang=${displayLang}`);
        await until(`document.getElementById("ad-${id}")`,"created job in Jobs");
        assert.equal(await evaluate(`Boolean(document.getElementById("ad-${workerId}"))`),false);
        const card=await evaluate(`document.getElementById("ad-${id}").textContent`);
        const title=custom?(displayLang==="ar"?"مشرف تحضير الطعام":"Food prep supervisor"):(STRINGS[displayLang].jobs.Barista||"Barista");
        assert.ok(card.includes(title));assert.ok(card.includes(STRINGS[displayLang].areas.Hawalli||"Hawalli"));
        assert.ok(card.includes(String(custom?320:250)));
        const countText=await evaluate('document.querySelector("#count").textContent');
        const count=Number(countText.replace(/[٠-٩]/g,digit=>"٠١٢٣٤٥٦٧٨٩".indexOf(digit)).match(/\d+/)?.[0]);
        assert.equal(count,await evaluate('document.querySelectorAll("#list>.ad").length'),"Jobs count matches filtered cards.");
        const page=await fetch(`${origin}${link}?lang=${displayLang}`).then(response=>response.text());
        assert.ok(page.includes(title));assert.ok(page.includes(STRINGS[displayLang].areas.Hawalli||"Hawalli"));
        for(const benefit of ["accommodation","transport"])assert.ok(page.includes(STRINGS[displayLang].benefits[benefit]));
        await navigate(`${origin}/?tab=workers&lang=${displayLang}`);
        await until(`document.getElementById("ad-${workerId}")`,"Workers fixture visible");
        assert.equal(await evaluate(`Boolean(document.getElementById("ad-${id}"))`),false,"Jobs never appear in Workers.");
      }
      await fill("#lang",lang);
      await click("#accountBtn");
      await until(`!document.querySelector("#myBusiness").hidden&&document.querySelector('#myBusiness [data-employer-action="edit"][data-ad-id="${id}"]')?.getClientRects().length`,"manage created job");
      await click(`#myBusiness [data-employer-action="edit"][data-ad-id="${id}"]`);
      await until('!document.querySelector("#post").hidden',"edit existing job");
      assert.equal(await evaluate('document.querySelector("#form").elements.area.value'),"Hawalli","Editing retains the branch, not business area.");
      if(custom){
        assert.equal(await evaluate('document.querySelector("#form").elements.job_title.value'),"__custom_job_title__");
        await bilingual("title","Food preparation lead","مشرف تجهيز الطعام",lang);
      }else{
        await click('[data-hiring-category="kitchen"]');await click('[data-hiring-job="Kitchen supervisor"]');
      }
      await fill("[name=area]","");
      await fill("[name=salary_h]","");
      await bilingual("note","Updated opening for our kitchen team with training provided.","فرصة عمل محدثة ضمن فريق مطبخ في الكويت مع توفير التدريب.",lang);
      await layout(custom?"edit-custom-job":"edit-preset-job",lang);
      await click("#submitBtn");await until('!document.querySelector("#done").hidden',"edited in place");
      own=(await api("/api/employer/ads")).ads.filter(row=>row.kind==="hiring");
      assert.equal(own.length,1);ad=own[0];assert.equal(ad.id,id,"Editing must preserve the ad link.");
      assert.equal(ad.area,"Salmiya","Blank optional branch falls back to business area.");
      assert.equal(ad.salary,null,"Salary is optional.");
      assert.equal(ad.job_title_custom,custom);assert.equal(ad.job_title,custom?(lang==="ar"?"مشرف تجهيز الطعام":"Food preparation lead"):"Kitchen supervisor");
      for(const displayLang of ["en","ar"]){
        const page=await fetch(`${origin}${link}?lang=${displayLang}`).then(response=>response.text());
        assert.ok(page.includes(custom?(displayLang==="ar"?"مشرف تجهيز الطعام":"Food preparation lead"):(STRINGS[displayLang].jobs["Kitchen supervisor"]||"Kitchen supervisor")));
        assert.ok(page.includes(displayLang==="ar"?"الراتب غير محدد":"Salary not specified"),"Optional salary label is localized.");
      }
      await click("#accountBtn");await until(`!document.querySelector("#myBusiness").hidden&&document.querySelector('#myBusiness [data-employer-action="remove"][data-ad-id="${id}"]')?.getClientRects().length`,"remove edited job");
      await click(`#myBusiness [data-employer-action="remove"][data-ad-id="${id}"]`);
      await until('document.querySelector("#confirmActionDialog")?.open',"in-page remove confirmation");
      await click("#confirmActionDialog [data-confirm=accept]");
      await until(`!document.querySelector('#myBusiness [data-employer-action="remove"][data-ad-id="${id}"]')`,"job removed");
      assert.equal((await fetch(`${origin}${link}`)).status,404);
      console.log(`PASS ${lang} ${custom?"custom bilingual":"preset"}: post → Jobs-only EN/AR title/branch/salary/benefits → same-link edit → remove; 375/390/1280px.`);
    }
  }
  assert.deepEqual(browser.errors,[],"No browser exceptions.");assert.deepEqual(browser.cspErrors,[],"No CSP violations.");
  console.log("PASS full employer hiring audit.");
}finally{
  await browser?.close();server.kill("SIGTERM");
  await pool.query("delete from accounts where email=any($1::text[])",[emails]);
  await pool.end();
}
