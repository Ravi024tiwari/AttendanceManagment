import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:4000"),
  RABBITMQ_URL: z
    .string()
    .default("amqp://attendiq:attendiq_dev_password@localhost:5672"),
  STORAGE_PROVIDER: z.enum(["local", "neon-bucket"]).default("local"),
  LOCAL_STORAGE_DIR: z.string().default("./storage"),
  NEON_BUCKET_ENDPOINT: z.string().optional().default(""),
  NEON_BUCKET_NAME: z.string().optional().default(""),
  NEON_BUCKET_ACCESS_KEY_ID: z.string().optional().default(""),
  NEON_BUCKET_SECRET_ACCESS_KEY: z.string().optional().default(""),
  GROQ_API_KEY: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  HUGGINGFACE_API_KEY: z.string().optional().default(""),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parses and validates runtime environment variables.
 */
export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}

let cachedEnv: Env | null = null;

/**
 * Returns memoized validated environment configuration.
 */
export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = parseEnv();
  }
  return cachedEnv;
}
