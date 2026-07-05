# Adapters

`AuthAdapter` (defined in `src/core/types.ts`, reproduced in SPEC §3) is the
only surface between this template and your backend. This document explains
the contract method by method, gives the error-mapping table, ships two
complete reference implementations (Supabase and plain REST), and ends with
the server-side security checklist your backend must satisfy.

## 1. Ground rules

1. **Resolve, never throw.** Every method resolves with
   `{ ok: true, data }` or `{ ok: false, error }`. The machine defensively
   maps rejections to `{ code: 'unknown' }`, but a throwing adapter is a bug.
2. **Match on `error.code`, never on messages or HTTP status.** `AuthErrorCode`
   is a closed union; UIs map codes to copy and never render adapter messages
   (SPEC §11.15). Put vendor detail in `error.detail` — it is for logs and is
   never rendered (SPEC §11.7).
3. **`Session` is opaque.** `{ [key: string]: unknown }` — pass through
   whatever your backend returns; the template only hands it to `onSuccess`.
4. **Emails arrive normalized.** The machine trims and lowercases before any
   adapter call (`normalizeEmail` in `src/core/email.ts`).
5. **Be existence-neutral where the contract says so** — `sendCode` and
   `requestPasswordReset` must not reveal, by response shape *or timing*,
   whether an account exists (§7 checklist).

## 2. The contract, method by method

```ts
export interface AuthAdapter {
  lookup(email: string): Promise<Result<LookupOutcome>>
  signIn(input: { email: string; password: string }): Promise<Result<SignInData>>
  signUp(input: { email: string; password: string; name?: string }): Promise<Result<SignInData>>
  verifyCode?(input: { email: string; code: string }): Promise<Result<{ session: Session }>>
  sendCode?(email: string): Promise<Result<{ resendAfterSec?: number }>>
  requestPasswordReset?(email: string): Promise<Result>
}
```

### `lookup(email)` — route the identifier

Called by `submitEmail` after local normalization and syntax validation.
Returns one of:

- `{ status: 'existing', methods?: AuthMethod[] }` — account exists.
  `methods` defaults to `['password']` when omitted → the machine routes to
  `signIn`. If the only method is `'otp'`, the machine calls
  `sendCode(email)` and routes to `verifyCode` with `codeContext:'signin'`.
- `{ status: 'new' }` — routes to `signUp`.
- `{ status: 'sso', url, provider? }` — routes to the `sso` interstitial;
  `url` becomes the `Continue with SSO` link's `href`.

Errors keep the user on the `email` step with the mapped message. **This
method is the enumeration oracle in route mode** — it must sit behind the §7
rate limits and timing defenses, or return `{ status:'existing',
methods:['otp'] }` for everyone (code-first mode, §8).

### `signIn({ email, password })` — password sign-in

Called from the `signIn` step. Success is `SignInData`:

- `{ session }` → the machine enters `success` and fires `onSuccess` once.
- `{ requiresVerification: true, resendAfterSec? }` → the account needs email
  verification first; the machine routes to `verifyCode`
  (`codeContext:'signin'`) and starts the resend cooldown from
  `resendAfterSec` (falling back to `config.resendCooldownSec`, default 30).
  If your backend models "unconfirmed email" as an error (Supabase does),
  normalize it to this shape and trigger the verification send yourself — see
  §5.

Wrong password **and** unknown account both map to `invalid-credentials` —
one generic code, existence-neutral by design (SPEC §11.8).

### `signUp({ email, password, name? })` — create the account

Called from the `signUp` step, but only after the machine's local policy gate
passes (`weak-password` is produced client-side, without an adapter call, when
`PasswordPolicy` is unmet). Same `SignInData` result shape: return
`{ requiresVerification: true }` when your backend requires email
verification (→ `verifyCode` with `codeContext:'signup'`), or `{ session }`
to finish immediately. `name` is present only when the host sets
`collectName` on the React layer.

### `verifyCode({ email, code })` — redeem an emailed code

Optional in the type, required in practice if any of your flows can reach the
`verifyCode` step (OTP sign-in or sign-up verification — the same method
serves both; distinguish via your own state if the backend needs it).
`code` is exactly six digits (the machine refuses to submit anything else).
Success returns `{ session }`. Use `invalid-code` while attempts remain and
`expired-code` once the challenge is dead (expiry or attempt cap) — the copy
differs ("check the code or resend" vs "request a new one").

### `sendCode(email)` — send or resend a code

Called when an otp-only `lookup` routes to `verifyCode`, and by `resendCode`
(which the machine refuses to call while `pending` or before
`resendAvailableAt`). Return `resendAfterSec` to drive the cooldown — the
adapter's value always wins over the config fallback. Must be
existence-neutral: same result shape whether or not the account exists.

### `requestPasswordReset(email)` — reset link

Called from the `forgotPassword` step. Resolve `{ ok: true, data: null }`
even when no account exists — the `resetSent` copy is existence-neutral and
the response must be too. The only error worth surfacing is `rate-limited`.

## 3. Error mapping table

Map backend conditions to the closed union — when in doubt, `unknown` (the
user sees a generic retry message; `detail` carries the vendor code to logs):

| Backend condition | `AuthErrorCode` | Notes |
|---|---|---|
| Malformed / undeliverable email (server-side validation) | `invalid-email` | Core usually catches this first, with `detail: 'empty' \| 'syntax'` |
| Wrong password; unknown account at sign-in; banned or locked account | `invalid-credentials` | One generic code on purpose — never split "no such user" from "wrong password" |
| Password rejected by server policy or breach check | `weak-password` | Client gate runs first; server stays authoritative |
| Wrong OTP, attempts remaining | `invalid-code` | |
| OTP expired, attempt cap hit, or challenge invalidated | `expired-code` | |
| HTTP 429, send caps, verify caps, lockout backoff | `rate-limited` | Set `retryAfterSec` from `Retry-After` when available — the Alert renders a live countdown |
| Sign-ups closed (invite-only, maintenance) | `signup-disabled` | |
| Fetch threw, offline, DNS failure, gateway unreachable | `network` | |
| Everything else (5xx, unclassified vendor codes) | `unknown` | Keep the vendor code in `detail` |

## 4. Reference implementation: Supabase

Copy in as `src/adapters/supabase.ts` and adjust. Assumes
`@supabase/supabase-js` v2.

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AuthAdapter,
  AuthError,
  LookupOutcome,
  Result,
  Session,
  SignInData,
} from '../core/types'

/**
 * Supabase error code → template AuthErrorCode.
 * Match on `code`, never on `message` (messages are not stable API).
 */
function mapError(err: { code?: string; status?: number; message?: string } | null): AuthError {
  const code = err?.code
  switch (code) {
    case 'invalid_credentials':
      return { code: 'invalid-credentials', detail: code }
    case 'user_banned':
      // Existence-neutral: a lockout message would confirm the account exists.
      return { code: 'invalid-credentials', detail: code }
    case 'otp_expired':
      // Supabase conflates wrong and expired tokens under one code; the
      // template's 'invalid-code' copy ("check the code or resend") covers both.
      return { code: 'invalid-code', detail: code }
    case 'weak_password':
      return { code: 'weak-password', detail: code }
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
    case 'over_sms_send_rate_limit':
      return { code: 'rate-limited', detail: code }
    case 'signup_disabled':
    case 'email_provider_disabled':
      return { code: 'signup-disabled', detail: code }
    case 'email_address_invalid':
    case 'validation_failed':
      return { code: 'invalid-email', detail: code }
  }
  if (err?.status === 429) return { code: 'rate-limited', detail: code ?? 'status 429' }
  if (err?.message === 'Failed to fetch') return { code: 'network', detail: err.message }
  return { code: 'unknown', detail: code ?? err?.message }
}

/** Adapters must resolve, never throw (SPEC §3). */
async function guard<T>(fn: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await fn()
  } catch (e) {
    return { ok: false, error: { code: 'network', detail: String(e) } }
  }
}

export function createSupabaseAdapter(supabase: SupabaseClient): AuthAdapter {
  // verifyOtp/resend need to know whether the pending code confirms a
  // sign-up ('signup') or signs an existing user in ('email').
  let signUpPending = false

  return {
    lookup(email): Promise<Result<LookupOutcome>> {
      return guard<LookupOutcome>(async () => {
        // Supabase has no public existence-check API. Expose one yourself
        // (SECURITY DEFINER function called via rpc — SQL below), or skip
        // lookups entirely and run code-first mode (§8).
        const { data, error } = await supabase.rpc('auth_lookup', { email_input: email })
        if (error) return { ok: false, error: mapError(error) }
        return { ok: true, data: data as LookupOutcome }
      })
    },

    signIn({ email, password }): Promise<Result<SignInData>> {
      return guard<SignInData>(async () => {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) {
          if (error.code === 'email_not_confirmed') {
            // Normalize: the template models "confirm your email first" as a
            // successful call that requires verification. Trigger the send,
            // then let the machine route to verifyCode.
            const resent = await supabase.auth.resend({ type: 'signup', email })
            if (resent.error && resent.error.code !== 'over_email_send_rate_limit') {
              return { ok: false, error: mapError(resent.error) }
            }
            signUpPending = true
            return { ok: true, data: { requiresVerification: true, resendAfterSec: 60 } }
          }
          return { ok: false, error: mapError(error) }
        }
        signUpPending = false
        return { ok: true, data: { session: data.session as unknown as Session } }
      })
    },

    signUp({ email, password }): Promise<Result<SignInData>> {
      return guard<SignInData>(async () => {
        const { data, error } = await supabase.auth.signUp({ email, password })
        if (error) return { ok: false, error: mapError(error) }
        if (data.session) {
          // Email confirmations disabled in this project: signed in directly.
          return { ok: true, data: { session: data.session as unknown as Session } }
        }
        // Confirmations enabled: no session until the code round-trips.
        // Note Supabase is already existence-neutral here — if the email is
        // taken it returns an obfuscated user (empty identities) and emails
        // the real owner instead. Report requiresVerification either way.
        signUpPending = true
        return { ok: true, data: { requiresVerification: true, resendAfterSec: 60 } }
      })
    },

    verifyCode({ email, code }): Promise<Result<{ session: Session }>> {
      return guard<{ session: Session }>(async () => {
        const type = signUpPending ? 'signup' : 'email'
        const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type })
        if (error) return { ok: false, error: mapError(error) }
        if (!data.session) {
          return { ok: false, error: { code: 'unknown', detail: 'verifyOtp returned no session' } }
        }
        signUpPending = false
        return { ok: true, data: { session: data.session as unknown as Session } }
      })
    },

    sendCode(email): Promise<Result<{ resendAfterSec?: number }>> {
      return guard<{ resendAfterSec?: number }>(async () => {
        const { error } = signUpPending
          ? await supabase.auth.resend({ type: 'signup', email })
          : // OTP sign-in. Requires the "Magic Link"/OTP email template to
            // include {{ .Token }}. shouldCreateUser:false keeps lookup as the
            // only place accounts get routed.
            await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
        if (error) return { ok: false, error: mapError(error) }
        return { ok: true, data: { resendAfterSec: 60 } } // Supabase default inter-send window
      })
    },

    requestPasswordReset(email): Promise<Result> {
      return guard<null>(async () => {
        const { error } = await supabase.auth.resetPasswordForEmail(email)
        // Existence-neutral: only rate limiting surfaces; anything else is
        // logged by your error reporter, never shown.
        if (error && mapError(error).code === 'rate-limited') {
          return { ok: false, error: mapError(error) }
        }
        return { ok: true, data: null }
      })
    },
  }
}
```

The `auth_lookup` function the `lookup` method calls (route mode — pair with
the §7 checklist, or prefer §8):

```sql
-- SECURITY DEFINER so it can read auth.users. This IS the enumeration
-- oracle: rate-limit it at your gateway per the §7 table.
create or replace function auth_lookup(email_input text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from auth.users where email = lower(email_input)) then
    return jsonb_build_object('status', 'existing', 'methods', jsonb_build_array('password'));
  end if;
  return jsonb_build_object('status', 'new');
end;
$$;
```

## 5. Reference implementation: plain REST/fetch

The simplest possible protocol: the server speaks the `Result` shape natively,
the adapter validates and passes through. Copy in as `src/adapters/rest.ts`.

```ts
import type {
  AuthAdapter,
  AuthError,
  AuthErrorCode,
  LookupOutcome,
  Result,
  Session,
  SignInData,
} from '../core/types'

const ERROR_CODES: ReadonlySet<string> = new Set<AuthErrorCode>([
  'invalid-email',
  'invalid-credentials',
  'weak-password',
  'invalid-code',
  'expired-code',
  'rate-limited',
  'signup-disabled',
  'network',
  'unknown',
])

export interface RestAdapterOptions {
  /** Prefix for all endpoints. Default '/auth'. */
  baseUrl?: string
  fetchImpl?: typeof fetch
}

export function createRestAdapter(opts: RestAdapterOptions = {}): AuthAdapter {
  const base = opts.baseUrl ?? '/auth'
  // Bound: an unbound `fetch` reference throws "Illegal invocation" in some browsers.
  const f = opts.fetchImpl ?? fetch.bind(globalThis)

  async function post<T>(path: string, body: unknown): Promise<Result<T>> {
    let res: Response
    try {
      res = await f(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include', // session cookie set by the server
        body: JSON.stringify(body),
      })
    } catch (e) {
      return { ok: false, error: { code: 'network', detail: String(e) } }
    }

    if (res.status === 429) {
      const retryAfterSec = Number(res.headers.get('Retry-After')) || undefined
      return { ok: false, error: { code: 'rate-limited', retryAfterSec } }
    }

    let json: unknown
    try {
      json = await res.json()
    } catch {
      return { ok: false, error: { code: 'unknown', detail: `non-JSON response, status ${res.status}` } }
    }

    // The server speaks the Result shape; clamp out-of-union codes to 'unknown'
    // so a newer server can never crash an older client.
    const r = json as { ok: boolean; data?: T; error?: AuthError }
    if (r.ok) return { ok: true, data: r.data as T }
    const code = r.error && ERROR_CODES.has(r.error.code) ? r.error.code : 'unknown'
    return { ok: false, error: { ...r.error, code } }
  }

  return {
    lookup: (email) => post<LookupOutcome>('/identify', { email }),
    signIn: (input) => post<SignInData>('/login', input),
    signUp: (input) => post<SignInData>('/signup', input),
    verifyCode: (input) => post<{ session: Session }>('/verify', input),
    sendCode: (email) => post<{ resendAfterSec?: number }>('/send-code', { email }),
    requestPasswordReset: (email) => post<null>('/reset', { email }),
  }
}
```

### Express handler sketch

The server side of the same protocol, with the §7 timing defenses inlined.
The `declare function` stubs mark where your data layer plugs in.

```ts
import { Router, type Request, type Response } from 'express'
import * as argon2 from 'argon2'

// ── wire these to your data layer ──────────────────────────────────────────
declare function findUser(email: string): Promise<{
  id: string
  passwordHash: string
  methods: Array<'password' | 'otp'>
} | null>
declare function findSsoConnection(domain: string): Promise<{ url: string; provider?: string } | null>
declare function createUser(email: string, passwordHash: string): Promise<{ id: string }>
declare function createSession(res: Response, userId: string): Promise<Record<string, unknown>>
/** Generates the code with a CSPRNG (crypto.randomInt — §7.9); stores only a hash of the
 *  code; 10-minute expiry; queues the email and returns immediately. */
declare function issueOtp(email: string): Promise<void>
/** Constant-time compare; ≤5 attempts per challenge; honors the 2 most recent unexpired codes. */
declare function checkOtp(email: string, code: string): Promise<
  { status: 'ok'; userId: string } | { status: 'invalid' } | { status: 'expired' }
>
declare function queueEmail(kind: 'already-registered' | 'reset', email: string): Promise<void>
/** e.g. express-rate-limit / your gateway. Limits per the §7 table. */
declare function rateLimit(name: 'identify' | 'login' | 'otp-verify' | 'send' | 'reset'):
  (req: Request, res: Response, next: () => void) => void
// ────────────────────────────────────────────────────────────────────────────

export const auth = Router()

const MIN_RESPONSE_MS = 200
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Fixed response-time floor — a floor, not random jitter (jitter averages
 *  out under repeated sampling). Apply to every existence-adjacent route. */
async function floored<T>(work: Promise<T>): Promise<T> {
  const [result] = await Promise.all([work, delay(MIN_RESPONSE_MS)])
  return result
}

/** Precomputed at boot: verification work runs even when the user doesn't
 *  exist, so hit and miss take the same time. (Vendure GHSA-6f65-4fv2-wwch
 *  measured 166ms vs 0.6ms without this — trivially measurable.) */
const DUMMY_HASH = argon2.hash('dummy-password-for-timing')

auth.post('/auth/identify', rateLimit('identify'), async (req, res) => {
  const email = String(req.body.email ?? '').trim().toLowerCase()
  const data = await floored((async () => {
    const sso = await findSsoConnection(email.split('@')[1] ?? '')
    if (sso) return { status: 'sso' as const, url: sso.url, provider: sso.provider }
    const user = await findUser(email)
    if (user) return { status: 'existing' as const, methods: user.methods }
    return { status: 'new' as const }
  })())
  res.json({ ok: true, data }) // 200 + same schema on every branch (response parity)
})

auth.post('/auth/login', rateLimit('login'), async (req, res) => {
  const { email, password } = req.body as { email: string; password: string }
  const data = await floored((async () => {
    const user = await findUser(email)
    // Dummy verify on miss: identical hashing work for hit and miss.
    const valid = await argon2.verify(user?.passwordHash ?? (await DUMMY_HASH), password)
    if (!user || !valid) return null
    return { session: await createSession(res, user.id) }
  })())
  if (!data) {
    // 200 with ok:false — keep the HTTP layer identical across branches too.
    res.json({ ok: false, error: { code: 'invalid-credentials' } })
    return
  }
  res.json({ ok: true, data })
})

auth.post('/auth/signup', rateLimit('send'), async (req, res) => {
  const { email, password } = req.body as { email: string; password: string }
  if (password.length < 8 || password.length > 256) {
    res.json({ ok: false, error: { code: 'weak-password' } })
    return
  }
  const data = await floored((async () => {
    // Hash unconditionally so both branches do identical heavy work (§7.2):
    // the 200ms floor only masks work that finishes inside it, and a
    // production argon2id hash alone can exceed it.
    const passwordHash = await argon2.hash(password)
    const existing = await findUser(email)
    if (existing) {
      // Existence-neutral in shape *and* timing: same response as a fresh
      // sign-up. The *email* differs — the real owner gets "you already
      // have an account".
      await queueEmail('already-registered', email)
    } else {
      await createUser(email, passwordHash)
      await issueOtp(email) // queued — async email dispatch, returns immediately
    }
    return { requiresVerification: true, resendAfterSec: 30 }
  })())
  res.json({ ok: true, data })
})

auth.post('/auth/verify', rateLimit('otp-verify'), async (req, res) => {
  const { email, code } = req.body as { email: string; code: string }
  const outcome = await floored(checkOtp(email, code))
  if (outcome.status !== 'ok') {
    res.json({
      ok: false,
      error: { code: outcome.status === 'expired' ? 'expired-code' : 'invalid-code' },
    })
    return
  }
  res.json({ ok: true, data: { session: await createSession(res, outcome.userId) } })
})

auth.post('/auth/send-code', rateLimit('send'), async (req, res) => {
  const email = String(req.body.email ?? '').trim().toLowerCase()
  await floored(issueOtp(email)) // sends only if deliverable; response identical either way
  res.json({ ok: true, data: { resendAfterSec: 30 } })
})

auth.post('/auth/reset', rateLimit('reset'), async (req, res) => {
  const email = String(req.body.email ?? '').trim().toLowerCase()
  await floored(queueEmail('reset', email)) // no-op internally when no account
  res.json({ ok: true, data: null })
})
```

## 6. The mock adapter: the contract reference

`src/adapters/mock.ts` (`createMockAdapter`) is the executable reference for
everything above — read it alongside this document. Seeded state:
`demo@example.com` / `password123` (methods `['password']`),
`code@example.com` (methods `['otp']` — the passwordless path), any
`*@acme-corp.com` → SSO (`https://sso.example.com/acme`, provider
"Okta (demo)"). `MockControls` exposes `getVerificationCode()`,
`failNextWith(code)`, `setLatency(ms)`, `reset()` for demos and tests.
One deliberate simplification: the mock draws its codes with `Math.random()` —
fine for a demo whose codes are exposed in the panel anyway, but real backends
must generate OTPs with a CSPRNG (§7.9); don't transliterate that line.

Every adapter — including yours — must pass the contract suite:

```ts
// src/adapters/supabase.test.ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { runAdapterContractTests } from './contract'
import { createSupabaseAdapter } from './supabase'

declare function makeTestClient(): SupabaseClient // your test-project client

runAdapterContractTests('supabase', async () => ({
  adapter: createSupabaseAdapter(makeTestClient()),
  // see src/adapters/contract.ts for the optional seed shape
}))
```

It asserts result shapes (never throws, proper `ok`/`error` unions), lookup
routing for seeded users, wrong password → `invalid-credentials`, and the
code round-trip when `sendCode` is present. The mock runs it in
`src/adapters/mock.test.ts`.

## 7. Server-side security checklist (route mode)

This template defaults to **route mode** — `lookup` visibly branches
sign-in vs sign-up, which is an account-existence oracle by construction
(deliberate deviation #1, SPEC §14). Shipping route mode without the
following server-side measures is negligent, not minimal:

1. **Rate limits** (return `429` + `Retry-After`; the adapters above map that
   to `rate-limited` with `retryAfterSec`):

   | Endpoint | Limit |
   |---|---|
   | lookup / identify | 10/min per IP; 50/hr per IP sustained; 5/hr per email |
   | password sign-in | 5 per account, then exponential backoff |
   | OTP send | 3 per 15 min per email (server cap 5/hr regardless of client) |
   | OTP verify | 5 attempts per challenge, then invalidate |
   | reset send | 3/hr per email |

2. **Dummy hash on miss.** Precompute one static hash at boot and verify the
   submitted password against it when the user doesn't exist (see the login
   handler in §5). Never `if (!user) return` early — the timing difference is
   trivially measurable. The same work-equalization rule applies to sign-up:
   hash the submitted password on both branches (see the §5 signup handler) —
   the response floor is not a substitute for equal work.
3. **Minimum-response-time floor** (200ms) on identify/login/reset/send: a
   **fixed** floor via `Promise.all([work, delay(200)])`, not random jitter —
   jitter averages out under repeated sampling.
4. **Async email dispatch.** All OTP/reset sends go to a queue; the handler
   returns immediately. Synchronous SMTP adds hundreds of milliseconds *only
   for real accounts* — a perfect oracle.
5. **Constant-time comparison** (`crypto.timingSafeEqual` or your hash
   library's verify) for every token and OTP check.
6. **HTTP response parity.** Same status code, same JSON schema, same headers
   for both branches of every existence-adjacent endpoint. Diff the *full*
   response, not the prose.
7. **Lockout without oracles.** Key failed-attempt counters to the *submitted
   identifier string* (nonexistent emails hit the same wall). Escalate:
   5 failures → CAPTCHA → time-boxed exponential backoff (1s, doubling).
   Never silent hard lock (attacker-triggered DoS); `Forgot password?` always
   bypasses lockout; notify the account owner by email on lockout.
8. **Reset-token hardening.** ≥128 bits from a CSPRNG; store only its hash;
   30-minute expiry; single-use; invalidated on use, on reissue, and on
   password change. Reset page sets `Referrer-Policy: no-referrer`. No state
   change until the token round-trips. On success: invalidate all other
   sessions.
9. **OTP rules.** 6 digits from a CSPRNG (`crypto.randomInt(0, 1_000_000)` —
   never `Math.random()`, whose xorshift128+ state is recoverable from a few
   observed outputs); 10-minute expiry stated in the email body
   ("This code expires in 10 minutes."); max 5 attempts per challenge, then
   invalidate; honor the **2 most recent** unexpired codes (out-of-order
   email delivery) — issuing a third invalidates the first.
10. **Bot detection.** Pair route mode with CAPTCHA/bot detection on the
    identify endpoint — rate limits alone don't stop distributed enumeration.

## 8. Code-first mode: enumeration-safe, same template

If you can't accept the route-mode leak, run the **code-first** flow the
research brief prefers — no template changes, purely an adapter decision:
`lookup` returns the same answer for everyone, and a code is always sent.

```ts
import type { AuthAdapter, Result, Session } from '../core/types'

declare function apiSendCode(email: string): Promise<Result<{ resendAfterSec?: number }>>
declare function apiVerifyCode(email: string, code: string): Promise<Result<{ session: Session }>>

export function createCodeFirstAdapter(): AuthAdapter {
  return {
    async lookup() {
      // Everyone is 'existing' with only 'otp': the machine immediately calls
      // sendCode and shows verifyCode. No existence signal ever leaves the
      // server, because there is nothing to branch on.
      return { ok: true, data: { status: 'existing', methods: ['otp'] } }
    },
    async sendCode(email) {
      // ALWAYS sends: real accounts get a sign-in code; unknown addresses get
      // a sign-up verification code. Identical response either way.
      return apiSendCode(email)
    },
    async verifyCode({ email, code }) {
      // Server-side, verification doubles as email verification: create the
      // account on first successful verify of an unknown address.
      return apiVerifyCode(email, code)
    },
    // Unreachable in this mode: the machine only calls signIn from the signIn
    // step ('password' in methods) and signUp after a 'new' lookup — neither
    // occurs. Present because the interface requires them.
    async signIn() {
      return { ok: false, error: { code: 'unknown', detail: 'unreachable in code-first mode' } }
    },
    async signUp() {
      return { ok: false, error: { code: 'unknown', detail: 'unreachable in code-first mode' } }
    },
  }
}
```

Notes:

- The user experience is: email → `Check your email` → code → in. The
  sign-in/sign-up distinction appears only *after* verification, visible only
  to the legitimate inbox owner.
- The machine reaches `success` through the `codeContext:'signin'` path for
  everyone, so `onSuccess`'s `meta.isNewUser` is not meaningful in this mode —
  carry the new-vs-returning flag inside your opaque `Session` payload and
  branch onboarding server-side.
- Server rules still apply: mint a real challenge even for unknown addresses,
  keep §7's OTP rules and response parity, and offer `Use password instead`
  UX later if you want to reduce friction for password users (host-level
  addition).
