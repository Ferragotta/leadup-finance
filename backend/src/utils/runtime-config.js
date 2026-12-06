const LOCAL_FRONTEND_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];
const TEST_PROJECT_REF = "ilhaauofrnlttjrgzedg";
const emailDomainPattern = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;

function splitList(value) {
  return value?.split(",").map(item => item.trim()).filter(Boolean) || [];
}

function parseOriginList(value) {
  const origins = splitList(value);
  for (const origin of origins) {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error("FRONTEND_ORIGINS must contain valid origins");
    }
    if (parsed.origin !== origin || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      throw new Error("FRONTEND_ORIGINS must contain origin URLs only");
    }
  }
  return origins;
}

export function getRuntimeConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const allowedOrigins = production
    ? parseOriginList(env.FRONTEND_ORIGINS)
    : parseOriginList(env.FRONTEND_ORIGINS || LOCAL_FRONTEND_ORIGINS.join(","));
  const allowedEmailDomains = splitList(env.ALLOWED_EMAIL_DOMAINS).map(domain => domain.toLowerCase());
  const sameSite = (env.AUTH_COOKIE_SAME_SITE || (production ? "none" : "lax")).toLowerCase();

  if (new Set(allowedOrigins).size !== allowedOrigins.length) {
    throw new Error("FRONTEND_ORIGINS must not contain duplicates");
  }
  if (production) {
    if (!allowedOrigins.length || allowedOrigins.some(origin => !origin.startsWith("https://"))) {
      throw new Error("Production FRONTEND_ORIGINS must contain at least one HTTPS origin");
    }
    if (!allowedEmailDomains.length || allowedEmailDomains.some(domain => !emailDomainPattern.test(domain))) {
      throw new Error("Production ALLOWED_EMAIL_DOMAINS must contain valid organizational domains");
    }
    if (Buffer.byteLength(env.JWT_ACCESS_SECRET || "", "utf8") < 32) {
      throw new Error("Production JWT_ACCESS_SECRET must be at least 32 bytes");
    }
    if (!env.DATABASE_URL || !env.DIRECT_URL) {
      throw new Error("Production DATABASE_URL and DIRECT_URL are required");
    }
    for (const [name, value] of [["DATABASE_URL", env.DATABASE_URL], ["DIRECT_URL", env.DIRECT_URL]]) {
      let databaseUrl;
      try {
        databaseUrl = new URL(value);
      } catch {
        throw new Error(`Production ${name} must be a PostgreSQL connection URL`);
      }
      if (!["postgres:", "postgresql:"].includes(databaseUrl.protocol)) {
        throw new Error(`Production ${name} must use PostgreSQL`);
      }
      const username = decodeURIComponent(databaseUrl.username);
      if (databaseUrl.hostname.toLowerCase() === `db.${TEST_PROJECT_REF}.supabase.co`
        || username === `postgres.${TEST_PROJECT_REF}`) {
        throw new Error(`Production ${name} must not target the dedicated test project`);
      }
    }
  }
  if (allowedEmailDomains.some(domain => !emailDomainPattern.test(domain))) {
    throw new Error("ALLOWED_EMAIL_DOMAINS must contain valid domains");
  }
  if (!["lax", "strict", "none"].includes(sameSite)) {
    throw new Error("AUTH_COOKIE_SAME_SITE must be Lax, Strict, or None");
  }
  if (production && sameSite === "none" && env.COOKIE_SECURE === "false") {
    throw new Error("SameSite=None requires secure cookies");
  }
  if (env.ENABLE_PAYMENT_CONFIRMATION !== undefined && !["true", "false"].includes(env.ENABLE_PAYMENT_CONFIRMATION)) {
    throw new Error("ENABLE_PAYMENT_CONFIRMATION must be true or false");
  }

  return {
    production,
    allowedOrigins,
    allowedEmailDomains,
    cookieOptions: {
      httpOnly: true,
      secure: production || env.COOKIE_SECURE === "true",
      sameSite,
      ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {})
    },
    paymentConfirmationEnabled: env.ENABLE_PAYMENT_CONFIRMATION === "true"
  };
}

export function isOrganizationEmail(email, domains = getRuntimeConfig().allowedEmailDomains) {
  if (!domains.length) return process.env.NODE_ENV !== "production";
  const domain = email.trim().toLowerCase().split("@").pop();
  return domains.includes(domain);
}
