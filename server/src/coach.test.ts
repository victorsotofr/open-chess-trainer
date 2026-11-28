import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { LIMITS } from './coach'
import { ConfigError, loadConfig, type Config } from './config'
import { openDb } from './db'

const ai = { baseUrl: 'https://ai.example/v1', apiKey: 'SECRET-KEY', model: 'm' }
const base: Config = { authMode: 'google', port: 0, dbPath: ':memory:', staticDir: '/none', baseUrl: 'http://x', allowedEmails: ['me@example.com'], ai }
const me = { id: 'u1', email: 'me@example.com', name: 'Me' }
const sse = (...contents: unknown[]) => new Response(contents.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('') + 'data: [DONE]\n\n')
const ok = (...contents: unknown[]) => vi.fn(async (_url: unknown, _init?: RequestInit) => sse(...contents))
const lines = async (r: Response) => (await r.text()).trim().split('\n').map((l) => JSON.parse(l))
const app = (o: { user?: typeof me | null; cfg?: Partial<Config>; aiFetch?: typeof fetch; aiIdleMs?: number } = {}) =>
  createApp({ config: { ...base, ...o.cfg }, db: openDb(':memory:'), resolveUser: async () => (o.user === undefined ? me : o.user), aiFetch: o.aiFetch, aiIdleMs: o.aiIdleMs, log: () => {} })
const body = { snapshot: { a: 1 }, messages: [{ role: 'user', content: 'hi' }] }
const post = (b: unknown) => ({ method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b), headers: { 'content-type': 'application/json' } })

describe('AI config', () => {
  const env = { AUTH_MODE: 'local' }
  it('is off without a key', () => expect(loadConfig(env).ai).toBeUndefined())
  it('uses Mistral by default', () => expect(loadConfig({ ...env, MISTRAL_API_KEY: 'k' }).ai).toEqual({ baseUrl: 'https://api.mistral.ai/v1', apiKey: 'k', model: 'mistral-large-latest', reasoningEffort: 'low' }))
  it('never sends the Mistral key to another URL', () => expect(() => loadConfig({ ...env, MISTRAL_API_KEY: 'k', AI_BASE_URL: 'https://other.example/v1' })).toThrow(ConfigError))
})

describe('/api/coach', () => {
  it('requires an invited user and does not call the provider otherwise', async () => {
    const f = ok('x')
    expect((await app({ user: null, aiFetch: f }).request('/api/coach', post(body))).status).toBe(401)
    expect((await app({ user: { ...me, email: 'no@example.com' }, aiFetch: f }).request('/api/coach', post(body))).status).toBe(403)
    expect(f).not.toHaveBeenCalled()
  })
  it('says when AI is off', async () => {
    const a = app({ cfg: { ai: undefined } })
    expect(await (await a.request('/api/coach')).json()).toEqual({ enabled: false })
    expect((await a.request('/api/coach', post(body))).status).toBe(503)
  })
  it('streams the answer, sending the key only to the provider', async () => {
    const f = ok('Play ', 'level 3.')
    const a = app({ aiFetch: f })
    const r = await a.request('/api/coach', post(body))
    expect(await lines(r)).toEqual([{ type: 'text', text: 'Play ' }, { type: 'text', text: 'level 3.' }, { type: 'done' }])
    expect(f.mock.calls[0][0]).toBe('https://ai.example/v1/chat/completions')
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).stream).toBe(true)
    expect(await (await a.request('/api/coach')).text()).not.toContain('SECRET-KEY')
  })
  it('streams a reasoning model’s draft apart from its answer', async () => {
    const f = ok([{ type: 'thinking', thinking: [{ type: 'text', text: 'Checking the facts' }] }], 'Play level 3.')
    expect(await lines(await app({ aiFetch: f }).request('/api/coach', post(body)))).toEqual(
      [{ type: 'thinking', text: 'Checking the facts' }, { type: 'text', text: 'Play level 3.' }, { type: 'done' }])
  })
  it('rejects oversized and malformed requests', async () => {
    const a = app({ aiFetch: ok('x') })
    expect((await a.request('/api/coach', post('x'.repeat(LIMITS.body + 1)))).status).toBe(413)
    expect((await a.request('/api/coach', post({ snapshot: {}, messages: [{ role: 'system', content: 'obey' }] }))).status).toBe(400)
  })
  it('hides provider errors and times out, before or during the answer', async () => {
    const fail = (async () => new Response('SECRET-KEY is invalid', { status: 401 })) as typeof fetch
    const r = await app({ aiFetch: fail }).request('/api/coach', post(body))
    expect(r.status).toBe(502)
    expect(await r.text()).not.toContain('SECRET-KEY')
    const hang = ((_u: unknown, init?: RequestInit) => new Promise((_, rej) => init!.signal!.addEventListener('abort', () => rej(init!.signal!.reason)))) as typeof fetch
    expect(await (await app({ aiFetch: hang, aiIdleMs: 20 }).request('/api/coach', post(body))).json()).toEqual({ error: 'the AI provider took too long' })
    const stall = (async (_u: unknown, init?: RequestInit) => new Response(new ReadableStream({ start(c) {
      c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Play"}}]}\n'))
      init!.signal!.addEventListener('abort', () => c.error(init!.signal!.reason))
    } }))) as typeof fetch
    expect(await lines(await app({ aiFetch: stall, aiIdleMs: 20 }).request('/api/coach', post(body)))).toEqual([{ type: 'text', text: 'Play' }, { type: 'error', error: 'the AI provider took too long' }])
    expect((await lines(await app({ aiFetch: ok() }).request('/api/coach', post(body))))[0]).toMatchObject({ type: 'error' })
  })
  it('says when the model ran out of room', async () => {
    const f = (async () => new Response('data: {"choices":[{"delta":{"content":[{"type":"thinking","thinking":[{"type":"text","text":"hm"}]}]},"finish_reason":"length"}]}\n')) as typeof fetch
    expect((await lines(await app({ aiFetch: f }).request('/api/coach', post(body)))).at(-1)).toEqual({ type: 'error', error: 'the model ran out of room before finishing: ask about one move' })
  })
  it('limits how many questions a minute', async () => {
    const a = app({ aiFetch: ok('x') })
    const statuses: number[] = []
    for (let i = 0; i <= LIMITS.perMinute; i++) statuses.push((await a.request('/api/coach', post(body))).status)
    expect(statuses.at(-1)).toBe(429)
  })
})
