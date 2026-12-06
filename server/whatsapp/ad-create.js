// Worker-ad creation from the WhatsApp chat. The sender's WhatsApp number is a
// verified identity (the message provably came from it — the same ownership
// proof as the site's WhatsApp OTP login), so the ad is created under an
// account keyed to that number: the worker can later sign in on the site with
// the same number and edit, renew or remove the ad. Validation is the site's
// own validateAd; contact details never come from the model, only from the
// chat's sender id.
import { randomUUID } from "node:crypto";
import { validateAd } from "../ad-validation.js";
import { legacyCustomTitleFlag } from "../ad-columns.js";
import { normalizeInternationalPhone } from "../../public/phone.js";
import { alertMatchingOpenRequests } from "./sourcing.js";
import { plainText } from "./agent-policy.js";

const FIELD_NOTES={
  poster_name:"poster_name must be the worker's name, 2-60 characters",
  job_title:"job_title must be one of the approved titles for the category, or set category to \"other\" with a short custom title",
  job_other:"custom job title must be 2-40 characters, a real service job, no long numbers",
  category:"category must be an approved category key or \"other\"",
  area:"area must be one of the approved Kuwait areas, or null",
  salary:"asking_salary must be a whole number of KD between 0 and 5000, or null",
  age:"age must be between 18 and 75, or null",
  experience_band:"experience_band must be one of 0-1, 1-3, 3-5, 5+ or null",
  languages_spoken:"languages_spoken must use the approved language codes",
  can_transfer:"can_transfer must be ready, needs_release or unknown",
  description:"description must be at most 800 characters, no fees, no 12-digit ID numbers",
  in_kuwait:"only workers currently in Kuwait can post; confirm they are in Kuwait first",
  whatsapp:"contact number unavailable for this chat"
};

function toValidationInput(fields,{phone,lang}) {
  const input={
    kind:"seeking",
    lang:lang==="ar"?"ar":"en",
    category:typeof fields.category==="string"?fields.category:"",
    job_title:typeof fields.job_title==="string"?fields.job_title.trim():"",
    area:typeof fields.area==="string" && fields.area.trim()?fields.area.trim():"",
    salary:fields.asking_salary==null?null:fields.asking_salary,
    benefits:[],
    can_transfer:["ready","needs_release","unknown"].includes(fields.can_transfer)?fields.can_transfer:"unknown",
    description:typeof fields.description==="string"?plainText(fields.description,800,false):"",
    poster_name:typeof fields.poster_name==="string"?plainText(fields.poster_name,60,false):"",
    whatsapp:phone,
    age:fields.age==null?null:fields.age,
    experience_band:typeof fields.experience_band==="string" && fields.experience_band?fields.experience_band:null,
    languages_spoken:Array.isArray(fields.languages_spoken)?fields.languages_spoken:[],
    in_kuwait:fields.in_kuwait===true,
    // Publishing is confirmed in this WhatsApp chat, which doubles as consent
    // for the 30-day check-in message to this same number.
    whatsapp_opt_in:true
  };
  if(input.category==="other"){
    if(typeof fields.title_en==="string" && fields.title_en.trim())input.title_en=plainText(fields.title_en,40,false);
    if(typeof fields.title_ar==="string" && fields.title_ar.trim())input.title_ar=plainText(fields.title_ar,40,false);
  }
  return input;
}

function preview(ad,lang) {
  return {
    name:ad.poster_name,job:ad.title,category:ad.category,
    area:ad.area || null,
    asking_salary:ad.salary==null?null:`${ad.salary} KD`,
    experience:ad.experience_band || null,
    languages:ad.languages_spoken.length?ad.languages_spoken:null,
    visa:ad.can_transfer,
    about:ad.description || null,
    age:ad.age || null,
    runs_for:"30 days, free, renewable",
    will_publish_at:`https://servekuwait.com (public listing, contact number shown only to signed-in businesses)`,
    language:lang
  };
}

export async function createWorkerAd(pool,{fields={},phone,lang="en",now=()=>new Date()}) {
  const contact=normalizeInternationalPhone(phone);
  if(!contact)return {error:"invalid_contact",note:FIELD_NOTES.whatsapp};
  const live=(await pool.query(`select id,title,expires_at from ads
    where whatsapp=$1 and kind='seeking' and hidden=false and expires_at>$2
    order by created_at desc limit 1`,[contact,now()])).rows[0];
  if(live && fields.confirmed!==true)
    return {existing_ad:true,title:live.title,
      link:`https://servekuwait.com/a/${live.id}?lang=${lang}`,
      note:"This number already has a live ad. Offer to keep it (they can edit or renew from their account) rather than posting a duplicate; only create a second ad if they clearly want a different one."};
  const validated=validateAd(toValidationInput(fields,{phone:contact,lang}));
  if(validated.error)
    return {error:"invalid_field",field:validated.field,
      note:FIELD_NOTES[validated.field] || "This field is invalid; fix it or leave it out."};
  if(fields.confirmed!==true)
    return {ok:true,preview:preview(validated.ad,lang),
      note:"Not published yet. Show the worker exactly these details in chat as one short summary, mention it's free for 30 days and that we'll check in on this number when it expires, and ask for a clear yes before calling create_worker_ad again with confirmed=true."};
  const client=await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1))",[validated.ad.whatsapp]);
    const recent=await client.query(
      "select count(*)::int as count from ads where whatsapp=$1 and created_at > now() - interval '24 hours'",
      [validated.ad.whatsapp]);
    if(recent.rows[0].count>=3){
      await client.query("rollback");
      return {error:"rate_limit",note:"This number already posted the maximum ads for today. Ask them to try again tomorrow."};
    }
    // Same upsert the site's verified OTP login uses: the WhatsApp sender id is
    // an equally verified proof of number ownership.
    const account=(await client.query(`insert into accounts (phone) values ($1)
      on conflict (phone) do update set updated_at = now() returning id`,[contact])).rows[0];
    const id=randomUUID();
    const a=validated.ad;
    await client.query(`insert into ads
      (id, business_id, kind, lang, category, job_title, title, area, salary, benefits, can_transfer,
       residency_title, description, poster_name, whatsapp, age, account_id, whatsapp_verified,
       experience_band, languages_spoken, job_title_custom,title_en,title_ar,note_en,note_ar,job_title_manual,whatsapp_opt_in,whatsapp_opt_in_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
    [id,null,a.kind,a.lang,a.category,a.job_title,a.title,a.area,a.salary,a.benefits,a.can_transfer,
      a.residency_title,a.description,a.poster_name,a.whatsapp,a.age,account.id,true,
      a.experience_band,a.languages_spoken,legacyCustomTitleFlag(a),
      a.title_en,a.title_ar,a.note_en,a.note_ar,a.job_title_custom,a.whatsapp_opt_in,now()]);
    await client.query("commit");
    setImmediate(()=>alertMatchingOpenRequests(pool,{...a,id})
      .catch(()=>console.error("Open-request match check failed")));
    return {published:true,id,title:a.title,area:a.area || null,
      link:`https://servekuwait.com/a/${id}?lang=${lang}`,
      note:"Published. Send the link, say it runs 30 days free, and that they can edit or remove it any time by signing in on the site with this WhatsApp number."};
  } catch(error) {
    await client.query("rollback").catch(()=>{});
    if(error.code==="23505")return {error:"duplicate",note:"An identical ad already exists."};
    throw error;
  } finally {client.release();}
}
