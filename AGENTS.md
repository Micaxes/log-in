# AGENTS.md — Porting protocol

Instructions for working in this repo and for porting the auth flow into a host project.
When the owner says "use this auth flow", execute §4 in order. Follow paths, names, and
commands literally — they match `docs/SPEC.md` exactly.

## 1. What this is

An identifier-first sign-up/sign-in flow: email first, then the backend routes to password
sign-in, sign-up, emailed code, or SSO. Three layers: `src/core` (zero-dependency state
machine), `src/react` (reference UI), `src/styles` (token-based theming). Copy-in source, not a package.

**Requirements:** the host needs `react`/`react-dom` ≥ 19 for the reference UI (see §4
step 0 for why, and for the React 18 workaround). `src/core` has no React dependency at all.

## 2. Invariants — never change when porting

Verbatim from `docs/SPEC.md` §11, enforced by the test suite (§5 below):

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

("§9 classes" = the `auth-*` class inventory in `docs/SPEC.md` §9.)

### Type contracts that must survive the port

The step union (`src/core/types.ts`) — never add, remove, or rename members:

```ts
export type StepId =
  | 'email' | 'signIn' | 'signUp' | 'verifyCode'
  | 'forgotPassword' | 'resetSent' | 'sso' | 'success'
```

The adapter contract — implement it exactly; methods **resolve** with
`{ ok: false, error }` on failure, they never throw:

```ts
export interface AuthAdapter {
  lookup(email: string): Promise<Result<LookupOutcome>>
  signIn(input: { email: string; password: string }): Promise<Result<SignInData>>
  signUp(input: { email: string; password: string; name?: string }): Promise<Result<SignInData>>
  verifyCode?(input: { email: string; code: string }): Promise<Result<{ session: Session }>>
  sendCode?(email: string): Promise<Result<{ resendAfterSec?: number }>>
  requestPasswordReset?(email: string): Promise<Result>
}

export type Result<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: AuthError }   // AuthError = { code: AuthErrorCode; retryAfterSec?; detail? }

export type LookupOutcome =
  | { status: 'existing'; methods?: AuthMethod[] }   // methods defaults to ['password']
  | { status: 'new' }
  | { status: 'sso'; url: string; provider?: string }

export type AuthErrorCode =                          // closed union — map, never extend
  | 'invalid-email' | 'invalid-credentials' | 'weak-password'
  | 'invalid-code' | 'expired-code' | 'rate-limited'
  | 'signup-disabled' | 'network' | 'unknown'
```

## 3. Variation points — expected to change

| Surface | How to change it |
|---|---|
| Visual theme | Edit values in `src/styles/tokens.css` only. Never edit `src/styles/auth.css` or components to re-theme. |
| Copy / i18n / tone | `copy` prop on `<AuthFlow>` (`Partial<AuthCopy>`); defaults in `src/core/copy.ts`. Keep invariants 7–8. |
| Brand & footer | `brand` / `footer` ReactNode slots on `<AuthFlow>`; email-step heading via `title`. |
| Backend | Your `AuthAdapter` implementation replaces `src/adapters/mock.ts`. |
| OAuth providers | `oauthProviders` (`{ id, label, icon? }[]`) + `onOAuth(providerId)` — the host owns the redirect/popup. |
| Passkeys | `getPasskeySession(signal)` prop — resolve a `Session` via WebAuthn conditional mediation, or `null`. |
| Focus behavior | `stepFocus="heading"` for strict-WCAG deployments (default `"input"`). |
| Password policy | `passwordPolicy` (`minLength`/`maxLength`/`custom`); `assessStrength` to plug in zxcvbn (see `docs/THEMING.md` §7). |
| Misc props | `collectName`, `termsUrl`, `privacyUrl`, `autofocusEmail`, `resendCooldownSec`, `className`, `onStepChange`. |
| Browser history | Opt-in: `bindHistory(flow)` from `src/core/history.ts`. Leave off when the host router owns history. |

## 4. Port checklist

Execute in order.

0. **Check the React floor, copy the files, stand up the test rig.**
   - **React ≥ 19** (`react`/`react-dom`). The reference UI uses the boolean `inert` prop
     on the exiting panel in `src/react/components/StepTransition.tsx`, which is only typed
     in `@types/react` ≥ 19 and is dropped at runtime by React 18 (console warning:
     "Received `true` for a non-boolean attribute"). On a React 18 host, typecheck fails
     with TS2322 "Property 'inert' does not exist" at that JSX attribute — that error *is*
     this version floor, not a bug in the component. If you must stay on React 18, do NOT
     delete `inert` (it keeps the exiting `aria-hidden` panel unfocusable during the 250ms
     transition); set it imperatively via a ref callback instead:
     `ref={(el) => { exitingPanelRef.current = el; if (el) el.inert = true }}`. Avoid the
     `inert=""` string hack — it inverts to `false` if the host later upgrades to React 19,
     where `inert` is a real boolean prop. (`useSyncExternalStore`/`useId` set an absolute
     React ≥ 18 floor; `src/core` has no React dependency.)
   - **Copy** `src/core/`, `src/react/`, `src/styles/`, `src/adapters/contract.ts`, and
     `src/test-setup.ts` into the host. Optionally also `src/adapters/mock.ts` +
     `src/adapters/mock.test.ts` if you want the demo backend during development
     (otherwise step 5's delete is a no-op). The SPEC §12 test files ride along inside
     `core/` and `react/` — they are the verification harness (§5), not optional extras,
     and `contract.ts`/`test-setup.ts` are what they need to run.
   - **Install the dev dependencies** the test files import:
     `npm i -D vitest jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom`
   - **Configure vitest** in the host (`vitest.config.ts`, or the `test` block of the
     host's vite config):
     `{ test: { environment: 'jsdom', setupFiles: ['<copied-path>/test-setup.ts'], include: ['<copied-path>/**/*.test.{ts,tsx}'] } }`
   - *Lighter fallback* if the host refuses test dependencies: exclude `**/*.test.*` and
     `test-setup.ts` from the host tsconfig (the runtime source typechecks standalone) and
     run the SPEC §12 suite from the template checkout instead — but that cannot cover
     step 3's contract test against your real adapter, so the in-host setup is the
     primary path.

1. **Inventory the host design system.** Find the host's tokens (CSS custom properties,
   Tailwind theme, etc.) and note: font stack, base font size, primary color + its contrast
   color, border color, radius scale, shadow style, dark-mode mechanism (media query, class,
   or `data-theme`).

2. **Map every `--auth-*` token** in `src/styles/tokens.css` to the host's nearest
   equivalent, then edit the values (or reference host variables directly). If the host uses
   shadcn/Tailwind, uncomment the bridge block already in `tokens.css`. Fill this table, then apply:

   | Ours | Purpose | Host equivalent |
   |---|---|---|
   | `--auth-font-family` / `--auth-font-family-mono` | text / code stack | |
   | `--auth-font-size-base` / `-sm` / `-lg` / `-xl` | type scale (base must stay ≥ 16px — iOS zoom); `-lg` is reserved — defined but not consumed by the shipped CSS | |
   | `--auth-color-bg` / `-surface` / `-text` / `-text-muted` | card + text colors; `-bg` is the page backdrop *for the host's own wrapper* — the shipped CSS never paints outside the card, so apply it to your page container or skip it | |
   | `--auth-color-primary` / `-primary-contrast` / `-primary-hover` | primary button | |
   | `--auth-color-border` / `-border-focus` | input borders | |
   | `--auth-color-error` / `-error-bg` | error text / alert background | |
   | `--auth-color-success` / `-warning` / `-warning-bg` | met rules & success icon / caps-lock text & mid-strength segments / reserved — defined but not consumed by the shipped CSS | |
   | `--auth-radius-card` / `--auth-radius-control` | corner radii | |
   | `--auth-space` | 4px spacing base (multiples via calc) | |
   | `--auth-card-max-width` / `--auth-card-padding` | card geometry | |
   | `--auth-shadow-card` | card elevation | |
   | `--auth-control-height` | input/button height (keep ≥ 44px — WCAG target size) | |
   | `--auth-focus-ring` | `:focus-visible` ring | |
   | `--auth-duration-out` / `-in` / `-micro` | motion durations | |
   | `--auth-ease-out` / `--auth-ease-in` | motion easings | |

   Keep the dark-mode structure intact: light on `:root`, dark under
   `@media (prefers-color-scheme: dark)` plus explicit `data-theme` overrides.

3. **Implement `AuthAdapter` against the host backend.** Full guide with examples:
   `docs/ADAPTERS.md`. Rules:
   - Map every backend failure to an `AuthErrorCode` (§2). Unclassifiable errors → `'unknown'`.
     Raw vendor codes/messages go in `error.detail` (logs only — never rendered).
   - Resolve with `{ ok: false, error }`; never throw, never leak vendor types through `Session`
     consumers can't handle.
   - Choose the enumeration mode: default routing (`existing`/`new`/`sso`), or enumeration-safe
     code-first by returning `{ status: 'existing', methods: ['otp'] }` for every address and
     sending a code. Server-side hardening checklist (rate limits, timing parity, dummy hash) is
     in `docs/ADAPTERS.md`.
   - Prove it: add `src/adapters/<name>.test.ts` that calls `runAdapterContractTests` from
     `src/adapters/contract.ts` against your adapter.

4. **Mount `<AuthFlow>` on the auth route.**

   ```tsx
   import { AuthFlow } from '<copied-path>/react'
   import '<copied-path>/styles/tokens.css'
   import '<copied-path>/styles/auth.css'

   <AuthFlow
     adapter={hostAdapter}
     onSuccess={(session, { email, isNewUser }) => {
       // store session, then redirect (isNewUser → onboarding)
     }}
   />
   ```

   The card doesn't center itself — the host layout owns positioning. If the page isn't a
   dedicated auth route, pass `autofocusEmail={false}`.

   **React Server Components hosts (Next.js app router, etc.):** `<AuthFlow>` is
   client-only (hooks, DOM, localStorage). Add `'use client'` at the top of the module
   that renders it, and define `onSuccess` / `onOAuth` / `getPasskeySession` in that same
   client module — function props cannot cross a server→client boundary. A thin
   `app/<route>/page.tsx` can stay a server component that renders your client wrapper;
   marking only the copied `react/index.ts` as client is NOT sufficient, because the
   function props would still originate in a server component. The copied source also
   assumes a bundler-style TS setup (JSX transform, extensionless relative imports) — use
   `moduleResolution: "bundler"` (or `"node"`), not `"nodenext"`.

5. **Delete demo chrome if unwanted:** `demo/`, `src/adapters/mock.ts`, and
   `src/adapters/mock.test.ts`. Keep `src/adapters/contract.ts` — it now tests your real adapter.

6. **Run verification** (§5). Fix failures before declaring the port done.

## 5. Verification

In this repo: `npm run typecheck && npm test`. In a host port, run the host's
equivalents against the copied tree (both work only after §4 step 0's setup):

```sh
npx tsc --noEmit    # host tsconfig must include the copied files
npx vitest run      # jsdom environment + test-setup.ts per step 0's vitest config
```

The SPEC §12 test files are the enforcement mechanism for §2 — they must pass unmodified
(except `src/adapters/mock.test.ts` if the mock was deleted in step 5):

| Test file | What it enforces |
|---|---|
| `src/core/machine.test.ts` | routing, stale-lookup guard, re-entrancy, resend cooldown, `onSuccess` exactly once |
| `src/core/email.test.ts` | syntax validation + typo-suggestion table |
| `src/core/password.test.ts` | scorer penalties + policy gating |
| `src/react/AuthFlow.test.tsx` | persistent form identity, hidden username input, focus management, `aria-invalid` lifecycle, OTP auto-submit, resend `aria-disabled` |
| `src/adapters/mock.test.ts` | adapter contract suite (re-point at your adapter) |

Manual release gate:

- [ ] **Password manager** (1Password/Bitwarden/browser): fresh sign-in → save prompt captures
      BOTH email and password; return visit → one fill populates the email step and the password step.
- [ ] **Keyboard-only** pass through every branch (sign-in, sign-up, code, forgot/reset):
      visible focus moves on each step, Enter submits, no traps.
- [ ] **Reduced motion** enabled in the OS: no slides, shake, or spinner animation; flow fully usable.
- [ ] **Dark mode**: correct under OS `prefers-color-scheme: dark` AND with explicit
      `data-theme="dark"` / `data-theme="light"` on `<html>`.

## 6. Architecture map

`src/core` is a headless, zero-dependency state machine — `createAuthFlow(config)` owns every
transition, guard (stale responses, re-entrancy, rejected-code repeats), and error, and emits
immutable snapshots to subscribers. `src/react` binds to it with `useSyncExternalStore` and
renders one persistent form whose step panels swap inside `StepTransition`. `src/styles` is a
two-layer contract: `auth.css` (structure) consumes only `--auth-*` tokens defined in
`tokens.css` (theme). Adapters plug the machine into any backend behind typed `Result`s.

| Path | What lives there | Deep doc |
|---|---|---|
| `src/core/types.ts` | `StepId`, `AuthAdapter`, `AuthError`, config/state types | `docs/ARCHITECTURE.md` |
| `src/core/machine.ts` | `createAuthFlow` state machine | `docs/ARCHITECTURE.md` |
| `src/core/email.ts` | normalize, validate, `suggestEmailCorrection` | `docs/UX-DECISIONS.md` |
| `src/core/password.ts` | `DEFAULT_POLICY`, `assessPassword`, built-in scorer | `docs/UX-DECISIONS.md` |
| `src/core/copy.ts` | `AuthCopy` defaults + `mergeCopy` | `docs/UX-DECISIONS.md` |
| `src/core/history.ts` | opt-in `bindHistory` | `docs/ARCHITECTURE.md` |
| `src/adapters/contract.ts` | `runAdapterContractTests` reusable suite | `docs/ADAPTERS.md` |
| `src/adapters/mock.ts` | seeded demo backend + `MockControls` | `docs/ADAPTERS.md` |
| `src/react/AuthFlow.tsx`, `useAuthFlow.ts` | React shell, persistent form, hook | `docs/ARCHITECTURE.md` |
| `src/react/steps/`, `src/react/components/` | step panels + field primitives | `docs/ARCHITECTURE.md` |
| `src/styles/tokens.css` | the theming surface (edit this) | `docs/THEMING.md` |
| `src/styles/auth.css` | structural CSS (rarely edited) | `docs/THEMING.md` |
