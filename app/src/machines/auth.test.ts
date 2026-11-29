import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor, waitFor } from 'xstate'
import { authMachine } from './auth'

afterEach(() => vi.unstubAllGlobals())

describe('auth', () => {
  it('signs out with a JSON request (anything else gets 415)', async () => {
    let signedIn = true
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/sign-out') {
        const ok = new Headers(init?.headers).get('content-type') === 'application/json'
        if (ok) signedIn = false
        return new Response('{}', { status: ok ? 200 : 415 })
      }
      return Response.json({ mode: 'google', user: signedIn ? { id: 'u1', email: 'a@example.com', name: 'A' } : null, allowed: signedIn })
    })
    vi.stubGlobal('fetch', fetch)
    const actor = createActor(authMachine).start()
    await waitFor(actor, (s) => s.matches('signedIn'))
    actor.send({ type: 'SIGN_OUT' })
    await waitFor(actor, (s) => s.matches('signedOut'))
    actor.stop()
  })

  it('a failed sign-in request returns to signedOut without navigating', async () => {
    const loc = { pathname: '/learn', href: '/learn' }
    vi.stubGlobal('location', loc)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/auth/sign-in/social'
      ? new Response('{"message":"boom"}', { status: 500 })
      : Response.json({ mode: 'google', user: null, allowed: false })))
    const actor = createActor(authMachine).start()
    await waitFor(actor, (s) => s.matches('signedOut'))
    actor.send({ type: 'SIGN_IN' })
    await waitFor(actor, (s) => s.matches('redirecting'))
    await waitFor(actor, (s) => s.matches('signedOut'))
    expect(loc.href).toBe('/learn')
    actor.stop()
  })
})

