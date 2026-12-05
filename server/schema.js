import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  uniqueIndex,
  text,
  timestamp,
  uuid
} from "drizzle-orm/pg-core";

export const accounts = pgTable("accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  phone: text("phone"),
  email: text("email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, table => [
  uniqueIndex("accounts_phone_uidx").on(table.phone),
  uniqueIndex("accounts_email_uidx").on(table.email),
  check("accounts_verified_identity_check", sql`${table.phone} is not null or ${table.email} is not null`),
  check("accounts_email_normalized_check", sql`${table.email} is null or (${table.email} = lower(${table.email}) and char_length(${table.email}) <= 254)`)
]);

export const businesses = pgTable("businesses", {
  id: uuid("id").defaultRandom().primaryKey(),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  phone: text("phone").notNull(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  area: text("area").notNull(),
  about: text("about").notNull(),
  instagram: text("instagram"),
  plan: text("plan").notNull().default("free"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, table => [
  uniqueIndex("businesses_account_uidx").on(table.accountId),
  index("businesses_contact_phone_idx").on(table.phone),
  uniqueIndex("businesses_slug_uidx").on(table.slug),
  check("businesses_phone_check", sql`${table.phone} ~ '^(965[0-9]{8}|91[0-9]{10}|63[0-9]{10}|92[0-9]{10}|20[0-9]{10}|880[0-9]{10}|94[0-9]{9}|977[0-9]{10}|966[0-9]{9}|971[0-9]{9}|973[0-9]{8}|974[0-9]{8}|968[0-9]{8}|962[0-9]{9}|961[0-9]{8}|963[0-9]{9})$'`),
  check("businesses_name_check", sql`char_length(trim(${table.name})) between 2 and 80`),
  check("businesses_area_check", sql`${table.area} in ('Kuwait City','Salmiya','Hawalli','Jabriya','Farwaniya','Jleeb Al-Shuyoukh','Khaitan','Shuwaikh','Sharq','Mirqab','Rumaithiya','Mishref','Fahaheel','Mangaf','Mahboula','Abu Halifa','Jahra','Ahmadi','Other')`),
  check("businesses_about_check", sql`char_length(trim(${table.about})) between 2 and 180`),
  check("businesses_instagram_check", sql`${table.instagram} is null or ${table.instagram} ~ '^[A-Za-z0-9._]{1,30}$'`)
]);

export const ads = pgTable("ads", {
  id: uuid("id").defaultRandom().primaryKey(),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  businessId: uuid("business_id").references(() => businesses.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '30 days'`),
  kind: text("kind").notNull().default("hiring"),
  lang: text("lang").notNull().default("en"),
  category: text("category").notNull(),
  jobTitle: text("job_title").notNull(),
  jobTitleCustom: boolean("job_title_custom").notNull().default(false),
  // Additive compatibility flag: keep the production legacy CHECK unchanged.
  jobTitleManual: boolean("job_title_manual"),
  titleEn: text("title_en"),
  titleAr: text("title_ar"),
  noteEn: text("note_en"),
  noteAr: text("note_ar"),
  title: text("title").notNull(),
  area: text("area").notNull(),
  salary: integer("salary"),
  benefits: text("benefits").array().notNull().default(sql`'{}'::text[]`),
  canTransfer: text("can_transfer"),
  residencyTitle: text("residency_title"),
  description: text("description").notNull(),
  posterName: text("poster_name").notNull(),
  whatsapp: text("whatsapp").notNull(),
  whatsappVerified: boolean("whatsapp_verified").notNull().default(false),
  // Nullable and default-false: existing ads do not acquire consent.
  whatsappOptIn: boolean("whatsapp_opt_in").default(false),
  whatsappOptInAt: timestamp("whatsapp_opt_in_at", { withTimezone: true }),
  age: integer("age"),
  experienceBand: text("experience_band"),
  languagesSpoken: text("languages_spoken").array().notNull().default(sql`'{}'::text[]`),
  featured: boolean("featured").notNull().default(false),
  hidden: boolean("hidden").notNull().default(false)
}, table => [
  index("ads_live_idx").on(table.createdAt).where(sql`${table.hidden} = false`),
  index("ads_kind_idx").on(table.kind, table.createdAt).where(sql`${table.hidden} = false`),
  index("ads_whatsapp_recent_idx").on(table.whatsapp, table.createdAt),
  index("ads_account_idx").on(table.accountId, table.createdAt),
  check("ads_kind_check", sql`${table.kind} in ('hiring','seeking')`),
  check("ads_custom_job_title_check", sql`not ${table.jobTitleCustom} or ((${table.kind} = 'seeking' or ${table.category} = 'other') and char_length(${table.jobTitle}) between 2 and 40)`),
  check("ads_lang_check", sql`${table.lang} in ('en','ar','hi','ur','tl')`),
  check("ads_title_length_check", sql`char_length(${table.title}) between 2 and 70`),
  check("ads_area_length_check", sql`char_length(${table.area}) <= 40`),
  check("ads_salary_check", sql`${table.salary} is null or ${table.salary} between 0 and 5000`),
  check("ads_description_length_by_kind_check", sql`char_length(${table.description}) <= 800 and (${table.kind} = 'seeking' or char_length(${table.description}) >= 10)`),
  check("ads_poster_name_by_kind_check", sql`char_length(${table.posterName}) between 2 and (case when ${table.kind} = 'hiring' then 80 else 60 end)`),
  check("ads_whatsapp_kind_check", sql`${table.whatsapp} ~ '^(965[0-9]{8}|91[0-9]{10}|63[0-9]{10}|92[0-9]{10}|20[0-9]{10}|880[0-9]{10}|94[0-9]{9}|977[0-9]{10}|966[0-9]{9}|971[0-9]{9}|973[0-9]{8}|974[0-9]{8}|968[0-9]{8}|962[0-9]{9}|961[0-9]{8}|963[0-9]{9})$'`),
  check("ads_age_check", sql`${table.age} is null or ${table.age} between 18 and 75`),
  check("ads_business_ownership_check", sql`(${table.kind} = 'hiring' and ${table.businessId} is not null) or (${table.kind} = 'seeking' and ${table.businessId} is null)`),
  check("ads_optional_worker_age_check", sql`${table.kind} = 'seeking' or ${table.age} is null`),
  check("ads_experience_band_check", sql`${table.experienceBand} is null or (${table.kind} = 'seeking' and ${table.experienceBand} in ('0-1','1-3','3-5','5+'))`),
  check("ads_languages_spoken_check", sql`${table.languagesSpoken} <@ array['en','ar','hi','ur','tl','ml','bn','ne','si','ta']::text[] and (${table.kind} = 'seeking' or cardinality(${table.languagesSpoken}) = 0)`),
  check("ads_can_transfer_check", sql`(${table.kind} = 'seeking' and ${table.canTransfer} in ('ready','needs_release','unknown')) or (${table.kind} = 'hiring' and ${table.canTransfer} is null)`),
  check("ads_residency_title_check", sql`${table.residencyTitle} is null or (${table.kind} = 'seeking' and char_length(${table.residencyTitle}) between 2 and 60 and ${table.residencyTitle} !~ '[0-9]{4,}')`),
  check("ads_benefits_check", sql`${table.benefits} <@ array['accommodation','transport','food']::text[] and (${table.kind} = 'hiring' or cardinality(${table.benefits}) = 0)`)
]);

// Fictional openings never need an account, business identity or contact number.
export const sampleJobs = pgTable("sample_jobs", {
  id: text("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '30 days'`),
  category: text("category").notNull(),
  jobTitle: text("job_title").notNull(),
  area: text("area").notNull(),
  salary: integer("salary").notNull(),
  benefits: text("benefits").array().notNull().default(sql`'{}'::text[]`),
  posterName: text("poster_name").notNull(),
  description: text("description").notNull()
}, table => [
  check("sample_jobs_salary_check", sql`${table.salary} between 120 and 350`),
  check("sample_jobs_benefits_check", sql`${table.benefits} <@ array['accommodation','transport','food']::text[]`)
]);

export const reports = pgTable("reports", {
  id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  adId: uuid("ad_id").notNull().references(() => ads.id, { onDelete: "cascade" }),
  reporterHash: text("reporter_hash")
}, table => [
  index("reports_ad_idx").on(table.adId),
  uniqueIndex("reports_unique_reporter_idx").on(table.adId, table.reporterHash)
]);

export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey().default(1),
  requireVerification: boolean("require_verification").notNull().default(false)
}, table => [
  check("app_settings_singleton_check", sql`${table.id} = 1`)
]);

export const employerOtpChallenges = pgTable("employer_otp_challenges", {
  id: uuid("id").defaultRandom().primaryKey(),
  phone: text("phone"),
  email: text("email"),
  method: text("method").notNull().default("phone"),
  accountId: uuid("account_id").references(() => accounts.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true })
}, table => [
  index("employer_otp_phone_created_idx").on(table.phone, table.createdAt),
  index("login_otp_email_created_idx").on(table.email, table.createdAt),
  check("employer_otp_attempts_check", sql`${table.attempts} between 0 and 5`),
  check("login_otp_method_identifier_check", sql`(${table.method} = 'phone' and ${table.phone} is not null and ${table.email} is null) or (${table.method} = 'email' and ${table.email} is not null and ${table.phone} is null)`)
]);

export const employerOtpSendEvents = pgTable("employer_otp_send_events", {
  id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
  phoneHash: text("phone_hash").notNull(),
  ipHash: text("ip_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, table => [
  index("employer_otp_send_phone_idx").on(table.phoneHash, table.createdAt),
  index("employer_otp_send_ip_idx").on(table.ipHash, table.createdAt)
]);

export const employerSessions = pgTable("employer_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  phone: text("phone"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull()
}, table => [
  index("employer_sessions_phone_idx").on(table.phone),
  index("sessions_account_idx").on(table.accountId),
  index("employer_sessions_expires_idx").on(table.expiresAt)
]);

export const blockedIdentities = pgTable("blocked_identities", {
  id: uuid("id").defaultRandom().primaryKey(),
  kind: text("kind").notNull(),
  identityHash: text("identity_hash").notNull(),
  label: text("label").notNull(),
  createdBy: uuid("created_by").references(() => accounts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, table => [
  uniqueIndex("blocked_identity_hash_uidx").on(table.identityHash),
  check("blocked_identity_kind_check", sql`${table.kind} in ('phone','email')`)
]);

export const adStats = pgTable("ad_stats", {
  adId: uuid("ad_id").primaryKey().references(() => ads.id, { onDelete: "cascade" }),
  views: integer("views").notNull().default(0),
  contactTaps: integer("contact_taps").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, table => [
  check("ad_stats_nonnegative_check", sql`${table.views} >= 0 and ${table.contactTaps} >= 0`)
]);

// Additive, private metadata ledger. Never store raw messages or phone numbers.
export const whatsappEvents = pgTable("whatsapp_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  dedupKey: text("dedup_key").notNull(),
  messageKey: text("message_key").notNull(),
  contactKey: text("contact_key").notNull(),
  phoneKey: text("phone_key").notNull(),
  kind: text("kind").notNull(),
  status: text("status"),
  messageType: text("message_type"),
  eventAt: timestamp("event_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow()
}, table => [
  uniqueIndex("whatsapp_events_dedup_uidx").on(table.dedupKey),
  index("whatsapp_events_message_idx").on(table.messageKey, table.phoneKey),
  index("whatsapp_events_contact_idx").on(table.contactKey, table.phoneKey, table.eventAt),
  index("whatsapp_events_received_idx").on(table.receivedAt),
  check("whatsapp_events_kind_check", sql`${table.kind} in ('incoming','status')`),
  check("whatsapp_events_status_required_check", sql`${table.kind} <> 'status' or ${table.status} is not null`),
  check("whatsapp_events_status_check", sql`(${table.kind}='incoming' and ${table.status} is null) or (${table.kind}='status' and ${table.status} in ('sent','delivered','read','failed'))`)
]);

// Private archive plus a durable Slack notification queue. No public API.
// Keep whatsapp_events and all existing data intact.
export const whatsappMessages = pgTable("whatsapp_messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  direction: text("direction").notNull(),
  waId: text("wa_id").notNull(),
  messageId: text("message_id"),
  type: text("type").notNull(),
  text: text("text"),
  status: text("status").notNull(),
  raw: jsonb("raw").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  eventKey: text("event_key").notNull(),
  slackAlertState: text("slack_alert_state"),
  slackAttempts: integer("slack_attempts").notNull().default(0),
  slackNextAttemptAt: timestamp("slack_next_attempt_at", { withTimezone: true }),
  slackClaimedAt: timestamp("slack_claimed_at", { withTimezone: true }),
  slackSentAt: timestamp("slack_sent_at", { withTimezone: true })
}, table => [
  uniqueIndex("whatsapp_messages_event_uidx").on(table.eventKey),
  index("whatsapp_messages_provider_idx").on(table.messageId),
  index("whatsapp_messages_slack_idx").on(table.slackAlertState, table.slackNextAttemptAt),
  check("whatsapp_messages_direction_check", sql`${table.direction} in ('in','out')`),
  check("whatsapp_messages_slack_check", sql`${table.slackAlertState} is null or ${table.slackAlertState} in ('pending','sending','sent','failed')`)
]);

// Private, additive-only agent state. Existing ads/accounts are not modified.
export const whatsappAgentChats = pgTable("whatsapp_agent_chats", {
  chatKey: text("chat_key").primaryKey(),
  waId: text("wa_id").notNull(),
  businessNumber: text("business_number").notNull(),
  classification: text("classification"),
  language: text("language").notNull().default("en"),
  stopped: boolean("stopped").notNull().default(false),
  unclearCount: integer("unclear_count").default(0),
  languageOnboarding: jsonb("language_onboarding"),
  pausedUntil: timestamp("paused_until", {withTimezone:true}),
  pauseSourceId: uuid("pause_source_id"),
  updatedAt: timestamp("updated_at", {withTimezone:true}).notNull().defaultNow()
}, table=>[uniqueIndex("whatsapp_agent_chats_identity_uidx").on(table.businessNumber,table.waId)]);

export const whatsappAgentJobs = pgTable("whatsapp_agent_jobs", {
  inboundId: uuid("inbound_id").primaryKey(),
  chatKey: text("chat_key").notNull(),
  status: text("status").notNull().default("pending"),
  reason: text("reason"),
  claimToken: uuid("claim_token"),
  claimedAt: timestamp("claimed_at", {withTimezone:true}),
  createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", {withTimezone:true})
}, table=>[
  foreignKey({name:"whatsapp_agent_jobs_inbound_id_fkey",columns:[table.inboundId],foreignColumns:[whatsappMessages.id]}).onDelete("cascade"),
  index("whatsapp_agent_jobs_pending_idx").on(table.status,table.createdAt),
  uniqueIndex("whatsapp_agent_jobs_chat_processing_uidx").on(table.chatKey).where(sql`${table.status}='processing'`)
]);

export const employerRequests = pgTable("employer_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  sourceMessageId: uuid("source_message_id").notNull(),
  chatKey: text("chat_key").notNull(),
  waId: text("wa_id").notNull(),
  language: text("language").notNull(),
  role: text("role"),
  category: text("category"),
  area: text("area"),
  salaryMin: integer("salary_min"),
  salaryMax: integer("salary_max"),
  salaryRangeText: text("salary_range_text"),
  startDate: text("start_date"),
  nationalityVisaNeeds: text("nationality_visa_needs"),
  companyName: text("company_name"),
  status: text("status"),
  createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow()
}, table=>[
  foreignKey({name:"employer_requests_source_message_id_fkey",columns:[table.sourceMessageId],foreignColumns:[whatsappMessages.id]}).onDelete("cascade"),
  uniqueIndex("employer_requests_source_uidx").on(table.sourceMessageId),
  index("employer_requests_chat_idx").on(table.chatKey,table.createdAt)
]);

export const whatsappAgentDailyUsage = pgTable("whatsapp_agent_daily_usage", {
  usageDay: text("usage_day").primaryKey(),
  calls: integer("calls").notNull().default(0),
  updatedAt: timestamp("updated_at", {withTimezone:true}).notNull().defaultNow()
});
