# SPEC — Identifier-First Auth Flow Template

Authoritative implementation contract. Every file, export, CSS class, data
attribute, design token, and copy string is defined here. Implementers build
against this document and `docs/RESEARCH-BRIEF.md` (research rationale); where
the two differ, **this SPEC wins** — deviations from the brief are deliberate
and listed in §14.

## 1. Product summary

A sign-up/sign-in flow where the user first enters only an email address. The
system looks the email up and routes to **sign in** (password or emailed code),
**sign up** (create password → verify email), or **SSO** (enterprise domain).
Distributed as copy-into-your-project source: a zero-dependency TypeScript core
(state machine), a React reference UI, and a two-layer CSS design-token system
so any project re-skins it by editing one file.

## 2. File tree & ownership

```
log-in/
├── package.json / tsconfig.json / vite.config.ts / LICENSE / .gitignore   [done]
├── README.md                  — owner: docs-meta agent
├── AGENTS.md                  — owner: docs-meta agent
├── CLAUDE.md                  — owner: docs-meta agent (one line: points at AGENTS.md)
├── docs/
│   ├── SPEC.md                — this file [done]
│   ├── RESEARCH-BRIEF.md      — research synthesis [done]
│   ├── ARCHITECTURE.md        — owner: docs-deep agent
│   ├── THEMING.md             — owner: docs-deep agent
│   ├── ADAPTERS.md            — owner: docs-deep agent
│   └── UX-DECISIONS.md        — owner: docs-deep agent
├── src/
│   ├── core/                  — owner: core agent (zero runtime deps, no DOM/React imports)
│   │   ├── types.ts
│   │   ├── machine.ts
│   │   ├── email.ts
│   │   ├── password.ts
│   │   ├── copy.ts
│   │   ├── history.ts         — opt-in browser-history binding (the only DOM-touching core file)
│   │   ├── index.ts
│   │   ├── machine.test.ts
│   │   ├── email.test.ts
│   │   └── password.test.ts
│   ├── adapters/
│   │   ├── mock.ts            — owner: demo agent
│   │   └── contract.ts        — owner: core agent (reusable adapter contract test suite)
│   ├── react/                 — owner: react agent
│   │   ├── AuthFlow.tsx
│   │   ├── useAuthFlow.ts
│   │   ├── steps/
│   │   │   ├── EmailStep.tsx
│   │   │   ├── SignInStep.tsx
│   │   │   ├── SignUpStep.tsx
│   │   │   ├── VerifyCodeStep.tsx
│   │   │   ├── ForgotPasswordStep.tsx   (also exports ResetSentStep)
│   │   │   └── SuccessStep.tsx
│   │   ├── components/
│   │   │   ├── TextField.tsx
│   │   │   ├── PasswordField.tsx
│   │   │   ├── SubmitButton.tsx
│   │   │   ├── CodeInput.tsx
│   │   │   ├── EmailPill.tsx
│   │   │   ├── OAuthButtons.tsx
│   │   │   ├── Alert.tsx
│   │   │   ├── StepTransition.tsx
│   │   │   └── StrengthMeter.tsx
│   │   ├── AuthFlow.test.tsx
│   │   └── index.ts
│   ├── styles/                — owner: styles agent
│   │   ├── tokens.css
│   │   └── auth.css
│   └── test-setup.ts          [done]
└── demo/                      — owner: demo agent
    ├── index.html
    ├── main.tsx
    └── demo.css
```

## 3. Core: `src/core/types.ts` (the contract)

```ts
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
  /** Swap in zxcvbn etc. Default: built-in heuristic (see §6). */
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
```

## 4. Core: `src/core/machine.ts`

`export function createAuthFlow(config: AuthFlowConfig): AuthFlow`

Plain TS. Internal mutable state + listener set; each transition emits a fresh
immutable snapshot. Rules:

- **Stale-response guard**: monotonically increasing `seq` captured before each
  adapter call; response applies only if `seq` unchanged (a slow lookup for a
  previous email must not clobber the current step). `editEmail()` bumps `seq`.
- **Re-entrancy guard**: all `submit*`/`resend*` are no-ops while `pending`.
- `submitEmail`: normalize (trim, lowercase). Empty → error `invalid-email`
  (copy: "Enter your email to continue." — UI distinguishes empty vs malformed
  via `email.ts` helpers; core sets `invalid-email` either way, with
  `detail:'empty'|'syntax'`). Syntax-valid → `pending`, `adapter.lookup`:
  - `existing` with `password` in methods (or methods omitted) → `signIn`
  - `existing` with only `otp` → call `adapter.sendCode(email)`, then
    `verifyCode` with `codeContext:'signin'` (start cooldown from
    `resendAfterSec` ?? config fallback)
  - `new` → `signUp` (if adapter lacks `signUp`… not possible: required)
  - `sso` → `sso` step, store url/provider
  - error → stay on `email` with error
- `submitPassword`: empty → no-op (UI guards). Errors keep step.
  `requiresVerification` → `verifyCode`/`signin` context. Session → success.
- `submitSignUp`: local policy gate first (`weak-password` without an adapter
  call, `detail` lists unmet rule ids). Then `adapter.signUp`.
  `requiresVerification` → `verifyCode`/`signup` (start cooldown); session → success.
- `submitCode`: exactly 6 digits (else no-op). Success → success. Errors keep
  step. **The machine records the last rejected code and silently ignores a
  resubmission of the identical value** (auto-submit guard).
- `resendCode`: no-op while pending or before `resendAvailableAt`. Calls
  `sendCode`; success resets cooldown (adapter value wins) and sets a transient
  flag the UI reads via state change (implement as `resendAvailableAt` bump —
  UI announces "New code sent…" itself on successful resend resolution).
- `success` (terminal): set session/isNewUser, call `onSuccess` exactly once.
  `completeExternally` follows the same path.
- Directions: forward +1 (email→signIn/signUp/sso/verifyCode,
  signIn/signUp→verifyCode, any→success, signIn→forgotPassword→resetSent);
  backward −1 (`editEmail`, `back`).
- `onStepChange(from, to)` fires after state emit, on every step change.
- Every transition clears `error` unless the transition itself sets one.

`src/core/history.ts` — **opt-in** helper (default OFF; host routers often own
history): `export function bindHistory(flow: AuthFlow): () => void`. Pushes a
history entry per forward step; `popstate` → `editEmail()`/`back()` as
appropriate; returns unbind. No hash/URL changes (state-only entries).

## 5. Core: `src/core/email.ts`

```ts
export function normalizeEmail(email: string): string      // trim + lowercase all
export function isValidEmailSyntax(email: string): boolean  // pragmatic: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
export function suggestEmailCorrection(email: string): string | null
export const KNOWN_EMAIL_DOMAINS: string[]                   // exported so hosts can extend
```

Suggestion (mailcheck-style, run by the UI **on blur**, never per keystroke):
Damerau–Levenshtein distance ≤ 2 against `KNOWN_EMAIL_DOMAINS` (gmail.com,
googlemail.com, yahoo.com, ymail.com, hotmail.com, outlook.com, live.com,
msn.com, icloud.com, me.com, mac.com, aol.com, proton.me, protonmail.com,
gmx.com, gmx.de, mail.com, zoho.com, fastmail.com, hey.com, yandex.com, qq.com,
naver.com, 163.com, 126.com, web.de, orange.fr, wanadoo.fr, comcast.net,
verizon.net, att.net, btinternet.com, sbcglobal.net). Independent TLD fixes on
any domain: .con/.cmo/.co,/.vom/.xom→.com, .ent→.net, .ogr/.orgg→.org,
.co.ukk→.co.uk. Exact matches → null; never suggest when typed domain is itself
known. Ties broken by domain list order. Returns full corrected address.

## 6. Core: `src/core/password.ts`

```ts
export interface PasswordAssessment {
  score: 0 | 1 | 2 | 3 | 4
  label: string            // from copy.strength
  meetsPolicy: boolean
  unmet: Array<{ id: string; label: string }>   // unmet policy rules
}
export const DEFAULT_POLICY: PasswordPolicy     // { minLength: 8, maxLength: 256 }
export function assessPassword(pw: string, policy: PasswordPolicy, ctx?: StrengthContext,
                               scorer?: AuthFlowConfig['assessStrength']): PasswordAssessment
export function defaultStrengthScore(pw: string, ctx?: StrengthContext): 0|1|2|3|4
```

Built-in scorer (documented as a floor, not zxcvbn): length-dominant.
Penalties: membership in embedded top-~120 common-password list (case-insensitive,
also with trailing digits stripped, e.g. `password123` → `password`);
containing the email local part or name (≥4 chars, case-insensitive); single
character class; repeated runs (`aaaa`); straight sequences (`1234`, `abcd`,
`qwerty`/`asdf` keyboard rows). Score 4 requires length ≥ 12, no penalties, and
≥ 2 character classes OR length ≥ 16. Score gates nothing by itself —
`meetsPolicy` (minLength/maxLength/custom) is the only submit gate.
THEMING.md §7 shows the 5-line lazy zxcvbn swap via `assessStrength`.

## 7. Core: `src/core/copy.ts`

`export interface AuthCopy` + `export const defaultCopy: AuthCopy` +
`export function mergeCopy(overrides?: Partial<AuthCopy>): AuthCopy`.
All user-facing strings. Keys and defaults (functions where interpolation needed):

```
emailHeading:      "Sign in or create an account"
emailLabel:        "Email"
emailPlaceholder:  "name@example.com"
continue:          "Continue"
orDivider:         "or"
lastUsed:          "Last used"
suggestion:        (addr) => `Did you mean ${addr}?`
signInHeading:     "Welcome back"
signInContext:     (email) => `Signing in as ${email}`     (adjacent to EmailPill, sr-friendly)
passwordLabel:     "Password"
signIn:            "Sign in"
forgotPassword:    "Forgot password?"
signUpHeading:     "Create your account"
signUpContext:     (email) => `Looks like you're new here. Set a password for ${email} to get started.`
newPasswordLabel:  "Create a password"
nameLabel:         "Name"
createAccount:     "Create account"
minLengthRule:     (n) => `At least ${n} characters`
termsNotice:       "By continuing, you agree to the {terms} and {privacy}."   (React splits on tokens)
termsLinkText:     "Terms of Service"
privacyLinkText:   "Privacy Policy"
verifyHeading:     "Check your email"
verifyContext:     (email) => `We emailed a code to ${email}.`
codeLabel:         "6-digit code"
verify:            "Verify code"
resend:            "Resend code"
resendIn:          (sec) => `Resend code in ${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}`
codeSent:          (email) => `New code sent to ${email}`
spamHint:          "Don't see it? Check your spam folder."
forgotHeading:     "Reset your password"
forgotContext:     (email) => `We'll send a reset link to ${email}.`
sendReset:         "Send reset link"
resetSentHeading:  "Check your email"
resetSentContext:  (email) => `If an account exists for ${email}, we've sent password reset instructions. Check your spam folder if you don't see it within a few minutes.`
backToSignIn:      "Back to sign in"
ssoHeading:        "Single sign-on"
ssoContext:        (provider) => provider ? `Your organization uses ${provider} to sign in.` : "Your organization uses single sign-on."
continueWithSso:   "Continue with SSO"
successHeading:    "You're in"
successContext:    "Redirecting…"
editEmail:         (email) => `Change email address: ${email}`   (aria-label)
dismissSuggestion: "Dismiss suggestion"      (aria-label for the suggestion's × button)
showPassword:      "Show password as plain text. Warning: this will display your password on the screen."
hidePassword:      "Hide password"
capsLockOn:        "Caps Lock is on."
strength:          ["Too short", "Weak", "Fair", "Good", "Strong"]
checking:          "Checking your email…"       (polite status while lookup pending)
errors: {
  'invalid-email':       "Enter an email address in the format name@example.com."
  'invalid-email-empty': "Enter your email to continue."          (used when detail==='empty')
  'invalid-credentials': "Incorrect email or password."
  'weak-password':       "Please choose a stronger password."
  'invalid-code':        "That code didn't work. Check the code or resend."
  'expired-code':        "That code has expired. Request a new one."
  'rate-limited':        (sec?) => sec ? `Too many attempts. Try again in ${formatDuration(sec)}.`
                                       : "Too many attempts. Try again in a few minutes, or reset your password."
  'signup-disabled':     "Sign-ups are currently closed."
  'network':             "Can't reach the server. Check your connection and try again."
  'unknown':             "Something went wrong on our end. Please try again."
}
```

Tone rules (enforced in review): specific, blame-free; never "invalid",
"forbidden", "authentication failure"; never reveal account existence
(`invalid-credentials`, `resetSentContext` are existence-neutral); never "Submit".

## 8. React layer: `src/react/`

### `useAuthFlow.ts`
```ts
export function useAuthFlow(config: AuthFlowConfig):
  { state: AuthFlowState; flow: AuthFlow; copy: AuthCopy; policy: PasswordPolicy }
```
Creates the flow once (lazy `useState` initializer; adapter identity changes
ignored by design — documented). Subscribes via `useSyncExternalStore`.

### `AuthFlow.tsx`
```ts
export interface OAuthProvider { id: string; label: string; icon?: React.ReactNode }
export interface AuthFlowProps extends AuthFlowConfig {
  title?: string                       // email-step heading override
  brand?: React.ReactNode              // logo slot above heading
  footer?: React.ReactNode
  oauthProviders?: OAuthProvider[]
  /** Host-owned redirect/popup OAuth. Template renders buttons + divider only. */
  onOAuth?: (providerId: string) => void
  /** Passkey conditional UI slot: resolve a session via WebAuthn conditional
   *  mediation, or null if unavailable/cancelled. Template handles abort. */
  getPasskeySession?: (signal: AbortSignal) => Promise<Session | null>
  collectName?: boolean                // default false (defer to onboarding)
  termsUrl?: string
  privacyUrl?: string
  /** Focus target on step change. Default 'input' (Google pattern, smoothest
   *  typing); 'heading' for strict-WCAG deployments. Documented tradeoff. */
  stepFocus?: 'input' | 'heading'
  /** Autofocus email input on mount. Default true (dedicated auth pages). */
  autofocusEmail?: boolean
  className?: string
}
export function AuthFlow(props: AuthFlowProps): React.JSX.Element
```

Structure: `.auth-card` > brand slot > **one persistent `<form>`** (never
unmounted for the flow's lifetime; `onSubmit` dispatches on current step) >
footer slot. Inside the form: `StepTransition` wrapping the current step panel,
plus persistent hidden inputs (§11): when `step !== 'email'`, a visually-hidden
readonly email input (`autocomplete="username"`, `tabIndex={-1}`,
`aria-hidden`, class `auth-visually-hidden`, `value={email}`); on the email
step, a visually-hidden **uncontrolled** `current-password` input (same hiding)
whose ref is read when entering `signIn` to seed the password value (autofill
pre-capture — if a manager filled both fields on load, the password step
appears pre-filled). On the `signUp` branch this captured value is discarded.

Success signal for managers: on `success`, AuthFlow removes the form from the
DOM (the success panel renders outside it) — the documented SPA signal.

One visually-hidden `aria-live="polite"` status region (class
`auth-visually-hidden`, always mounted, `role="status"`) for **async events
only**: `copy.checking` while lookup pending, `copy.codeSent` after resend.
Step changes are announced by focus movement, not this region.

OAuth buttons + `.auth-divider` render only on the email step, above the email
field. Last-used provider badge read from `localStorage['auth:last-method']`
(guard access in try/catch; set it on OAuth click and on password/code success).

Passkeys: on email-step mount, if `getPasskeySession` provided, invoke with an
`AbortController.signal`; abort on unmount and before submitting the form; if
the submit settles while still on the email step (validation error or failed
lookup), re-invoke `getPasskeySession` with a fresh signal — otherwise one
mis-submit would kill the conditional-mediation request for the rest of the
step; resolve → `flow.completeExternally(session)`; swallow abort errors.

### Steps (each receives `{ state, flow, copy, ... }` props; all exported)

- **EmailStep**: `<h1 class="auth-title" tabIndex={-1}>` = `title` ??
  `copy.emailHeading`. OAuthButtons + divider (when providers given).
  TextField: `type="email" name="email" id="auth-email"
  autoComplete="username webauthn" autoCapitalize="none" autoCorrect="off"
  spellCheck={false} enterKeyHint="go" required` — **no `inputMode`**
  (redundant with type). Autofocus per `autofocusEmail`. Validation timing:
  reward-early-punish-late — on blur of non-empty invalid → show format error
  and switch that field to live revalidation (error clears the keystroke it's
  fixed); empty error only on submit. Typo suggestion on blur/submit: button
  `.auth-suggestion` (`role="status"` container) — click replaces value,
  refocuses input, never auto-submits, dismissible (× button,
  aria-label `copy.dismissSuggestion`). SubmitButton `continue`.
- **SignInStep**: EmailPill + `.auth-context` text `signInContext(email)`.
  `<h2 class="auth-title" tabIndex={-1}>` `signInHeading`. PasswordField
  `name="password" id="auth-password" autoComplete="current-password" required`,
  seeded from the pre-capture ref if non-empty. Under the field: `.auth-row`
  with forgot-password `.auth-link` button. SubmitButton `signIn`.
- **SignUpStep**: EmailPill + `.auth-context` `signUpContext(email)`.
  Heading `signUpHeading`. Optional name TextField (`collectName`:
  `autoComplete="name" autoCapitalize="words" spellCheck={false}`; focus target
  when present). PasswordField `name="new-password" id="auth-new-password"
  autoComplete="new-password"` + StrengthMeter + requirement line(s):
  `.auth-rule` items visible BEFORE typing (neutral dot), flip to check when
  met, red only after blur/submit (`data-state="neutral"|"met"|"unmet"`; icon +
  text, never color alone). No confirm-password field. Terms line `.auth-terms`
  when `termsUrl` (links `target="_blank" rel="noopener noreferrer"`).
  SubmitButton `createAccount`. Client gate: policy only (never the score).
- **VerifyCodeStep**: EmailPill + `.auth-context` `verifyContext(email)`.
  Heading `verifyHeading`. CodeInput. Visible SubmitButton `verify` (a11y +
  no-JS-autofail fallback). Resend `.auth-link` button: disabled-look while
  cooling down (`aria-disabled`, not `disabled`) with live countdown
  `resendIn(sec)` (interval in component; derives from `resendAvailableAt`);
  after success announce `codeSent` via the status region. `.auth-hint`
  `spamHint` appears after 45 s on the step.
- **ForgotPasswordStep**: heading `forgotHeading`, `.auth-context`
  `forgotContext(email)`, SubmitButton `sendReset`, back `.auth-link`
  `backToSignIn`. **ResetSentStep** (same file): heading `resetSentHeading`,
  context `resetSentContext(email)`, back link.
- **SuccessStep**: `.auth-success-icon` (inline SVG check), heading
  `successHeading`, context `successContext`. Rendered OUTSIDE the form.
- **SSO panel** (inline in AuthFlow.tsx): EmailPill, heading `ssoHeading`,
  context `ssoContext(provider)`, `<a class="auth-button"
  data-variant="primary" href={ssoUrl}>` `continueWithSso`.

### Focus management (stepFocus)

On step change (not initial mount): `'input'` (default) → focus the step's
primary input (`[data-autofocus]`); `'heading'` → focus the step's
`tabIndex={-1}` heading. Run after the transition starts (rAF). The context
line (`signInContext` etc.) is wired into the primary input's
`aria-describedby` so SR users hear routing context either way. On failed
submit, focus the first invalid input. Never move focus while `pending`.

### Components

- **TextField**: visible `<label class="auth-label">` above input (never
  placeholder-as-label). Props: `label, error?: string|null, hint?: string,
  suffix?: ReactNode, describedByExtra?: string` + native input props.
  `useId`-based ids. Wiring: `aria-describedby` = [error id (when error), hint
  id (when hint), describedByExtra] in that order; `aria-invalid="true"` only
  while an actual error — attribute **removed** when fixed (never "false").
  Error node `.auth-field-error` and hint node `.auth-hint` are always in the
  DOM (`data-visible` toggles visibility) — no role="alert" on field errors.
- **PasswordField**: TextField with `type` flip on the SAME element
  (`password`↔`text`, default password), suffix `<button type="button"
  class="auth-suffix-button" aria-pressed aria-label={show/hidePassword}>`
  (inline SVG eye/eye-off, 44px hit area, toggle keeps focus & caret, no
  re-mask timer). Caps-lock: `getModifierState('CapsLock')` on keydown AND
  keyup; `.auth-capslock` node always mounted inside a polite container, id
  included in the input's `aria-describedby`, hidden on blur/off. Never blocks.
- **SubmitButton**: `<button type="submit" class="auth-button"
  data-variant="primary" data-pending={pending||undefined}>`. Never `disabled`.
  While pending: clicks no-op (guard in machine anyway), fixed dimensions
  (label `visibility:hidden`, `.auth-spinner` absolutely centered),
  `aria-label` swaps to the in-progress phrase (`label + '…'`); no reliance on
  aria-busy. Spinner animation gated behind `prefers-reduced-motion:
  no-preference` (fallback: static "…" opacity pulse none — just static glyph).
- **CodeInput**: ONE input (never six boxes): `type="text"
  inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*"
  name="code" id="auth-code"`, class `.auth-code-input`
  (monospace, letter-spaced). **No `maxLength` attribute** — browsers clamp
  pasted text to maxlength *before* the input event fires, truncating
  formatted codes like `"123 456"` to five digits after sanitization
  (deviation §14.7). Sanitize on input: `value.replace(/\D/g,'')
  .slice(0,6)` (handles paste; the `.slice(0, 6)` is the length cap). On
  reaching 6: `form.requestSubmit()` once — machine ignores a repeat of the
  last rejected value; on rejection the step clears the input and refocuses it.
- **EmailPill**: `<button type="button" class="auth-email-pill"
  aria-label={copy.editEmail(email)}>{email}<chevron/></button>` →
  `flow.editEmail()`. Ellipsis-truncates.
- **OAuthButtons**: column of `<button type="button" class="auth-button"
  data-variant="secondary">` with icon slot + label; `.auth-badge` "Last used"
  when matching localStorage. Calls `onOAuth(id)`.
- **Alert**: step-level error block `.auth-alert` — always mounted inside the
  form, `role="status"` (polite; the focus move to the invalid input is the
  primary announcement), `data-visible` when `state.error`. Maps error → copy
  (`invalid-email` + `detail==='empty'` → `invalid-email-empty` string;
  `rate-limited` with live countdown re-render). Field-level errors
  (email format, weak password unmet rules) show at the field instead — the
  Alert renders only errors not owned by a field (invalid-credentials,
  network, rate-limited, unknown, signup-disabled, invalid/expired-code).
- **StepTransition**: directional slide+fade per research: outgoing 150ms
  ease-in fade + translateX(∓24px), incoming 250ms cubic-bezier(0.2,0,0,1)
  fade + translateX(±24px→0); container height animates ~250ms. ALL motion
  inside `@media (prefers-reduced-motion: no-preference)` (base = instant
  swap). Implementation: keep outgoing panel absolutely positioned during
  transition; measure heights via refs; skip animation entirely when the
  media query doesn't match (`matchMedia`). Exposes `onSettled` used for focus.
- **StrengthMeter**: `.auth-strength` `data-score="0..4"` — 4 segments +
  `.auth-strength-label` text (icon+text+color, never color alone);
  `role="status"` polite announcing label changes debounced 500ms. Hidden when
  password empty.

### `src/react/index.ts` — re-export all components/steps/hook +
`export * from '../core'`.

## 9. CSS: `src/styles/`

### `tokens.css` — the ONLY file a project edits to re-theme

`--auth-*` custom properties on `:root`, layered primitive→semantic. Values:
refined brand-neutral default (near-black `#0a0a0a` primary on white; system-ui
stack; 8px rhythm). Include a commented-out "shadcn/Tailwind bridge" block
mapping `--auth-*` semantic tokens to `var(--primary)` etc. for instant host
adoption. Token inventory:

```
--auth-font-family / --auth-font-family-mono
--auth-font-size-base (16px min — iOS zoom) / -sm / -lg / -xl
--auth-color-bg / -surface / -text / -text-muted
--auth-color-primary / -primary-contrast / -primary-hover
--auth-color-border / -border-focus
--auth-color-error / -error-bg
--auth-color-success / -warning / -warning-bg
--auth-radius-card / --auth-radius-control
--auth-space (4px base; spacing = calc multiples)
--auth-card-max-width (400px) / --auth-card-padding
--auth-shadow-card
--auth-control-height (44px)
--auth-focus-ring (two-part ring for 3:1 non-text contrast: 0 0 0 2px <surface>, 0 0 0 4px <border-focus>)
--auth-duration-out (150ms) / --auth-duration-in (250ms) / --auth-duration-micro (120ms)
--auth-ease-out (cubic-bezier(0.2,0,0,1)) / --auth-ease-in (cubic-bezier(0.4,0,1,1))
```

Dark mode: light values on `:root`; dark under
`@media (prefers-color-scheme: dark){ :root:not([data-theme="light"]) }`; plus
`:root[data-theme="dark"]` explicit block — both toggle directions win.

### `auth.css` — structure; projects rarely edit

Uses ONLY `var(--auth-*)` for color/space/type — zero literals (pure
structural values like `1px`, `50%`, `flex` are fine). Class inventory (React
uses exactly these): `auth-card, auth-brand, auth-form, auth-step[data-step],
auth-title, auth-context, auth-field, auth-label, auth-input, auth-input-wrap,
auth-suffix-button, auth-field-error[data-visible], auth-hint[data-visible],
auth-alert[data-visible], auth-button[data-variant="primary"|"secondary"|]
[data-pending], auth-spinner, auth-link, auth-row, auth-divider,
auth-email-pill, auth-badge, auth-code-input, auth-strength[data-score],
auth-strength-label, auth-rule[data-state], auth-suggestion, auth-capslock,
auth-terms, auth-note, auth-success-icon, auth-footer, auth-visually-hidden,
auth-transition, auth-transition-panel[data-entering|data-exiting]`.

Requirements: `:focus-visible` ring via `--auth-focus-ring` on ALL
interactives; controls ≥ `--auth-control-height`; suffix button ≥44px hit area;
links padded ≥24px targets; visually-hidden = clip-path technique
(`position:absolute; width:1px; height:1px; clip-path:inset(50%);
overflow:hidden; white-space:nowrap`) — **not** display:none (managers must
fill hidden inputs); error shake on `.auth-alert[data-visible]` (3 small
translateX oscillations, 300ms) and ALL animation (shake, spinner, slides,
strength transitions) inside `@media (prefers-reduced-motion: no-preference)`.
The card doesn't center itself (host layout's job; demo does it).

## 10. Adapters & demo

### `src/adapters/mock.ts`
```ts
export interface MockControls {
  getVerificationCode(): string | null
  failNextWith(code: AuthErrorCode): void
  setLatency(ms: number): void
  reset(): void
}
export function createMockAdapter(opts?: { latencyMs?: number; seedUsers?: … }):
  { adapter: AuthAdapter; controls: MockControls }
```
Seeded: `demo@example.com` / `password123` (verified, methods ['password']);
`code@example.com` (methods ['otp'] — demonstrates passwordless);
any `*@acme-corp.com` → sso (url `https://sso.example.com/acme`, provider
"Okta (demo)"). Default latency 600ms ± 200 jitter. Sign-ups require a 6-digit
code (random per send, expires after 3 wrong attempts → `expired-code`);
exposed via `controls.getVerificationCode()` + `console.info`. Existence-neutral
`requestPasswordReset` always ok. Honors `failNextWith` on the next call.

### `src/adapters/contract.ts` (core agent)
`export function runAdapterContractTests(name: string, make: () => Promise<{adapter: AuthAdapter, seed?: …}> )`
— vitest `describe` block any adapter must pass: result-shape checks (never
throws; ok/error unions), lookup routing for seeded users, wrong-password →
`invalid-credentials`, code round-trip if `sendCode` present. `mock.ts` runs it
in `src/adapters/mock.test.ts` (demo agent writes that file).

### `demo/`
- `index.html`: `<title>log-in — identifier-first auth template</title>`,
  viewport meta, `#root`, module script `./main.tsx`. Dark `color-scheme` meta.
- `main.tsx`: imports both CSS files + mounts `<AuthFlow>` centered
  (`.demo-page`); config: mock adapter, two demo OAuth providers (Google,
  GitHub — icons inline SVG, onOAuth shows a demo toast "OAuth is host-owned —
  see docs/ADAPTERS.md"), termsUrl/privacyUrl `#`, onSuccess → success view
  with session JSON + "Start over" (recreate flow via React key). Demo panel
  (`.demo-panel`, bottom-right): seeded credentials list, live verification
  code display (polls `controls.getVerificationCode()`), theme toggle
  (`data-theme` on `<html>`), buttons: simulate network error / rate limit
  (via `failNextWith`), latency slider, reset. Panel is demo chrome only.
- `demo.css`: page layout + panel styling only; never auth internals.

## 11. Invariants (verbatim into AGENTS.md; enforced by tests)

1. ONE persistent `<form>` element across all pre-success steps — never
   remounted. Success renders outside the form and removes it (manager signal).
2. Post-email steps include the visually-hidden readonly `username` input with
   the email value; hiding uses the clip technique, never `display:none`.
3. Exact autocomplete values: `username webauthn` (email), `current-password`
   (sign-in), `new-password` (sign-up), `one-time-code` (code), `name` (name).
   Stable `name`/`id` attributes (no generated ids on credential inputs).
4. Never `autocomplete="off"` on credential fields; never block paste
   (WCAG 3.3.8); never a div-button — real `<button type="submit">`.
5. Show/hide flips `type` on the same input node; default masked.
6. Submit buttons never get the `disabled` attribute; pending is a JS guard +
   visual state with fixed dimensions.
7. All user-facing strings from `AuthCopy` (no literals in components); errors
   are `AuthError` codes mapped to copy; `detail` never rendered.
8. Existence-neutral copy invariant: `invalid-credentials` and reset-sent
   strings never confirm an account exists.
9. Focus moves on step change (input default / heading option); first invalid
   input focused on failed submit; single polite status region for async only.
10. `aria-invalid` present only during real errors (removed when fixed); errors
    wired via `aria-describedby` (error id before hint id); no role="alert" on
    field errors.
11. Base CSS is motionless; every animation lives inside
    `@media (prefers-reduced-motion: no-preference)`.
12. Core imports nothing from React/DOM (`history.ts` excepted, opt-in).
13. Components use only §9 classes + `var(--auth-*)`; re-theming = tokens.css.
14. OTP UI is ONE input; auto-submit at 6 digits; identical rejected value
    never auto-resubmitted.
15. Adapters resolve with typed Results — UIs match on `error.code` only.

## 12. Testing requirements

- `machine.test.ts`: routing (existing/new/sso/otp-only), stale-lookup guard,
  re-entrancy (double submit), error paths per step, resend cooldown honoring
  adapter `resendAfterSec`, rejected-code repeat suppression, onSuccess
  exactly once with correct `isNewUser`, `editEmail` aborts in-flight,
  `completeExternally`, onStepChange sequence, direction values.
- `email.test.ts`: syntax table; suggestions (gmial→gmail.com,
  hotmail.cmo→hotmail.com, gmail.con→gmail.com, exact known domain → null,
  distance>2 → null, ymail.com → null, empty/garbage → null).
- `password.test.ts`: monotonicity samples, common-password + suffix-digit
  penalty, email-local-part penalty, policy gating incl. custom rule, maxLength.
- `AuthFlow.test.tsx` (jsdom): email→signIn happy path (focus lands per
  default stepFocus); email→signUp→verifyCode happy path (auto-submit at 6
  digits); the SAME form node persists across steps (identity check); hidden
  username input present + correctly attributed on signIn; wrong password →
  generic copy, focus returns to password input, aria-invalid set then removed
  on edit; caps-lock hint via KeyboardEvent modifier; resend aria-disabled
  during cooldown; typo suggestion appears on blur & applies on click; email
  edit from pill preserves value; reduced-motion default in jsdom doesn't
  break transitions (no matchMedia crash); OAuth button fires onOAuth.
- `src/adapters/mock.test.ts`: runs `runAdapterContractTests` against the mock.

## 13. Voice for docs

Written for a developer skimming AND an AI assistant executing a port:
numbered protocols, exact paths, checklists over prose. README ≤ ~150 lines.

## 14. Deliberate deviations from RESEARCH-BRIEF.md (docs must state these)

1. **Default enumeration mode = `route`** (visible sign-in/sign-up branching).
   The brief prefers `code-first` default; this template's product requirement
   is the Slack/Google visible-branch UX. The tradeoff is documented
   prominently (UX-DECISIONS + ADAPTERS server checklist: rate limits, timing
   parity, dummy hash, async email, min-response floor), and `code-first`
   is fully supported: adapters return `methods:['otp']` for everyone and the
   same machine runs the enumeration-safe flow.
2. **stepFocus default `'input'`** (brief: heading). Product-converged pattern
   (Google/Slack); context is preserved for SR users via `aria-describedby`;
   `'heading'` is one prop away and documented for strict WCAG contexts.
3. **No zxcvbn dependency** (brief: mandatory). Copy-in templates shouldn't
   impose a ~400 kB dependency; strength is pluggable via `assessStrength`
   with a documented 5-line lazy zxcvbn swap; the built-in scorer penalizes
   the failure cases heuristics are criticized for (common roots + digits,
   identifier-derived passwords).
4. **Class-based styling contract** (brief: data-part attributes). Classes +
   data-state attributes are simpler, greppable, and collision-safe via the
   `auth-` prefix; tokens remain the actual theming surface.
5. **History integration opt-in** (`bindHistory`) rather than automatic —
   host routers (Next/React Router) own history in real apps.
6. **No shadcn registry.json in v1** — plain copy-in is the distribution;
   registry packaging listed as a future enhancement in ARCHITECTURE.md.
7. **No `maxlength` on the OTP input** (brief: `maxlength="6"` in the
   attribute stack). Native maxlength clamps pasted text *before* the input
   event fires, so a space-formatted code (`"123 456"` — a common OTP email
   rendering) loses its sixth digit after sanitization and never auto-submits,
   conflicting with the brief's own SC 3.3.8 "OTP codes fully pastable"
   requirement. The input's sanitizer (`replace(/\D/g,'').slice(0,6)`)
   enforces the 6-digit cap after stripping non-digits instead (§8 CodeInput).
