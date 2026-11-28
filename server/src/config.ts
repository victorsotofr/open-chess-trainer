/** Explicit configuration. Anything ambiguous is a startup error, never a silent fallback. */
import type { AiConfig } from './coach'

export class ConfigError extends Error {}

export interface Config {
  authMode: 'local' | 'google'
  port: number
  dbPath: string
  staticDir: string
  baseUrl: string
  allowedEmails: string[] | null // null = anyone who signs in
  google?: { clientId: string; clientSecret: string; secret: string }
  /** bearer token for /api/admin/* (agents, CLI); unset = admin API disabled (404) */
  adminToken?: string
  /** optional: mirror each feedback to a GitHub issue */
  github?: { token: string; repo: string }
  /** optional AI coach; unset = the coach shows computed facts only */
  ai?: AiConfig
}

const MISTRAL = { baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' }

/** Mistral by default; any OpenAI-compatible provider with its own URL, key and model. A key is never sent to a URL it was not set for. */
function aiConfig(env: Record<string, string | undefined>): AiConfig | undefined {
  const url = env.AI_BASE_URL?.replace(/\/+$/, '')
  if (url) {
    if (!/^https?:\/\//.test(url)) throw new ConfigError('AI_BASE_URL must start with http:// or https://.')
    if (!env.AI_API_KEY || !env.AI_MODEL) throw new ConfigError('AI_BASE_URL needs its own AI_API_KEY and AI_MODEL.')
    return { baseUrl: url, apiKey: env.AI_API_KEY, model: env.AI_MODEL, reasoningEffort: env.AI_REASONING_EFFORT || undefined }
  }
  if (env.AI_API_KEY) throw new ConfigError('AI_API_KEY needs AI_BASE_URL (for Mistral, set MISTRAL_API_KEY instead).')
  // Mistral's reasoning models think about 4x less with "low"; AI_REASONING_EFFORT=default sends nothing
  const effort = env.AI_REASONING_EFFORT === 'default' ? undefined : env.AI_REASONING_EFFORT || 'low'
  return env.MISTRAL_API_KEY ? { baseUrl: MISTRAL.baseUrl, apiKey: env.MISTRAL_API_KEY, model: env.AI_MODEL || MISTRAL.model, reasoningEffort: effort } : undefined
}

function optional(env: Record<string, string | undefined>): Pick<Config, 'adminToken' | 'github' | 'ai'> {
  const adminToken = env.FEEDBACK_ADMIN_TOKEN || undefined
  if (adminToken && adminToken.length < 24) throw new ConfigError('FEEDBACK_ADMIN_TOKEN must be at least 24 characters (openssl rand -hex 24).')
  const token = env.GITHUB_TOKEN, repo = env.GITHUB_REPO
  if (!!token !== !!repo) throw new ConfigError('Set both GITHUB_TOKEN and GITHUB_REPO (owner/name) to mirror feedback to GitHub issues, or neither.')
  if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ConfigError('GITHUB_REPO must look like owner/name.')
  return { adminToken, github: token && repo ? { token, repo } : undefined, ai: aiConfig(env) }
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const mode = env.AUTH_MODE
  if (mode !== 'local' && mode !== 'google') {
    throw new ConfigError(`AUTH_MODE must be "local" or "google" (got ${mode === undefined ? 'nothing' : JSON.stringify(mode)}). It is never inferred.`)
  }
  const base = {
    authMode: mode,
    port: Number(env.PORT ?? 8080),
    dbPath: env.DB_PATH ?? './var/db/chess.sqlite',
    staticDir: env.STATIC_DIR ?? '../app/dist',
    baseUrl: env.BETTER_AUTH_URL ?? `http://localhost:${env.PORT ?? 8080}`,
    allowedEmails: env.ALLOWED_EMAILS ? env.ALLOWED_EMAILS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : null,
    ...optional(env),
  } satisfies Omit<Config, 'google'>
  if (mode === 'local') return base
  const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL'].filter((k) => !env[k])
  if (missing.length) {
    throw new ConfigError(`AUTH_MODE=google requires ${missing.join(', ')}. See README "Google sign-in". Refusing to start instead of falling back to local mode.`)
  }
  return { ...base, google: { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, secret: env.BETTER_AUTH_SECRET! } }
}
