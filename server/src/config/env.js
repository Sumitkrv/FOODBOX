import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const envPath = fileURLToPath(new URL("../../.env", import.meta.url));

function integerSetting(min, max, fallback) {
  return z.string().regex(/^\d+$/, "Expected an integer.")
    .transform(Number).pipe(z.number().int().min(min).max(max)).default(fallback);
}

function optional(schema) {
  return z.preprocess((value) => value === "" ? undefined : value, schema.optional());
}

function isOrigin(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
}

const rate = z.string().regex(/^\d{1,5}$/, "Expected hundredths of a percent.").transform(Number).pipe(z.number().max(10_000));

const googleCallbackPath = "/api/v1/auth/google/callback";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  PORT: integerSetting(1, 65535, 4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  MONGODB_URI: optional(z.string().regex(/^mongodb(?:\+srv)?:\/\/[^\s]+$/, "Expected a MongoDB connection string.")),
  MONGODB_DB_NAME: optional(z.string().regex(/^[A-Za-z0-9_-]{1,63}$/, "Expected a database name using letters, digits, underscores, or hyphens.")),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: integerSetting(500, 60_000, 5000),
  MONGODB_MAX_POOL_SIZE: integerSetting(1, 100, 10),
  MONGODB_CONNECT_ATTEMPTS: integerSetting(1, 10, 3),
  CORS_ORIGINS: z.string().default("")
    .transform((value) => [...new Set(value.split(",").map((origin) => origin.trim()).filter(Boolean))])
    .pipe(z.array(z.string().refine(isOrigin, "Expected an exact HTTP or HTTPS origin without a path."))),
  TRUST_PROXY_HOPS: integerSetting(0, 10, 0),
  RATE_LIMIT_WINDOW_MS: integerSetting(1000, 3_600_000, 60_000),
  RATE_LIMIT_MAX: integerSetting(1, 100_000, 300),
  AUTH_SECRET: optional(z.string().refine((value) => (
    /^[A-Za-z0-9_-]{43}$/.test(value) && Buffer.from(value, "base64url").toString("base64url") === value
  ), "Expected 32 random bytes encoded as base64url.")),
  APP_ORIGIN: optional(z.string().refine(isOrigin, "Expected an exact HTTP or HTTPS origin without a path.")),
  // OWASP's minimum for Argon2id is 19456 KiB with 2 passes.
  ARGON2_MEMORY_KIB: integerSetting(19_456, 1_048_576, 19_456),
  ARGON2_PASSES: integerSetting(2, 10, 2),
  PASSWORD_BREACH_CHECK: z.enum(["on", "off"]).default("off"),
  ACCESS_TOKEN_TTL_SECONDS: integerSetting(1, 900, 900),
  AUTH_REFRESH_TTL_DAYS: integerSetting(1, 30, 7),
  AUTH_REMEMBER_TTL_DAYS: integerSetting(1, 90, 30),
  SECURITY_EVENT_RETENTION_DAYS: integerSetting(1, 730, 90),
  GOOGLE_CLIENT_ID: optional(z.string().regex(/^[\w.-]{10,200}$/, "Expected a Google client ID.")),
  GOOGLE_CLIENT_SECRET: optional(z.string().min(8).max(200)),
  GOOGLE_CALLBACK_URL: optional(z.url()),
  AUTH_EMAIL_MODE: optional(z.enum(["off", "preview", "smtp"])),
  SMTP_HOST: optional(z.string().regex(/^[\w.:-]+$/, "Expected an SMTP hostname.")),
  SMTP_PORT: integerSetting(1, 65535, 587),
  SMTP_SECURE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  SMTP_USER: optional(z.string().max(512)),
  SMTP_PASSWORD: optional(z.string().max(2048)),
  MAIL_FROM: optional(z.email()),
  MEDIA_PROVIDER: optional(z.enum(["off", "cloudinary"])),
  MAX_IMAGE_UPLOAD_BYTES: integerSetting(100_000, 10_485_760, 5_242_880),
  CLOUDINARY_CLOUD_NAME: optional(z.string().regex(/^[A-Za-z0-9_-]+$/)),
  CLOUDINARY_API_KEY: optional(z.string().min(1).max(256)),
  CLOUDINARY_API_SECRET: optional(z.string().min(1).max(256)),
  // There is no default: only the business knows whether its prices contain tax. Without it, the checkout stays closed.
  CHECKOUT_TAX_MODE: optional(z.enum(["inclusive", "additional"])),
  CHECKOUT_ITEM_TAX_BPS: optional(rate),
  CHECKOUT_DELIVERY_TAX_BPS: optional(rate),
  CHECKOUT_HOLD_TTL_SECONDS: integerSetting(60, 3600, 900),
  // Off until the business can really collect cash on delivery in its area.
  ORDER_COD_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Online payment stays off until this is "true" and all three Razorpay values are set.
  PAYMENTS_ONLINE_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  RAZORPAY_KEY_ID: optional(z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/, "Expected a Razorpay key ID, which starts with rzp_test_ or rzp_live_.")),
  RAZORPAY_KEY_SECRET: optional(z.string().regex(/^\S{10,200}$/, "Expected the Razorpay key secret.")),
  RAZORPAY_WEBHOOK_SECRET: optional(z.string().regex(/^\S{10,200}$/, "Expected a webhook secret of at least 10 characters.")),
  // How often the API asks the provider about payments and refunds that are not settled.
  PAYMENT_RECONCILE_INTERVAL_SECONDS: integerSetting(10, 3600, 60),
  // A customer may cancel until this long before the delivery window starts.
  ORDER_CANCEL_CUTOFF_MINUTES: integerSetting(0, 10_080, 0),
  DELIVERY_BOOKING_HORIZON_DAYS: integerSetting(1, 60, 7),
  // The delivery calendar works in the one time zone of India. Another value would be ignored silently, so it is refused.
  DELIVERY_TIMEZONE: z.literal("Asia/Kolkata", "FOODBOX delivers by the calendar of Asia/Kolkata only.").default("Asia/Kolkata"),
  INVENTORY_RESERVATION_TTL_SECONDS: integerSetting(60, 86_400, 900),
  INVENTORY_SWEEP_INTERVAL_SECONDS: integerSetting(5, 3600, 60),
  // Subscriptions stay off until the business decides to offer them.
  SUBSCRIPTIONS_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Automatic payment also needs Razorpay Subscriptions to be switched on for the account.
  SUBSCRIPTIONS_AUTO_BILLING_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  SUBSCRIPTION_JOB_INTERVAL_SECONDS: integerSetting(10, 3600, 60),
  SUBSCRIPTION_LOOKAHEAD_DAYS: integerSetting(7, 90, 28),
  ACCOUNT_REAUTH_TTL_SECONDS: integerSetting(60, 900, 300),
  ACCOUNT_DATA_EXPORT_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  ACCOUNT_EXPORT_TTL_MINUTES: integerSetting(10, 1440, 60),
  ACCOUNT_CLOSURE_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DELIVERY_TRACKING_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DELIVERY_TRACKING_MIN_INTERVAL_SECONDS: integerSetting(2, 120, 10),
  DELIVERY_TRACKING_STALE_SECONDS: integerSetting(15, 600, 60),
  DELIVERY_LOCATION_RETENTION_MINUTES: integerSetting(5, 1440, 60),
  DELIVERY_AGENT_COD_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DELIVERY_PROOF_CODE_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DELIVERY_PROOF_SECRET: optional(z.string().min(32, "Expected at least 32 characters.")),
  MAP_PROVIDER: z.enum(["disabled", "osm-tiles"]).default("disabled"),
  ROUTING_PROVIDER: z.enum(["disabled"]).default("disabled"),
  // Phase 14 administration, analytics, and private CSV exports.
  ADMIN_REPORTS_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  ADMIN_ANALYTICS_MAX_RANGE_DAYS: integerSetting(1, 730, 366),
  ADMIN_REPORT_MAX_ROWS: integerSetting(100, 50_000, 10_000),
  ADMIN_REPORT_TTL_MINUTES: integerSetting(5, 1440, 60),
  // Phase 15 verified reviews, notifications, support tickets, and help center.
  REVIEWS_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  NOTIFICATIONS_EMAIL_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  NOTIFICATIONS_PUSH_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  VAPID_PUBLIC_KEY: optional(z.string().min(20).max(200)),
  VAPID_PRIVATE_KEY: optional(z.string().min(20).max(200)),
  NOTIFICATION_JOB_INTERVAL_SECONDS: integerSetting(10, 3600, 60),
  SUPPORT_ATTACHMENTS_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  SUPPORT_ATTACHMENT_MAX_BYTES: integerSetting(100_000, 10_485_760, 5_242_880),
}).superRefine((env, context) => {
  if ((env.NODE_ENV === "production" || env.MONGODB_DB_NAME) && !env.MONGODB_URI) {
    context.addIssue({ code: "custom", path: ["MONGODB_URI"], message: "Set the database connection string." });
  }
  if (env.MONGODB_URI && !env.MONGODB_DB_NAME) {
    context.addIssue({ code: "custom", path: ["MONGODB_DB_NAME"], message: "Set the target database explicitly." });
  }
  if (env.NODE_ENV === "production" && env.CORS_ORIGINS.some((origin) => !origin.startsWith("https://"))) {
    context.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "Use HTTPS origins in production." });
  }
  const production = env.NODE_ENV === "production";
  for (const [field, needed] of [
    ["AUTH_SECRET", production || env.APP_ORIGIN],
    ["APP_ORIGIN", production || env.AUTH_SECRET],
    ["SMTP_HOST", production || env.MAIL_FROM || env.SMTP_USER],
    ["MAIL_FROM", production || env.SMTP_HOST],
    ["SMTP_USER", env.SMTP_PASSWORD],
    ["SMTP_PASSWORD", env.SMTP_USER],
  ]) {
    if (needed && !env[field]) context.addIssue({ code: "custom", path: [field], message: "Set this value to enable authentication delivery." });
  }
  if (production && env.APP_ORIGIN && !env.APP_ORIGIN.startsWith("https://")) {
    context.addIssue({ code: "custom", path: ["APP_ORIGIN"], message: "Use an HTTPS storefront origin in production." });
  }
  if (production && env.ACCESS_TOKEN_TTL_SECONDS < 60) {
    context.addIssue({ code: "custom", path: ["ACCESS_TOKEN_TTL_SECONDS"], message: "Use at least 60 seconds in production." });
  }
  if (production && env.AUTH_EMAIL_MODE && env.AUTH_EMAIL_MODE !== "smtp") {
    context.addIssue({ code: "custom", path: ["AUTH_EMAIL_MODE"], message: "Use smtp in production." });
  }
  if (env.AUTH_EMAIL_MODE === "smtp" && !env.SMTP_HOST && !production) {
    context.addIssue({ code: "custom", path: ["SMTP_HOST"], message: "Set the mail server, or use AUTH_EMAIL_MODE=preview for local work." });
  }
  if (env.CHECKOUT_TAX_MODE === "additional") {
    for (const field of ["CHECKOUT_ITEM_TAX_BPS", "CHECKOUT_DELIVERY_TAX_BPS"]) {
      if (env[field] === undefined) context.addIssue({ code: "custom", path: [field], message: "Set this rate to charge tax in addition to the prices." });
    }
  }
  if (env.PAYMENTS_ONLINE_ENABLED) {
    for (const field of ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]) {
      if (!env[field]) context.addIssue({ code: "custom", path: [field], message: "Set this value to enable online payment, or set PAYMENTS_ONLINE_ENABLED=false." });
    }
  }
  if (env.SUBSCRIPTIONS_AUTO_BILLING_ENABLED) {
    if (!env.SUBSCRIPTIONS_ENABLED) context.addIssue({ code: "custom", path: ["SUBSCRIPTIONS_ENABLED"], message: "Automatic payment needs subscriptions to be switched on." });
    for (const field of ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]) {
      if (!env[field]) context.addIssue({ code: "custom", path: [field], message: "Set this value to enable automatic payment, or set SUBSCRIPTIONS_AUTO_BILLING_ENABLED=false." });
    }
  }
  if (Boolean(env.RAZORPAY_KEY_ID) !== Boolean(env.RAZORPAY_KEY_SECRET)) {
    context.addIssue({ code: "custom", path: [env.RAZORPAY_KEY_ID ? "RAZORPAY_KEY_SECRET" : "RAZORPAY_KEY_ID"], message: "Set the key ID and the key secret together." });
  }
  // Development and tests must never move real money.
  if (!production && env.RAZORPAY_KEY_ID?.startsWith("rzp_live_")) {
    context.addIssue({ code: "custom", path: ["RAZORPAY_KEY_ID"], message: "Use a test mode key outside production. A live key moves real money." });
  }
  if (env.AUTH_REMEMBER_TTL_DAYS < env.AUTH_REFRESH_TTL_DAYS) {
    context.addIssue({ code: "custom", path: ["AUTH_REMEMBER_TTL_DAYS"], message: "Remembered sessions cannot be shorter than normal ones." });
  }
  if (env.GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_SECRET || env.GOOGLE_CALLBACK_URL) {
    for (const field of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "APP_ORIGIN", "AUTH_SECRET"]) {
      if (!env[field]) context.addIssue({ code: "custom", path: [field], message: "Set this value to enable Google sign-in." });
    }
    // Cookies belong to the website's address, so Google must send people back there and not to the API's own address.
    if (env.GOOGLE_CALLBACK_URL && env.APP_ORIGIN && env.GOOGLE_CALLBACK_URL !== `${env.APP_ORIGIN}${googleCallbackPath}`) {
      context.addIssue({ code: "custom", path: ["GOOGLE_CALLBACK_URL"], message: `Expected APP_ORIGIN followed by ${googleCallbackPath}.` });
    }
  }
  if (env.MEDIA_PROVIDER === "cloudinary" || [env.CLOUDINARY_CLOUD_NAME, env.CLOUDINARY_API_KEY, env.CLOUDINARY_API_SECRET].some(Boolean)) {
    for (const field of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
      if (!env[field]) context.addIssue({ code: "custom", path: [field], message: "Set all three Cloudinary settings to enable image uploads." });
    }
  }
  if (env.DELIVERY_PROOF_CODE_ENABLED && !env.DELIVERY_PROOF_SECRET) {
    context.addIssue({ code: "custom", path: ["DELIVERY_PROOF_SECRET"], message: "Set a secret of at least 32 characters to enable delivery verification codes." });
  }
  if (env.NOTIFICATIONS_PUSH_ENABLED && (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY)) {
    context.addIssue({ code: "custom", path: ["VAPID_PUBLIC_KEY"], message: "Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to enable web push notifications." });
  }
});

export function parseEnv(input) {
  const result = envSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map(({ path, message }) => `${path.join(".")} ${message}`);
    throw new Error(`Invalid environment configuration. ${issues.join(" ")}`);
  }
  const {
    NODE_ENV, HOST, PORT, LOG_LEVEL, MONGODB_URI, MONGODB_DB_NAME,
    MONGODB_SERVER_SELECTION_TIMEOUT_MS, MONGODB_MAX_POOL_SIZE, MONGODB_CONNECT_ATTEMPTS, CORS_ORIGINS,
    TRUST_PROXY_HOPS, RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX,
    AUTH_SECRET, APP_ORIGIN, ARGON2_MEMORY_KIB, ARGON2_PASSES, PASSWORD_BREACH_CHECK,
    ACCESS_TOKEN_TTL_SECONDS, AUTH_REFRESH_TTL_DAYS, AUTH_REMEMBER_TTL_DAYS, SECURITY_EVENT_RETENTION_DAYS,
    GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AUTH_EMAIL_MODE,
    SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, MAIL_FROM,
    MEDIA_PROVIDER, MAX_IMAGE_UPLOAD_BYTES, CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET,
    CHECKOUT_TAX_MODE, CHECKOUT_ITEM_TAX_BPS, CHECKOUT_DELIVERY_TAX_BPS, CHECKOUT_HOLD_TTL_SECONDS, DELIVERY_BOOKING_HORIZON_DAYS, DELIVERY_TIMEZONE, INVENTORY_RESERVATION_TTL_SECONDS, INVENTORY_SWEEP_INTERVAL_SECONDS, ORDER_COD_ENABLED, ORDER_CANCEL_CUTOFF_MINUTES,
    PAYMENTS_ONLINE_ENABLED, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, PAYMENT_RECONCILE_INTERVAL_SECONDS,
    SUBSCRIPTIONS_ENABLED, SUBSCRIPTIONS_AUTO_BILLING_ENABLED, SUBSCRIPTION_JOB_INTERVAL_SECONDS, SUBSCRIPTION_LOOKAHEAD_DAYS,
    ACCOUNT_REAUTH_TTL_SECONDS, ACCOUNT_DATA_EXPORT_ENABLED, ACCOUNT_EXPORT_TTL_MINUTES, ACCOUNT_CLOSURE_ENABLED,
    DELIVERY_TRACKING_ENABLED, DELIVERY_TRACKING_MIN_INTERVAL_SECONDS, DELIVERY_TRACKING_STALE_SECONDS, DELIVERY_LOCATION_RETENTION_MINUTES,
    DELIVERY_AGENT_COD_ENABLED, DELIVERY_PROOF_CODE_ENABLED, DELIVERY_PROOF_SECRET, MAP_PROVIDER, ROUTING_PROVIDER,
    ADMIN_REPORTS_ENABLED, ADMIN_ANALYTICS_MAX_RANGE_DAYS, ADMIN_REPORT_MAX_ROWS, ADMIN_REPORT_TTL_MINUTES,
    REVIEWS_ENABLED, NOTIFICATIONS_EMAIL_ENABLED, NOTIFICATIONS_PUSH_ENABLED, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
    NOTIFICATION_JOB_INTERVAL_SECONDS, SUPPORT_ATTACHMENTS_ENABLED, SUPPORT_ATTACHMENT_MAX_BYTES,
  } = result.data;
  return {
    environment: NODE_ENV,
    host: HOST,
    port: PORT,
    logLevel: LOG_LEVEL,
    mongoUri: MONGODB_URI,
    mongoDbName: MONGODB_DB_NAME,
    mongoSelectionTimeoutMs: MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    mongoMaxPoolSize: MONGODB_MAX_POOL_SIZE,
    mongoConnectAttempts: MONGODB_CONNECT_ATTEMPTS,
    corsOrigins: [...new Set([...CORS_ORIGINS, ...(APP_ORIGIN ? [APP_ORIGIN] : [])])],
    trustProxyHops: TRUST_PROXY_HOPS,
    rateLimitWindowMs: RATE_LIMIT_WINDOW_MS,
    rateLimitMax: RATE_LIMIT_MAX,
    authSecret: AUTH_SECRET && Buffer.from(AUTH_SECRET, "base64url"),
    appOrigin: APP_ORIGIN,
    checkout: {
      tax: CHECKOUT_TAX_MODE && { mode: CHECKOUT_TAX_MODE, itemBps: CHECKOUT_ITEM_TAX_BPS, deliveryBps: CHECKOUT_DELIVERY_TAX_BPS },
      holdSeconds: CHECKOUT_HOLD_TTL_SECONDS,
    },
    orders: { codEnabled: ORDER_COD_ENABLED, cancelCutoffMinutes: ORDER_CANCEL_CUTOFF_MINUTES },
    // Keys without the switch keep earlier payments working: they are still verified, reconciled, and refunded.
    payments: {
      onlineEnabled: PAYMENTS_ONLINE_ENABLED,
      reconcileSeconds: PAYMENT_RECONCILE_INTERVAL_SECONDS,
      razorpay: RAZORPAY_KEY_ID && {
        keyId: RAZORPAY_KEY_ID, keySecret: RAZORPAY_KEY_SECRET, webhookSecret: RAZORPAY_WEBHOOK_SECRET,
        mode: RAZORPAY_KEY_ID.startsWith("rzp_live_") ? "live" : "test",
      },
    },
    delivery: { horizonDays: DELIVERY_BOOKING_HORIZON_DAYS, timeZone: DELIVERY_TIMEZONE },
    subscriptions: {
      enabled: SUBSCRIPTIONS_ENABLED, autoBilling: SUBSCRIPTIONS_AUTO_BILLING_ENABLED,
      jobSeconds: SUBSCRIPTION_JOB_INTERVAL_SECONDS, lookaheadDays: SUBSCRIPTION_LOOKAHEAD_DAYS,
    },
    account: {
      reauthTtlSeconds: ACCOUNT_REAUTH_TTL_SECONDS,
      dataExportEnabled: ACCOUNT_DATA_EXPORT_ENABLED,
      exportTtlMinutes: ACCOUNT_EXPORT_TTL_MINUTES,
      closureEnabled: ACCOUNT_CLOSURE_ENABLED,
    },
    deliveryOps: {
      trackingEnabled: DELIVERY_TRACKING_ENABLED,
      trackingMinIntervalSeconds: DELIVERY_TRACKING_MIN_INTERVAL_SECONDS,
      trackingStaleSeconds: DELIVERY_TRACKING_STALE_SECONDS,
      locationRetentionMinutes: DELIVERY_LOCATION_RETENTION_MINUTES,
      agentCodEnabled: DELIVERY_AGENT_COD_ENABLED,
      proofCodeEnabled: DELIVERY_PROOF_CODE_ENABLED,
      proofSecret: DELIVERY_PROOF_SECRET,
      mapProvider: MAP_PROVIDER,
      routingProvider: ROUTING_PROVIDER,
    },
    admin: {
      reportsEnabled: ADMIN_REPORTS_ENABLED,
      analyticsMaxRangeDays: ADMIN_ANALYTICS_MAX_RANGE_DAYS,
      reportMaxRows: ADMIN_REPORT_MAX_ROWS,
      reportTtlMinutes: ADMIN_REPORT_TTL_MINUTES,
    },
    engagement: {
      reviewsEnabled: REVIEWS_ENABLED,
      notificationsEmailEnabled: NOTIFICATIONS_EMAIL_ENABLED,
      notificationsPushEnabled: NOTIFICATIONS_PUSH_ENABLED,
      vapidPublicKey: VAPID_PUBLIC_KEY,
      vapidPrivateKey: VAPID_PRIVATE_KEY,
      notificationJobSeconds: NOTIFICATION_JOB_INTERVAL_SECONDS,
      supportAttachmentsEnabled: SUPPORT_ATTACHMENTS_ENABLED,
      supportAttachmentMaxBytes: SUPPORT_ATTACHMENT_MAX_BYTES,
    },
    inventory: { holdSeconds: INVENTORY_RESERVATION_TTL_SECONDS, sweepSeconds: INVENTORY_SWEEP_INTERVAL_SECONDS },
    argon2: { memoryKib: ARGON2_MEMORY_KIB, passes: ARGON2_PASSES },
    passwordBreachCheck: PASSWORD_BREACH_CHECK === "on",
    accessTokenTtlSeconds: ACCESS_TOKEN_TTL_SECONDS,
    sessionTtlDays: AUTH_REFRESH_TTL_DAYS,
    rememberTtlDays: AUTH_REMEMBER_TTL_DAYS,
    securityEventRetentionDays: SECURITY_EVENT_RETENTION_DAYS,
    google: GOOGLE_CLIENT_ID && { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, callbackUrl: `${APP_ORIGIN}${googleCallbackPath}` },
    emailMode: AUTH_EMAIL_MODE ?? (SMTP_HOST ? "smtp" : "off"),
    smtp: SMTP_HOST && {
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      user: SMTP_USER,
      password: SMTP_PASSWORD,
      from: MAIL_FROM,
    },
    media: { provider: MEDIA_PROVIDER ?? (CLOUDINARY_CLOUD_NAME ? "cloudinary" : "off"), maxBytes: MAX_IMAGE_UPLOAD_BYTES },
    cloudinary: CLOUDINARY_CLOUD_NAME && {
      cloud_name: CLOUDINARY_CLOUD_NAME,
      api_key: CLOUDINARY_API_KEY,
      api_secret: CLOUDINARY_API_SECRET,
      secure: true,
    },
  };
}

export function loadConfig({ production = false } = {}) {
  if (existsSync(envPath)) loadEnvFile(envPath);
  return parseEnv({
    ...process.env,
    ...(production && { NODE_ENV: "production" }),
  });
}
