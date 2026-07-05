import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthError, Result } from '../core/types'
import { runAdapterContractTests } from './contract'
import { createMockAdapter } from './mock'

// Reusable adapter contract suite (SPEC §10) — the mock is its reference
// adapter, so the contract's default seed matches it. The code backdoor lets
// the round-trip test verify a real code end-to-end.
runAdapterContractTests('mock', async () => {
  const { adapter, controls } = createMockAdapter({ latencyMs: 0 })
  return { adapter, seed: { getVerificationCode: () => controls.getVerificationCode() } }
})

function unwrapOk<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok result, got error '${result.error.code}'`)
  return result.data
}

function unwrapError<T>(result: Result<T>): AuthError {
  if (result.ok) throw new Error('expected error result, got ok')
  return result.error
}

/** A 6-digit code guaranteed to differ from `code`. */
const wrongCodeFor = (code: string): string => (code === '000000' ? '111111' : '000000')

describe('mock adapter', () => {
  beforeEach(() => {
    // Codes are console.info'd by design (the demo "inbox"); keep output clean.
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const make = () => createMockAdapter({ latencyMs: 0 })

  describe('lookup routing', () => {
    it('routes the seeded password user to existing with the password method', async () => {
      const { adapter } = make()
      const outcome = unwrapOk(await adapter.lookup('demo@example.com'))
      expect(outcome).toEqual({ status: 'existing', methods: ['password'] })
    })

    it('routes the seeded passwordless user to existing with the otp method', async () => {
      const { adapter } = make()
      const outcome = unwrapOk(await adapter.lookup('code@example.com'))
      expect(outcome).toEqual({ status: 'existing', methods: ['otp'] })
    })

    it('routes any acme-corp.com address to sso, normalizing the input', async () => {
      const { adapter } = make()
      const outcome = unwrapOk(await adapter.lookup('  Somebody@ACME-CORP.com '))
      expect(outcome).toEqual({
        status: 'sso',
        url: 'https://sso.example.com/acme',
        provider: 'Okta (demo)',
      })
    })

    it('routes unknown addresses to new', async () => {
      const { adapter } = make()
      const outcome = unwrapOk(await adapter.lookup('somebody-new@example.com'))
      expect(outcome).toEqual({ status: 'new' })
    })
  })

  describe('password sign-in', () => {
    it('returns a session for the seeded credentials', async () => {
      const { adapter } = make()
      const data = unwrapOk(
        await adapter.signIn({ email: 'demo@example.com', password: 'password123' }),
      )
      if (!('session' in data)) throw new Error('expected a session, got requiresVerification')
      expect(data.session).toMatchObject({ email: 'demo@example.com' })
    })

    it('is existence-neutral: wrong password, unknown account, and passwordless account fail alike', async () => {
      const { adapter } = make()
      const results = await Promise.all([
        adapter.signIn({ email: 'demo@example.com', password: 'wrong-password' }),
        adapter.signIn({ email: 'nobody@example.com', password: 'password123' }),
        adapter.signIn({ email: 'code@example.com', password: 'password123' }),
      ])
      for (const result of results) {
        expect(unwrapError(result).code).toBe('invalid-credentials')
      }
    })
  })

  describe('sign-up and verification codes', () => {
    it('requires verification and issues a 6-digit code', async () => {
      const { adapter, controls } = make()
      const data = unwrapOk(
        await adapter.signUp({ email: 'new@example.com', password: 'a-long-passphrase' }),
      )
      expect(data).toEqual({ requiresVerification: true, resendAfterSec: 30 })
      expect(controls.getVerificationCode()).toMatch(/^\d{6}$/)
    })

    it('verifies the correct code, returns a session, and consumes the code', async () => {
      const { adapter, controls } = make()
      await adapter.signUp({ email: 'new@example.com', password: 'a-long-passphrase' })
      const code = controls.getVerificationCode()!
      const data = unwrapOk(await adapter.verifyCode!({ email: 'new@example.com', code }))
      expect(data.session).toMatchObject({ email: 'new@example.com' })
      expect(controls.getVerificationCode()).toBeNull()
    })

    it('creates the account only after verification', async () => {
      const { adapter, controls } = make()
      await adapter.signUp({ email: 'new@example.com', password: 'a-long-passphrase' })
      expect(unwrapOk(await adapter.lookup('new@example.com'))).toEqual({ status: 'new' })

      const code = controls.getVerificationCode()!
      unwrapOk(await adapter.verifyCode!({ email: 'new@example.com', code }))
      expect(unwrapOk(await adapter.lookup('new@example.com'))).toEqual({
        status: 'existing',
        methods: ['password'],
      })
      const signedIn = unwrapOk(
        await adapter.signIn({ email: 'new@example.com', password: 'a-long-passphrase' }),
      )
      expect('session' in signedIn).toBe(true)
    })

    it('rejects a weak sign-up password without issuing a code', async () => {
      const { adapter, controls } = make()
      const error = unwrapError(
        await adapter.signUp({ email: 'new@example.com', password: 'short' }),
      )
      expect(error.code).toBe('weak-password')
      expect(controls.getVerificationCode()).toBeNull()
    })

    it('reports the 30s resend cooldown from sendCode', async () => {
      const { adapter } = make()
      const data = unwrapOk(await adapter.sendCode!('code@example.com'))
      expect(data).toEqual({ resendAfterSec: 30 })
    })

    it('issues a fresh random code per send, invalidating the previous one', async () => {
      const { adapter, controls } = make()
      await adapter.sendCode!('code@example.com')
      const first = controls.getVerificationCode()!
      await adapter.sendCode!('code@example.com')
      const second = controls.getVerificationCode()!
      expect(second).toMatch(/^\d{6}$/)
      expect(second).not.toBe(first) // 1-in-1e6 collision accepted
      const data = unwrapOk(await adapter.verifyCode!({ email: 'code@example.com', code: second }))
      expect(data.session).toBeDefined()
    })

    it('expires the code after 3 wrong attempts, then rejects even the correct code', async () => {
      const { adapter, controls } = make()
      await adapter.sendCode!('code@example.com')
      const code = controls.getVerificationCode()!
      const wrong = wrongCodeFor(code)
      const attempt = () => adapter.verifyCode!({ email: 'code@example.com', code: wrong })

      expect(unwrapError(await attempt()).code).toBe('invalid-code')
      expect(unwrapError(await attempt()).code).toBe('invalid-code')
      expect(unwrapError(await attempt()).code).toBe('expired-code')
      expect(controls.getVerificationCode()).toBeNull()

      const result = await adapter.verifyCode!({ email: 'code@example.com', code })
      expect(unwrapError(result).code).toBe('expired-code')
    })

    it('rejects a code sent to a different address', async () => {
      const { adapter, controls } = make()
      await adapter.sendCode!('code@example.com')
      const code = controls.getVerificationCode()!
      const result = await adapter.verifyCode!({ email: 'other@example.com', code })
      expect(unwrapError(result).code).toBe('expired-code')
    })
  })

  describe('password reset', () => {
    it('is existence-neutral: resolves ok for unknown addresses too', async () => {
      const { adapter } = make()
      expect((await adapter.requestPasswordReset!('demo@example.com')).ok).toBe(true)
      expect((await adapter.requestPasswordReset!('nobody@example.com')).ok).toBe(true)
    })
  })

  describe('controls', () => {
    it('failNextWith forces exactly one failure, then recovers', async () => {
      const { adapter, controls } = make()
      controls.failNextWith('network')
      expect(unwrapError(await adapter.lookup('demo@example.com')).code).toBe('network')
      expect(unwrapOk(await adapter.lookup('demo@example.com')).status).toBe('existing')
    })

    it('failNextWith applies to any adapter method', async () => {
      const { adapter, controls } = make()
      controls.failNextWith('unknown')
      const result = await adapter.signIn({ email: 'demo@example.com', password: 'password123' })
      expect(unwrapError(result).code).toBe('unknown')
    })

    it('forced rate-limited failures carry retryAfterSec for the countdown copy', async () => {
      const { adapter, controls } = make()
      controls.failNextWith('rate-limited')
      const error = unwrapError(await adapter.lookup('demo@example.com'))
      expect(error.code).toBe('rate-limited')
      expect(error.retryAfterSec).toBeGreaterThan(0)
    })

    it('subscribe notifies on code changes until unsubscribed', async () => {
      const { adapter, controls } = make()
      let calls = 0
      const unsubscribe = controls.subscribe(() => {
        calls += 1
      })
      await adapter.sendCode!('demo@example.com')
      expect(calls).toBeGreaterThan(0)
      const seen = calls
      unsubscribe()
      await adapter.sendCode!('demo@example.com')
      expect(calls).toBe(seen)
    })

    it('reset restores the seeded state', async () => {
      const { adapter, controls } = make()
      await adapter.signUp({ email: 'new@example.com', password: 'a-long-passphrase' })
      await adapter.verifyCode!({
        email: 'new@example.com',
        code: controls.getVerificationCode()!,
      })
      controls.reset()
      expect(unwrapOk(await adapter.lookup('new@example.com'))).toEqual({ status: 'new' })
      expect(unwrapOk(await adapter.lookup('demo@example.com'))).toEqual({
        status: 'existing',
        methods: ['password'],
      })
      expect(controls.getVerificationCode()).toBeNull()
    })

    it('setLatency controls the response delay', async () => {
      const { adapter, controls } = createMockAdapter({ latencyMs: 120 })
      const slowStart = performance.now()
      await adapter.lookup('demo@example.com')
      expect(performance.now() - slowStart).toBeGreaterThanOrEqual(60) // 120ms ± a third

      controls.setLatency(0)
      const fastStart = performance.now()
      await adapter.lookup('demo@example.com')
      expect(performance.now() - fastStart).toBeLessThan(60)
    })
  })
})
