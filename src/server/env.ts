import "server-only";
import { z } from "zod";

const blank = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  APP_URL: z.string().default("http://localhost:3000"), // the customer site, e.g. https://thedukaanexpress.com
  PARTNER_URL: blank, // the partner site (staff login, shop / dealer / admin panels), e.g. https://partner.thedukaanexpress.com
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  FIELD_ENCRYPTION_KEY: blank, // optional; bank account numbers are encrypted with a key derived from this (or JWT_SECRET)

  CASHFREE_APP_ID: blank,
  CASHFREE_SECRET_KEY: blank,
  CASHFREE_ENV: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.enum(["sandbox", "production"]).default("sandbox")),

  GOOGLE_MAPS_API_KEY: blank,
  ORS_API_KEY: blank, // OpenRouteService (free plan) for road distances; optional

  FCM_PROJECT_ID: blank,
  FCM_CLIENT_EMAIL: blank,
  FCM_PRIVATE_KEY: blank,

  SMS_PROVIDER: blank,
  SMS_API_KEY: blank,
  SMS_SENDER_ID: blank,
  SMS_TEMPLATE_ID: blank,

  CLOUDINARY_CLOUD_NAME: blank,
  CLOUDINARY_API_KEY: blank,
  CLOUDINARY_API_SECRET: blank,

  // Outgoing email (verification codes, password resets). Any SMTP server: Gmail app password, Brevo, Zoho, etc.
  SMTP_HOST: blank,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: blank,
  SMTP_PASS: blank,
  EMAIL_FROM: blank, // e.g. "Dukaan Express <no-reply@yourdomain.in>"; defaults to SMTP_USER
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`Invalid environment configuration — ${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** Which integrations run against real providers vs. isolated sandbox mocks. */
/** Where partners sign in and work; the customer site when no separate partner address is set. */
export const partnerUrl = () => (env().PARTNER_URL ?? env().APP_URL).replace(/\/$/, "");

export function integrationModes() {
  const e = env();
  return {
    cashfree: e.CASHFREE_APP_ID && e.CASHFREE_SECRET_KEY ? "live" : "mock",
    // Address lookup is always live (OpenStreetMap Nominatim, free) unless Google is configured.
    maps: "live",
    roadDistance: e.GOOGLE_MAPS_API_KEY ? "google" : e.ORS_API_KEY ? "openrouteservice" : "estimate",
    fcm: e.FCM_PROJECT_ID && e.FCM_CLIENT_EMAIL && e.FCM_PRIVATE_KEY ? "live" : "mock",
    sms: e.SMS_PROVIDER && e.SMS_API_KEY ? "live" : "mock",
    storage: e.CLOUDINARY_CLOUD_NAME && e.CLOUDINARY_API_KEY && e.CLOUDINARY_API_SECRET ? "live" : "mock",
    email: e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASS ? "live" : "mock",
  } as const;
}
