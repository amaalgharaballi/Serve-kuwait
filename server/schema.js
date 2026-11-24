import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid
} from "drizzle-orm/pg-core";

export const ads = pgTable("ads", {
  id: uuid("id").defaultRandom().primaryKey(),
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
  check("ads_whatsapp_check", sql`${table.whatsapp} ~ '^[4569][0-9]{7}$'`),
  check("ads_age_check", sql`${table.age} is null or ${table.age} between 18 and 75`),
  check("ads_verify_code_check", sql`${table.verifyCode} is null or ${table.verifyCode} ~ '^[0-9]{6}$'`),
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
