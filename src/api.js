const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

if (import.meta.env.PROD && !configuredApiUrl) {
  throw new Error("VITE_API_URL must be configured for production builds");
}

const API_BASE = configuredApiUrl || "http://localhost:4000";

export default API_BASE;
