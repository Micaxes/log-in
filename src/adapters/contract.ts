/**
 * Reusable vitest contract suite that ANY AuthAdapter must pass. Wire it up
 * in a test file:
 *
 *   import { runAdapterContractTests } from './contract'
 *   runAdapterContractTests('mock', async () => {
 *     const { adapter, controls } = createMockAdapter({ latencyMs: 0 })
 *     return { adapter, seed: { getVerificationCode: () => controls.getVerificationCode() } }
 *   })
 *
 * `make` is awaited before every test, so return a FRESH adapter each time.
 * Seed defaults match the reference mock adapter (SPEC §10); adapters with
 * different fixtures pass their own seed. Set a seed email to null to skip
 * its routing test (e.g. newEmail: null for enumeration-safe adapters that
 * route everyone to 'existing' + otp).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { AuthAdapter, AuthErrorCode, Result } from '../core/types'

export interface AdapterContractSeed {
  /** Verified account that signs in with a password. */
  existingEmail: string
  /** The correct password for existingEmail. */
  existingPassword: string
  /** Account whose only sign-in method is an emailed code; null to skip. */
  otpEmail: string | null
  /** Email on an SSO-routed domain; null to skip. */
  ssoEmail: string | null
  /** Email guaranteed to have no account (routes to 'new'); null to skip. */
  newEmail: string | null
  /**
   * Test backdoor returning the code last sent to an email (or null).
   * When provided, the code round-trip test verifies a real code end-to-end;
   * otherwise only the wrong-code rejection shape is checked.
   */
  getVerificationCode?: (email: string) => string | null
}

/** Defaults mirror the seeded users of src/adapters/mock.ts (SPEC §10). */
const DEFAULT_SEED: AdapterContractSeed = {
  existingEmail: 'demo@example.com',
  existingPassword: 'password123',
  otpEmail: 'code@example.com',
  ssoEmail: 'someone@acme-corp.com',
  newEmail: 'brand-new-user@example.com',
}

const ERROR_CODES: readonly AuthErrorCode[] = [
  'invalid-email',
  'invalid-credentials',
  'weak-password',
  'invalid-code',
  'expired-code',
  'rate-limited',
  'signup-disabled',
  'network',
  'unknown',
]

/** Asserts the Result union shape: ok+data, or a closed-union error code. */
function expectResult(result: Result<unknown>): void {
  expect(result).toBeTypeOf('object')
  if (result.ok) {
    expect(result).toHaveProperty('data')
  } else {
    expect(ERROR_CODES).toContain(result.error.code)
  }
}

export function runAdapterContractTests(
  name: string,
  make: () => Promise<{ adapter: AuthAdapter; seed?: Partial<AdapterContractSeed> }>,
): void {
  describe(`adapter contract: ${name}`, () => {
    let adapter: AuthAdapter
    let seed: AdapterContractSeed

    beforeEach(async () => {
      const made = await make()
      adapter = made.adapter
      seed = { ...DEFAULT_SEED, ...made.seed }
    })

    it('lookup resolves with a typed Result for any input (never throws)', async () => {
      expectResult(await adapter.lookup(seed.existingEmail))
      expectResult(await adapter.lookup('nobody-here@nowhere.example'))
      expectResult(await adapter.lookup(''))
    })

    it("routes the seeded password account to 'existing'", async () => {
      const result = await adapter.lookup(seed.existingEmail)
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.data.status).toBe('existing')
        if (result.data.status === 'existing' && result.data.methods !== undefined) {
          expect(Array.isArray(result.data.methods)).toBe(true)
          expect(result.data.methods).toContain('password')
        }
      }
    })

    it("routes an unknown email to 'new'", async () => {
      if (seed.newEmail === null) return // enumeration-safe adapter: skipped by seed
      const result = await adapter.lookup(seed.newEmail)
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.data.status).toBe('new')
    })

    it("routes an otp-only account to 'existing' with methods ['otp']", async () => {
      if (seed.otpEmail === null) return // skipped by seed
      const result = await adapter.lookup(seed.otpEmail)
      expect(result.ok).toBe(true)
      if (result.ok && result.data.status === 'existing') {
        expect(result.data.methods).toContain('otp')
        expect(result.data.methods).not.toContain('password')
      } else if (result.ok) {
        expect(result.data.status).toBe('existing')
      }
    })

    it("routes an SSO domain to 'sso' with a url", async () => {
      if (seed.ssoEmail === null) return // skipped by seed
      const result = await adapter.lookup(seed.ssoEmail)
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.data.status).toBe('sso')
        if (result.data.status === 'sso') expect(result.data.url).toMatch(/^https?:\/\//)
      }
    })

    it("rejects a wrong password with 'invalid-credentials' (existence-neutral)", async () => {
      const wrong = await adapter.signIn({
        email: seed.existingEmail,
        password: `definitely-wrong-${Date.now()}`,
      })
      expect(wrong.ok).toBe(false)
      if (!wrong.ok) expect(wrong.error.code).toBe('invalid-credentials')

      // Unknown account + any password must produce the SAME code — the
      // error must not disclose whether the account exists.
      const unknownUser = await adapter.signIn({
        email: 'nobody-here@nowhere.example',
        password: 'whatever-goes-here-1',
      })
      expect(unknownUser.ok).toBe(false)
      if (!unknownUser.ok) expect(unknownUser.error.code).toBe('invalid-credentials')
    })

    it('signs in the seeded account with the correct password', async () => {
      const result = await adapter.signIn({
        email: seed.existingEmail,
        password: seed.existingPassword,
      })
      expect(result.ok).toBe(true)
      if (result.ok) {
        const data = result.data
        const shapeOk = 'session' in data || ('requiresVerification' in data && data.requiresVerification === true)
        expect(shapeOk).toBe(true)
      }
    })

    it('signUp resolves with a typed Result (session or requiresVerification)', async () => {
      const email = seed.newEmail ?? `contract-signup-${Date.now()}@example.com`
      const result = await adapter.signUp({ email, password: 'a-long-unique-passphrase-42' })
      expectResult(result)
      if (result.ok) {
        expect('session' in result.data || 'requiresVerification' in result.data).toBe(true)
      }
    })

    it('round-trips an emailed code (when sendCode/verifyCode are implemented)', async () => {
      if (!adapter.sendCode || !adapter.verifyCode) return // optional capability
      const target = seed.otpEmail ?? seed.existingEmail

      const sent = await adapter.sendCode(target)
      expect(sent.ok).toBe(true)
      if (sent.ok && sent.data.resendAfterSec !== undefined) {
        expect(sent.data.resendAfterSec).toBeGreaterThanOrEqual(0)
      }

      if (seed.getVerificationCode) {
        const code = seed.getVerificationCode(target)
        expect(code).toMatch(/^\d{6}$/)
        if (code === null) return
        // A wrong code (guaranteed different from the real one) is rejected…
        const wrongCode = code === '000000' ? '000001' : '000000'
        const rejected = await adapter.verifyCode({ email: target, code: wrongCode })
        expect(rejected.ok).toBe(false)
        if (!rejected.ok) expect(['invalid-code', 'expired-code']).toContain(rejected.error.code)
        // …and the real code verifies to a session.
        const verified = await adapter.verifyCode({ email: target, code })
        expect(verified.ok).toBe(true)
        if (verified.ok) expect(verified.data.session).toBeTypeOf('object')
      } else {
        // No backdoor: assert the rejection shape only. (Accept an ok result
        // for the one-in-a-million random-code collision.)
        const result = await adapter.verifyCode({ email: target, code: '000000' })
        expectResult(result)
        if (!result.ok) expect(['invalid-code', 'expired-code']).toContain(result.error.code)
      }
    })

    it('requestPasswordReset is existence-neutral (when implemented)', async () => {
      if (!adapter.requestPasswordReset) return // optional capability
      const forExisting = await adapter.requestPasswordReset(seed.existingEmail)
      const forUnknown = await adapter.requestPasswordReset('nobody-here@nowhere.example')
      expect(forExisting.ok).toBe(true)
      expect(forUnknown.ok).toBe(true)
    })
  })
}
