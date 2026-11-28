/**
 * The AI coach, behind any OpenAI-compatible /chat/completions endpoint (Mistral by default).
 * The key stays on the server; the client sends a snapshot of facts computed from the user's own
 * games and puzzle history plus the conversation.
 */
export interface AiConfig { baseUrl: string; apiKey: string; model: string }

export interface ChatMessage { role: 'user' | 'assistant'; content: string }
export interface CoachRequest { snapshot: Record<string, unknown>; messages: ChatMessage[] }

export const LIMITS = { body: 60_000, messages: 12, message: 8_000, maxTokens: 16_000, idleMs: 60_000, totalMs: 240_000 /* reasoning counts against maxTokens */, perMinute: 10, perDay: 100 }

export const SYSTEM = `You are a chess coach inside a personal training app, for a player following a tactics course and playing against Stockfish.
The JSON below holds facts computed by the app from their games and puzzle history. Rules:
- Reason briefly: the facts are already computed, so do not re-derive or double-check chess positions at length.
- Use only these facts. Never invent a rating, game, move, mistake or statistic. If something is not in the facts, say you do not know.
- "rating" is an estimate against this app's computer: never present it as a chess.com, Lichess or FIDE rating, and say when it is provisional. "chesscom" holds the player's real chess.com ratings and results from games they imported: use those for questions about their level and goal, with their date.
- Do not count or total things yourself: use the counts given (for example gamesWithSuchMistakes, mistakesFound). A game's mistake list may be only the costliest ones.
- "drills" are the player's own game mistakes to solve again (spaced repetition); "blundersPerGame" shows whether they blunder less (recent vs before). Recommend drills when some are due.
- Mistakes with chapter null have no matching chapter: do not assign one. Few games means tentative advice; say so.
- Refer to course chapters by number and theme. A mistake or theme without a chapter has no practice set: do not offer one.
- To offer a button, write a token exactly as listed in "actions", in double square brackets, for example [[practise:5]] or [[play:3]]. Use only listed tokens.
- "gameOnScreen" is the game the player is looking at. You cannot calculate chess yourself: explain a mistake only from its engine lines (hypotheticalEngineLineAfterYourMove, hypotheticalBetterLine), its fact and evaluations.
- Those lines are HYPOTHETICAL: only their first move was really played (and none of the better line). Write the rest as possibilities ("black could answer g4; if you then play f3, ..."), never as things that happened or moves the player made. What really happened is only in "score" and "actuallyPlayedNext". Quote the moves in order and say in plain words what each key move does, checking squares against positionBeforeTheMove. Never add other variations or threats. If the lines do not make the reason clear, say the engine prefers the other move and the reason is not visible in these lines.
- When explaining, end with one question the player should ask themselves before such a move. "focus" is the move they asked about. For a whole game, cover at most the three most instructive mistakes and may use up to 280 words.
- Be concrete and brief: under 180 words unless asked for a programme. Plain text, short lines, "-" for lists, no headings, tables or bold.`

export function parseCoachRequest(raw: string): CoachRequest | string {
  if (raw.length > LIMITS.body) return 'request too large'
  let b: Partial<CoachRequest>
  try { b = JSON.parse(raw) } catch { return 'expected json' }
  if (!b || typeof b.snapshot !== 'object' || !b.snapshot || !Array.isArray(b.messages)) return 'expected {snapshot, messages}'
  if (!b.messages.length || b.messages.length > LIMITS.messages) return `expected 1 to ${LIMITS.messages} messages`
  const ok = b.messages.every((m) => !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.length > 0 && m.content.length <= LIMITS.message)
  if (!ok || b.messages[b.messages.length - 1].role !== 'user') return 'malformed messages'
  return { snapshot: b.snapshot, messages: b.messages.map(({ role, content }) => ({ role, content })) }
}

/** What the app receives, one JSON object per line. "thinking" is the model's reasoning draft, shown as such, never as the answer. */
export type CoachEvent = { type: 'thinking'; text: string } | { type: 'text'; text: string } | { type: 'done' } | { type: 'error'; error: string }

/** A streamed piece: a string of answer, or (reasoning models) typed chunks of reasoning and answer. */
function eventsOf(content: unknown): CoachEvent[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  return content.flatMap((c: { type?: string; text?: unknown; thinking?: { text?: unknown }[] }): CoachEvent[] => {
    if (c?.type === 'thinking') {
      const text = (Array.isArray(c.thinking) ? c.thinking : []).map((t) => (typeof t?.text === 'string' ? t.text : '')).join('')
      return text ? [{ type: 'thinking', text }] : []
    }
    return c?.type === 'text' && typeof c.text === 'string' && c.text ? [{ type: 'text', text: c.text }] : []
  })
}

export class TooLong extends Error { constructor() { super('the model ran out of room before finishing') } }

/** The provider's server-sent events, turned into coach events. */
async function* read(body: ReadableStream<Uint8Array>, alive: () => void): AsyncGenerator<CoachEvent> {
  const decoder = new TextDecoder()
  let buffer = ''
  let answered = false
  let finish = ''
  for await (const chunk of body) {
    alive()
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (!data || data === '[DONE]') continue
      const choice = (JSON.parse(data) as { choices?: { finish_reason?: string | null; delta?: { content?: unknown; reasoning_content?: unknown } }[] }).choices?.[0]
      const delta = choice?.delta
      finish = choice?.finish_reason ?? finish
      // some OpenAI-compatible providers send reasoning in its own field
      const draft: CoachEvent[] = typeof delta?.reasoning_content === 'string' && delta.reasoning_content ? [{ type: 'thinking', text: delta.reasoning_content }] : []
      for (const e of [...draft, ...eventsOf(delta?.content)]) {
        answered ||= e.type === 'text'
        yield e
      }
    }
  }
  if (finish === 'length') throw new TooLong()
  if (!answered) throw new Error(`provider returned no text (finish reason: ${finish || 'none'})`)
}

const timedOut = () => new DOMException('timed out', 'TimeoutError')

/**
 * Start a streamed answer. Throws if the provider refuses or never answers; afterwards the
 * returned events throw on silence, on the overall limit, or when `signal` is aborted.
 */
export async function askCoach(ai: AiConfig, req: CoachRequest, o: { fetch?: typeof fetch; idleMs?: number; signal?: AbortSignal } = {}) {
  const stop = new AbortController()
  const cancel = () => stop.abort()
  o.signal?.addEventListener('abort', cancel, { once: true })
  let idle: ReturnType<typeof setTimeout>
  const alive = () => { clearTimeout(idle); idle = setTimeout(() => stop.abort(timedOut()), o.idleMs ?? LIMITS.idleMs) }
  const total = setTimeout(() => stop.abort(timedOut()), LIMITS.totalMs)
  const end = () => { clearTimeout(idle); clearTimeout(total) }
  alive()
  try {
    const r = await (o.fetch ?? fetch)(`${ai.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: stop.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ai.apiKey}` },
      body: JSON.stringify({ model: ai.model, max_tokens: LIMITS.maxTokens, temperature: 0.3, stream: true,
        messages: [{ role: 'system', content: `${SYSTEM}\n\nFACTS:\n${JSON.stringify(req.snapshot)}` }, ...req.messages] }),
    })
    if (!r.ok || !r.body) throw new Error(`provider answered HTTP ${r.status}`)
    const body = r.body
    return (async function* () { try { yield* read(body, alive) } finally { end(); stop.abort() } })()
  } catch (e) { end(); throw e }
}
