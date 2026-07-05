/**
 * Mock backend adapter — powers the demo and serves as the reference
 * implementation for the adapter contract suite (src/adapters/contract.ts).
 *
 * Seeded accounts:
 * - demo@example.com / password123  → existing, signs in with a password
 * - code@example.com                → existing, passwordless (emailed code)
 * - anyone@acme-corp.com            → routed to SSO ("Okta (demo)")
 *
 * No emails are sent: verification codes are printed with console.info and
 * exposed through `controls.getVerificationCode()`. Only one code is active
 * at a time; issuing a new one invalidates the previous one.
 */
import type {
  AuthAdapter,
  AuthError,
  AuthErrorCode,
  AuthMethod,
  LookupOutcome,
  Result,
  Session,
  SignInData,
} from '../core/types'

export interface MockUser {
  email: string
  password?: string
  /** Defaults to ['password'] when a password is given, otherwise ['otp']. */
  methods?: AuthMethod[]
}

export interface MockControls {
  /** The currently valid verification code, or null when none is pending. */
  getVerificationCode(): string | null
  /** Force the next adapter call — whichever method — to fail with `code`. */
  failNextWith(code: AuthErrorCode): void
  /** Base latency in ms; calls resolve after base ± a third jitter (600 → ±200). */
  setLatency(ms: number): void
  /** Restore seeded users; clear pending sign-ups, codes, and forced failures. */
  reset(): void
  /**
   * Change notifications for the pending verification code (issued, consumed,
   * expired, reset). Extension over SPEC §10 so the demo panel can render the
   * live code via useSyncExternalStore instead of polling. Returns unsubscribe.
   */
  subscribe(cb: () => void): () => void
}

const DEFAULT_LATENCY_MS = 600
const RESEND_AFTER_SEC = 30
const RATE_LIMIT_RETRY_SEC = 30
const MAX_CODE_ATTEMPTS = 3
const SSO_DOMAIN = 'acme-corp.com'
const SSO_URL = 'https://sso.example.com/acme'
const SSO_PROVIDER = 'Okta (demo)'

const DEFAULT_SEED_USERS: MockUser[] = [
  { email: 'demo@example.com', password: 'password123', methods: ['password'] },
  { email: 'code@example.com', methods: ['otp'] },
]

interface StoredUser {
  password?: string
  name?: string
  methods: AuthMethod[]
}

interface PendingCode {
  email: string
  code: string
  attemptsLeft: number
}

const normalize = (email: string): string => email.trim().toLowerCase()

const ok = <T>(data: T): Result<T> => ({ ok: true, data })

const fail = <T = null>(
  code: AuthErrorCode,
  detail?: string,
  retryAfterSec?: number,
): Result<T> => {
  const error: AuthError = { code }
  if (retryAfterSec !== undefined) error.retryAfterSec = retryAfterSec
  if (detail !== undefined) error.detail = detail
  return { ok: false, error }
}

function seedUserMap(seed: MockUser[]): Map<string, StoredUser> {
  const map = new Map<string, StoredUser>()
  for (const user of seed) {
    map.set(normalize(user.email), {
      password: user.password,
      methods: user.methods ?? (user.password !== undefined ? ['password'] : ['otp']),
    })
  }
  return map
}

export function createMockAdapter(
  opts: { latencyMs?: number; seedUsers?: MockUser[] } = {},
): { adapter: AuthAdapter; controls: MockControls } {
  const seed = opts.seedUsers ?? DEFAULT_SEED_USERS

  let latencyMs = opts.latencyMs ?? DEFAULT_LATENCY_MS
  let users = seedUserMap(seed)
  let pendingSignUps = new Map<string, { password: string; name?: string }>()
  let pendingCode: PendingCode | null = null
  let forcedFailure: AuthErrorCode | null = null
  const listeners = new Set<() => void>()

  const notify = (): void => {
    for (const listener of listeners) listener()
  }

  const sleep = (): Promise<void> =>
    new Promise((resolve) => {
      const jitter = (Math.random() * 2 - 1) * (latencyMs / 3)
      setTimeout(resolve, Math.max(0, Math.round(latencyMs + jitter)))
    })

  /** Applies latency, then a queued forced failure if any, then `handler`. */
  const respond = async <T>(handler: () => Result<T>): Promise<Result<T>> => {
    await sleep()
    if (forcedFailure !== null) {
      const code = forcedFailure
      forcedFailure = null
      return fail<T>(
        code,
        'mock: forced by controls.failNextWith',
        // Give rate-limit errors a countdown so the demo exercises that copy.
        code === 'rate-limited' ? RATE_LIMIT_RETRY_SEC : undefined,
      )
    }
    return handler()
  }

  const issueCode = (email: string): void => {
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')
    pendingCode = { email, code, attemptsLeft: MAX_CODE_ATTEMPTS }
    // Deliberate: the demo has no inbox, so the "email" lands in the console.
    console.info(`[mock adapter] verification code for ${email}: ${code}`)
    notify()
  }

  const clearCode = (): void => {
    pendingCode = null
    notify()
  }

  const createSession = (email: string): Session => ({
    token: `mock_${Math.random().toString(36).slice(2, 12)}`,
    userId: `usr_${email.replace(/[^a-z0-9]/gi, '_')}`,
    email,
    issuedAt: new Date().toISOString(),
  })

  const adapter: AuthAdapter = {
    lookup: (email) =>
      respond<LookupOutcome>(() => {
        const id = normalize(email)
        if (id.endsWith(`@${SSO_DOMAIN}`)) {
          return ok<LookupOutcome>({ status: 'sso', url: SSO_URL, provider: SSO_PROVIDER })
        }
        const user = users.get(id)
        return user
          ? ok<LookupOutcome>({ status: 'existing', methods: user.methods })
          : ok<LookupOutcome>({ status: 'new' })
      }),

    signIn: ({ email, password }) =>
      respond<SignInData>(() => {
        const user = users.get(normalize(email))
        // One error for unknown account, passwordless account, and wrong
        // password alike — existence-neutral on purpose (SPEC §11.8).
        if (user?.password === undefined || user.password !== password) {
          return fail('invalid-credentials')
        }
        return ok<SignInData>({ session: createSession(normalize(email)) })
      }),

    signUp: ({ email, password, name }) =>
      respond<SignInData>(() => {
        if (password.length < 8) {
          // The machine gates policy client-side; a real backend re-checks too.
          return fail('weak-password', 'mock: password must be at least 8 characters')
        }
        const id = normalize(email)
        // The account only materializes once the emailed code is verified.
        pendingSignUps.set(id, { password, name })
        issueCode(id)
        return ok<SignInData>({ requiresVerification: true, resendAfterSec: RESEND_AFTER_SEC })
      }),

    verifyCode: ({ email, code }) =>
      respond<{ session: Session }>(() => {
        const id = normalize(email)
        if (pendingCode === null || pendingCode.email !== id) {
          return fail('expired-code', 'mock: no active code for this address')
        }
        if (pendingCode.code !== code) {
          pendingCode.attemptsLeft -= 1
          if (pendingCode.attemptsLeft <= 0) {
            clearCode()
            return fail('expired-code', 'mock: attempt limit reached')
          }
          return fail('invalid-code')
        }
        clearCode()
        const pendingSignUp = pendingSignUps.get(id)
        if (pendingSignUp !== undefined) {
          users.set(id, {
            password: pendingSignUp.password,
            name: pendingSignUp.name,
            methods: ['password'],
          })
          pendingSignUps.delete(id)
        } else if (!users.has(id)) {
          // Verifying an unknown address provisions a passwordless account —
          // mirrors how enumeration-safe (code-first) deployments behave.
          users.set(id, { methods: ['otp'] })
        }
        return ok({ session: createSession(id) })
      }),

    sendCode: (email) =>
      respond(() => {
        // Existence-neutral: a code is "sent" whether or not the account exists.
        issueCode(normalize(email))
        return ok({ resendAfterSec: RESEND_AFTER_SEC })
      }),

    requestPasswordReset: () =>
      // Always resolves ok, regardless of whether the account exists.
      respond(() => ok(null)),
  }

  const controls: MockControls = {
    getVerificationCode: () => pendingCode?.code ?? null,
    failNextWith: (code) => {
      forcedFailure = code
    },
    setLatency: (ms) => {
      latencyMs = Math.max(0, ms)
    },
    reset: () => {
      users = seedUserMap(seed)
      pendingSignUps = new Map()
      pendingCode = null
      forcedFailure = null
      notify()
    },
    subscribe: (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
  }

  return { adapter, controls }
}
