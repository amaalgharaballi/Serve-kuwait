import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  uniqueIndex,
  text,
  timestamp,
  uuid
} from "drizzle-orm/pg-core";

export const businesses = pgTable("businesses", {
  id: uuid("id").defaultRandom().primaryKey(),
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
  uniqueIndex("businesses_phone_uidx").on(table.phone),
  uniqueIndex("businesses_slug_uidx").on(table.slug),
  check("businesses_phone_check", sql`${table.phone} ~ '^(965[0-9]{8}|91[0-9]{10}|63[0-9]{10}|92[0-9]{10}|20[0-9]{10}|880[0-9]{10}|94[0-9]{9}|977[0-9]{10}|966[0-9]{9}|971[0-9]{9}|973[0-9]{8}|974[0-9]{8}|968[0-9]{8}|962[0-9]{9}|961[0-9]{8}|963[0-9]{9})$'`),
  check("businesses_name_check", sql`char_length(trim(${table.name})) between 2 and 80`),
  check("businesses_area_check", sql`${table.area} in ('Kuwait City','Salmiya','Hawalli','Jabriya','Farwaniya','Jleeb Al-Shuyoukh','Khaitan','Shuwaikh','Sharq','Mirqab','Rumaithiya','Mishref','Fahaheel','Mangaf','Mahboula','Abu Halifa','Jahra','Ahmadi','Other')`),
  check("businesses_about_check", sql`char_length(trim(${table.about})) between 2 and 180`),
  check("businesses_instagram_check", sql`${table.instagram} is null or ${table.instagram} ~ '^[A-Za-z0-9._]{1,30}$'`)
]);

export const ads = pgTable("ads", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").references(() => businesses.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '30 days'`),
  kind: text("kind").notNull().default("hiring"),
  lang: text("lang").notNull().default("en"),
  category: text("category").notNull(),
  jobTitle: text("job_title").notNull(),
  title: text("title").notNull(),
  area: text("area").notNull(),
  salary: integer("salary"),
  benefits: text("benefits").array().notNull().default(sql`'{}'::text[]`),
  canTransfer: text("can_transfer"),
  residencyTitle: text("residency_title"),
  description: text("description").notNull(),
  posterName: text("poster_name").notNull(),
  whatsapp: text("whatsapp").notNull(),
  age: integer("age"),
  deleteToken: uuid("delete_token").notNull().defaultRandom(),
  verifyCode: text("verify_code"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  featured: boolean("featured").notNull().default(false),
  hidden: boolean("hidden").notNull().default(false)
}, table => [
  index("ads_live_idx").on(table.createdAt).where(sql`${table.hidden} = false`),
  index("ads_kind_idx").on(table.kind, table.createdAt).where(sql`${table.hidden} = false`),
  index("ads_whatsapp_recent_idx").on(table.whatsapp, table.createdAt),
  check("ads_kind_check", sql`${table.kind} in ('hiring','seeking')`),
  check("ads_lang_check", sql`${table.lang} in ('en','ar','hi','ur','tl')`),
  check("ads_title_length_check", sql`char_length(${table.title}) between 2 and 70`),
  check("ads_area_length_check", sql`char_length(${table.area}) <= 40`),
  check("ads_salary_check", sql`${table.salary} is null or ${table.salary} between 0 and 5000`),
  check("ads_description_length_check", sql`char_length(${table.description}) between 10 and 800`),
  check("ads_poster_name_length_check", sql`char_length(${table.posterName}) between 2 and 60`),
  check("ads_whatsapp_kind_check", sql`${table.whatsapp} ~ '^(965[0-9]{8}|91[0-9]{10}|63[0-9]{10}|92[0-9]{10}|20[0-9]{10}|880[0-9]{10}|94[0-9]{9}|977[0-9]{10}|966[0-9]{9}|971[0-9]{9}|973[0-9]{8}|974[0-9]{8}|968[0-9]{8}|962[0-9]{9}|961[0-9]{8}|963[0-9]{9})$'`),
  check("ads_age_check", sql`${table.age} is null or ${table.age} between 18 and 75`),
  check("ads_verify_code_check", sql`${table.verifyCode} is null or ${table.verifyCode} ~ '^[0-9]{6}$'`),
  check("ads_business_ownership_check", sql`(${table.kind} = 'hiring' and ${table.businessId} is not null) or (${table.kind} = 'seeking' and ${table.businessId} is null)`),
  check("ads_age_by_kind_check", sql`(${table.kind} = 'seeking' and ${table.age} is not null) or (${table.kind} = 'hiring' and ${table.age} is null)`),
  check("ads_can_transfer_check", sql`(${table.kind} = 'seeking' and ${table.canTransfer} in ('ready','needs_release','unknown')) or (${table.kind} = 'hiring' and ${table.canTransfer} is null)`),
  check("ads_residency_title_check", sql`${table.residencyTitle} is null or (${table.kind} = 'seeking' and char_length(${table.residencyTitle}) between 2 and 60 and ${table.residencyTitle} !~ '[0-9]{4,}')`),
  check("ads_benefits_check", sql`${table.benefits} <@ array['accommodation','transport','food']::text[] and (${table.kind} = 'hiring' or cardinality(${table.benefits}) = 0)`)
]);

export const reports = pgTable("reports", {
  id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  adId: uuid("ad_id").notNull().references(() => ads.id, { onDelete: "cascade" })
}, table => [
  index("reports_ad_idx").on(table.adId)
]);

export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey().default(1),
  requireVerification: boolean("require_verification").notNull().default(false)
}, table => [
  check("app_settings_singleton_check", sql`${table.id} = 1`)
]);

export const waInbox = pgTable("wa_inbox", {
  wamid: text("wamid").primaryKey(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  fromPhone: text("from_phone").notNull(),
  body: text("body"),
  handled: text("handled")
});

export const employerOtpChallenges = pgTable("employer_otp_challenges", {
  id: uuid("id").defaultRandom().primaryKey(),
  phone: text("phone").notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true })
}, table => [
  index("employer_otp_phone_created_idx").on(table.phone, table.createdAt),
  check("employer_otp_attempts_check", sql`${table.attempts} between 0 and 5`)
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
  phone: text("phone").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull()
}, table => [
  index("employer_sessions_phone_idx").on(table.phone),
  index("employer_sessions_expires_idx").on(table.expiresAt)
]);

export const adStats = pgTable("ad_stats", {
  adId: uuid("ad_id").primaryKey().references(() => ads.id, { onDelete: "cascade" }),
  views: integer("views").notNull().default(0),
  contactTaps: integer("contact_taps").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, table => [
  check("ad_stats_nonnegative_check", sql`${table.views} >= 0 and ${table.contactTaps} >= 0`)
]);
