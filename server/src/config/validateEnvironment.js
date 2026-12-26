export function validateEnvironment() {
  const missing = ["DATABASE_URL", "JWT_SECRET"].filter(
    name => !process.env[name]
  );

  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  if (process.env.JWT_SECRET.length < 32) {
    console.warn("JWT_SECRET should contain at least 32 characters");
  }

  const vapidValues = [
    process.env.VAPID_SUBJECT,
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  ];

  if (vapidValues.some(Boolean) && !vapidValues.every(Boolean)) {
    console.warn("Web Push is disabled until all VAPID settings are configured");
  }

  if (!process.env.GEMINI_API_KEY) {
    console.warn("Gemini AI features are disabled until GEMINI_API_KEY is configured");
  } else if (process.env.GEMINI_BACKGROUND_AI_ENABLED !== "true") {
    console.log("Automatic Gemini commentary and summaries are disabled");
  }
}
