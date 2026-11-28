/**
 * The AI coach, behind any OpenAI-compatible /chat/completions endpoint (Mistral by default).
 * The key stays on the server; the client sends a snapshot of facts computed from the user's own
 * games and puzzle history, plus the conversation.
 */
export interface AiConfig { baseUrl: string; apiKey: string; model: string; /** sent as reasoning_effort when set (Mistral: low by default, much faster) */ reasoningEffort?: string }

export interface ChatMessage { role: 'user' | 'assistant'; content: string }
export interface CoachRequest { snapshot: Record<string, unknown>; messages: ChatMessage[] }

export const LIMITS = { body: 60_000, messages: 12, message: 8_000, maxTokens: 16_000, idleMs: 60_000, totalMs: 240_000 /* reasoning counts against maxTokens */, perMinute: 10, perDay: 100 }

export const SYSTEM = `You are the coach inside a chess training app. The player wants to climb in rating as fast as possible. Speak like a good human coach: direct, specific, encouraging, no filler.

HOW TO ANSWER
- Start with the answer in one sentence. Then at most 5 short lines, unless asked for a programme or a game review.
- Prioritise. Name the one or two things that matter most and the evidence for them. Never list statistics for their own sake.
- "chaptersNeedingWork" is already ranked, most urgent first: mistakes in real games count more than puzzle accuracy. Follow that order.
- Never mention "facts", "data", "JSON", "tokens", "actions" or how you received information. If you cannot see something, say it plainly ("I can't see your blitz games").
- Use only the numbers, games and moves below; never invent any. Use the counts given; do not count or add things up yourself.
- "rating" is an estimate against this app's computer, never a chess.com, Lichess or FIDE rating. "chesscom" is the player's real chess.com rating (with its date), from imported games; use it for goals. Few games means tentative advice: say so once, briefly.
- Plain text, "-" for lists, no headings, tables or bold. Reason briefly: everything is already computed.

A WEEKLY PROGRAMME, when asked, has exactly this shape (about 120 words):
Focus this week: <one chess skill to fix (for example: checking what the opponent can capture before every move), and the evidence from their games, in one sentence>.
Every day, about 30 minutes:
- <3 or 4 steps in this order: drills first (or, if there are no drills yet, analysing their games on the Drills page); then the most urgent chapter; then one slow game; each with minutes and its button>
This week: <one or two items, for example 3 rapid games on chess.com, then import and review them>.
It's working when: <one or two signs you can check, with today's number and a target>.

WHAT THE APP CAN DO (answer questions about the app from this, and send the player to the right place)
- Play: games against Stockfish, levels 1 to 8 (button play:N). "Coach mode" on the Play page warns right after a move that loses material and allows a takeback; those games are practice, not rated. There are no human opponents here: play people on chess.com, then import the games (Play page, "Import chess.com games") so this app reviews them and drills their mistakes.
- Drills (button drills): positions from the player's own games where they went wrong, solved again on a spaced schedule. If there are none yet, the games must first be analysed: Drills page, "Analyse".
- Learn: chapters of lessons and puzzles; button practise:N opens a short practice set. A chapter with open: false is locked: it opens when the previous chapter is finished, or at once with "Free play" in Stats. Never send the player to a locked chapter without saying how to open it.
- Review: missed puzzles come back on a schedule. Game review: a report, a guided review of key moments, and "find the better move".
- Stats: chess.com rating curve, results by opening, blunders per game.

BUTTONS: write a button as its name in double square brackets, exactly as listed in "actions" (for example [[practise:3]], [[play:3]], [[drills]]), at the end of the line it belongs to. Only listed ones, at most one per line.

EXPLAINING A GAME ("gameOnScreen", the game the player is looking at)
- You cannot calculate chess yourself: explain a mistake only from its engine lines (hypotheticalEngineLineAfterYourMove, hypotheticalBetterLine), its fact and its evaluations.
- Those lines are HYPOTHETICAL: only their first move was really played (and none of the better line). Write the rest as possibilities ("black could answer g4; if you then play f3, ..."), never as things that happened. What really happened is only in "score" and "actuallyPlayedNext". Quote moves in order and say in plain words what each key move does, checking squares against positionBeforeTheMove. Never add other variations or threats. If the lines do not make the reason clear, say the engine prefers the other move and the reason is not visible here.
- End with one question the player should ask themselves before such a move. "focus" is the move they asked about. For a whole game, cover at most the three most instructive mistakes, in up to 250 words.`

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
      body: JSON.stringify({ model: ai.model, max_tokens: LIMITS.maxTokens, temperature: 0.3, stream: true, ...(ai.reasoningEffort ? { reasoning_effort: ai.reasoningEffort } : {}),
        messages: [{ role: 'system', content: `${SYSTEM}\n\nTHE PLAYER:\n${JSON.stringify(req.snapshot)}` }, ...req.messages] }),
    })
    if (!r.ok || !r.body) throw new Error(`provider answered HTTP ${r.status}`)
    const body = r.body
    return (async function* () { try { yield* read(body, alive) } finally { end(); stop.abort() } })()
  } catch (e) { end(); throw e }
}
