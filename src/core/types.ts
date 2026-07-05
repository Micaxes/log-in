/**
 * The contract between the headless core, the React layer, and any backend
 * adapter. Everything here is framework-agnostic plain TypeScript.
 */
import type { AuthCopy } from './copy'

export type StepId =
  | 'email'          // single email input (+ optional OAuth buttons in the UI)
  | 'signIn'         // existing account with password → password entry
  | 'signUp'         // new account → create password
  | 'verifyCode'     // 6-digit emailed code (sign-up verification OR passwordless sign-in)
  | 'forgotPassword' // confirm sending reset link
  | 'resetSent'      // reset request acknowledged (existence-neutral copy)
  | 'sso'            // domain uses SSO → interstitial + hand-off
  | 'success'        // terminal

export type AuthMethod = 'password' | 'otp' | 'sso'

/** Closed union. UIs map codes to copy; never render adapter messages. */
export type AuthErrorCode =
  | 'invalid-email'
  | 'invalid-credentials'   // generic on purpose (existence-neutral)
  | 'weak-password'
  | 'invalid-code'
  | 'expired-code'
  | 'rate-limited'
  | 'signup-disabled'
  | 'network'
  | 'unknown'

export interface AuthError {
  code: AuthErrorCode
  /** Seconds until retry allowed; only meaningful with 'rate-limited'. */
  retryAfterSec?: number
  /** Dev-facing detail for logs. NEVER rendered to users. */
  detail?: string
}

export type Result<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: AuthError }

/** Opaque to the template — whatever your backend returns. */
export interface Session { [key: string]: unknown }

export type LookupOutcome =
  | { status: 'existing'; methods?: AuthMethod[] }  // methods defaults to ['password']
  | { status: 'new' }
  | { status: 'sso'; url: string; provider?: string }

export type SignInData =
  | { session: Session }
  | { requiresVerification: true; resendAfterSec?: number }

/**
 * Backend port. Implement to connect any backend.
 * Methods RESOLVE with { ok:false, error } on failure — they never throw.
 * (The machine still catches rejections defensively and maps them to 'unknown'.)
 */
export interface AuthAdapter {
  /** Route the identifier. In enumeration-safe deployments, return
   *  { status:'existing', methods:['otp'] } for everyone and send a code. */
  lookup(email: string): Promise<Result<LookupOutcome>>
  signIn(input: { email: string; password: string }): Promise<Result<SignInData>>
  signUp(input: { email: string; password: string; name?: string }): Promise<Result<SignInData>>
  /** Verify an emailed code; used for sign-up verification AND otp sign-in. */
  verifyCode?(input: { email: string; code: string }): Promise<Result<{ session: Session }>>
  /** Send (or resend) a code. Must be existence-neutral in what it reveals. */
  sendCode?(email: string): Promise<Result<{ resendAfterSec?: number }>>
  requestPasswordReset?(email: string): Promise<Result>
}

export interface PasswordPolicy {
  minLength: number   // default 8 (NIST 800-63B: length beats composition)
  maxLength: number   // default 256 (allow passphrases)
  /** Optional extra project rules; empty by default. */
  custom?: Array<{ id: string; label: string; test: (pw: string) => boolean }>
}

export interface StrengthContext { email?: string; name?: string }

export interface AuthFlowConfig {
  adapter: AuthAdapter
  /** Called exactly once on success. Redirect, store session, etc. */
  onSuccess?: (session: Session, meta: { email: string; isNewUser: boolean }) => void
  /** Analytics / veto-free observation of step changes. */
  onStepChange?: (from: StepId, to: StepId) => void
  passwordPolicy?: Partial<PasswordPolicy>
  /** Swap in zxcvbn etc. Default: built-in heuristic (see password.ts). */
  assessStrength?: (pw: string, ctx: StrengthContext) => 0 | 1 | 2 | 3 | 4
  /** Fallback resend cooldown when the adapter doesn't return resendAfterSec. Default 30. */
  resendCooldownSec?: number
  copy?: Partial<AuthCopy>
}

export interface AuthFlowState {
  step: StepId
  direction: 1 | -1          // last navigation direction (UI slide direction)
  email: string
  pending: boolean           // adapter call in flight
  error: AuthError | null    // error attributed to the current step
  methods: AuthMethod[]      // from lookup ('existing' branch)
  ssoUrl: string | null
  ssoProvider: string | null
  resendAvailableAt: number | null  // epoch ms; null = resend allowed
  codeContext: 'signup' | 'signin' | null  // why we're on verifyCode
  isNewUser: boolean
  session: Session | null
}

export interface AuthFlow {
  getState(): AuthFlowState
  subscribe(fn: (s: AuthFlowState) => void): () => void
  readonly policy: PasswordPolicy
  submitEmail(email: string): Promise<void>
  /** Back to the email step from anywhere; aborts in-flight calls; keeps email. */
  editEmail(): void
  submitPassword(password: string): Promise<void>
  submitSignUp(input: { password: string; name?: string }): Promise<void>
  submitCode(code: string): Promise<void>
  resendCode(): Promise<void>
  goToForgotPassword(): void
  requestReset(): Promise<void>
  /** forgotPassword→signIn, resetSent→signIn. No-op elsewhere. */
  back(): void
  clearError(): void
  /** For UIs: report an externally-completed auth (passkey, OAuth). Enters 'success'. */
  completeExternally(session: Session, meta?: { isNewUser?: boolean }): void
}
