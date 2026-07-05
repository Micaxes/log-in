# Architecture

How the template is layered, why, and how to extend or port it. The
implementation contract is [SPEC.md](./SPEC.md); the research rationale is
[RESEARCH-BRIEF.md](./RESEARCH-BRIEF.md). This document explains the shape so
you can change it without breaking it.

## 1. The headless-core pattern

Auth **logic** is identical in every product: normalize the email, look it up,
route the branch, guard double submits, drop stale responses, run the resend
cooldown, fire success exactly once. Auth **presentation** differs in every
product: brand, framework, design system. Auth **backends** differ again:
Supabase, your own REST API, a mock in tests.

So the template is three layers with two hard boundaries:

```
┌──────────────────────────────────────────────────────────────────┐
│                        PRESENTATION                              │
│  src/react/ — AuthFlow.tsx · steps/ · components/ · useAuthFlow  │
│  src/styles/ — tokens.css (theme) · auth.css (structure)         │
│  (or your Vue / Svelte / vanilla layer — see §6)                 │
│                                                                  │
│   renders AuthFlowState snapshots · calls AuthFlow methods       │
└─────────────▲───────────────────────────────┬────────────────────┘
              │ state snapshots               │ flow methods
              │ (subscribe / getState)        │ (submitEmail, submitCode, …)
┌─────────────┴───────────────────────────────▼────────────────────┐
│                        HEADLESS CORE                             │
│  src/core/ — machine.ts (createAuthFlow) · types.ts · email.ts   │
│              password.ts · copy.ts · history.ts (opt-in)         │
│                                                                  │
│   zero runtime deps · no React/DOM imports (SPEC §11.12)         │
└─────────────▲───────────────────────────────┬────────────────────┘
              │ Result<…> (never throws)      │ AuthAdapter calls
              │                               │ (lookup, signIn, …)
┌─────────────┴───────────────────────────────▼────────────────────┐
│                        ADAPTER PORT                              │
│  AuthAdapter (src/core/types.ts) — the only backend surface      │
│  src/adapters/mock.ts · your Supabase / REST / Auth.js adapter   │
│  src/adapters/contract.ts — test suite every adapter must pass   │
└──────────────────────────────────────────────────────────────────┘
```

**Why a state machine, not component state.** The flow has eight named steps
(`StepId` in `src/core/types.ts`), directional transitions, and a pile of
guards (re-entrancy, stale responses, rejected-code repeats, resend cooldown).
Encoding that as booleans scattered across components is where auth bugs live.
`createAuthFlow` (`src/core/machine.ts`) keeps internal mutable state plus a
listener set and emits one immutable `AuthFlowState` snapshot per transition —
so every guard lives in one tested place (`src/core/machine.test.ts` runs
without jsdom), and React subscribes with `useSyncExternalStore` using plain
reference equality.

**Why an adapter port, not fetch calls in the machine.** Swapping backends
must not touch the UI or the machine. `AuthAdapter` is six methods returning
typed `Result` unions — adapters normalize every vendor error into the closed
`AuthErrorCode` union, so copy decisions stay in `src/core/copy.ts` and UIs
match on `error.code` only (SPEC §11.15). `runAdapterContractTests` in
`src/adapters/contract.ts` makes "any backend works" a verifiable claim rather
than a hope. See [ADAPTERS.md](./ADAPTERS.md).

**Why two CSS files.** `src/styles/tokens.css` is the theme (the only file a
project edits); `src/styles/auth.css` is structure and accessibility
affordances, consuming only `var(--auth-*)`. Both are framework-neutral — a
Svelte port reuses them unchanged. See [THEMING.md](./THEMING.md).

## 2. The state machine

`AuthFlowState` is the single source of truth: `step`, `direction`, `email`,
`pending`, `error`, `methods`, `ssoUrl`, `ssoProvider`, `resendAvailableAt`,
`codeContext`, `isNewUser`, `session`. The UI derives everything from it.

Transition table (direction `+1` = forward slide, `-1` = back):

| From | Trigger | Outcome | To | Dir |
|---|---|---|---|---|
| `email` | `submitEmail` | `lookup` → `existing` with `password` in methods (or methods omitted) | `signIn` | +1 |
| `email` | `submitEmail` | `lookup` → `existing`, only `otp` → machine calls `sendCode` | `verifyCode` (`codeContext:'signin'`) | +1 |
| `email` | `submitEmail` | `lookup` → `new` | `signUp` | +1 |
| `email` | `submitEmail` | `lookup` → `sso` (stores `ssoUrl`/`ssoProvider`) | `sso` | +1 |
| `email` | `submitEmail` | empty/malformed, or lookup error | stays `email` (error set) | — |
| `signIn` | `submitPassword` | session | `success` | +1 |
| `signIn` | `submitPassword` | `requiresVerification` | `verifyCode` (`codeContext:'signin'`) | +1 |
| `signIn` | `goToForgotPassword` | — | `forgotPassword` | +1 |
| `forgotPassword` | `requestReset` | ok | `resetSent` | +1 |
| `forgotPassword`, `resetSent` | `back` | — | `signIn` | −1 |
| `signUp` | `submitSignUp` | policy unmet → local `weak-password`, no adapter call | stays `signUp` | — |
| `signUp` | `submitSignUp` | session | `success` | +1 |
| `signUp` | `submitSignUp` | `requiresVerification` | `verifyCode` (`codeContext:'signup'`) | +1 |
| `verifyCode` | `submitCode` | session | `success` | +1 |
| `verifyCode` | `submitCode` | error | stays `verifyCode` (last rejected code recorded) | — |
| any pre-success | `editEmail` | keeps email, invalidates in-flight calls | `email` | −1 |
| any | `completeExternally` | passkey/OAuth session handed in by the host | `success` | +1 |

Rules that hold on every transition (SPEC §4):

1. **Re-entrancy** — all `submit*`/`resend*` methods are no-ops while
   `pending` is true.
2. **Error hygiene** — every transition clears `error` unless the transition
   itself sets one; errors are attributed to the current step.
3. **Observation order** — the new snapshot is emitted first, then
   `onStepChange(from, to)` fires. `onSuccess(session, { email, isNewUser })`
   fires exactly once, ever, including via `completeExternally`.
4. **`success` is terminal** — the machine accepts no further transitions.

## 3. Data flow: one round trip

Every mutation follows the same path — UI event → flow method → (optional)
adapter call → state emit → render. Submitting the email:

```
user hits Enter on the email field
  │
  ▼
<form onSubmit>  ──►  flow.submitEmail(raw)
                        │ 1. normalize: trim + lowercase (email.ts)
                        │ 2. syntax gate → invalid? emit { error } and stop
                        │ 3. capture seq; emit { pending: true }
                        ▼
                      adapter.lookup(email)            … network time …
                        │
                        ▼ Result<LookupOutcome>
                      seq still current? ── no ──► drop silently (stale)
                        │ yes
                        ▼
                      route (see §2 table); emit fresh snapshot
                      { step:'signIn', direction:1, pending:false, … }
                        │
                        ▼
        listeners notified ──► useSyncExternalStore ──► React re-render
        StepTransition slides panels · focus moves per stepFocus
        onStepChange('email','signIn') fires after the emit
```

The presentation layer holds **no auth state**. Component-local state exists
only for things the machine genuinely doesn't care about: the characters in an
input before submit, the show/hide password toggle, the caps-lock hint, the
resend countdown display (derived from `state.resendAvailableAt`).

## 4. The single persistent form (autofill architecture)

Password managers and browser autofill are the real users of this DOM.
Chromium groups credentials **per `<form>` element**; remounting the form
between steps breaks both fill and the save prompt. So `AuthFlow.tsx` renders
**one `<form>` that is never unmounted** for the flow's lifetime (SPEC §11.1);
steps are panels swapped inside it by `StepTransition`.

Sketch (attributes abridged — SPEC §8 is exact):

```html
<div class="auth-card">
  <!-- brand slot -->
  <form class="auth-form">                    <!-- ONE node, all pre-success steps -->
    <div class="auth-transition">
      <!-- current step panel: email / signIn / signUp / verifyCode / … -->
    </div>

    <!-- when step !== 'email': the manager's username target -->
    <input type="email" autocomplete="username" value="user@example.com"
           readonly tabindex="-1" aria-hidden="true" class="auth-visually-hidden">

    <!-- when step === 'email': uncontrolled pre-capture password -->
    <input type="password" autocomplete="current-password"
           tabindex="-1" aria-hidden="true" class="auth-visually-hidden">
  </form>
  <!-- on success: the form is REMOVED and SuccessStep renders here instead -->
</div>
```

Each piece exists for a specific manager behavior:

1. **Hidden `username` input on post-email steps** — when the user saves on
   the password step, the manager captures *both* email and password (the
   email field is long gone from the visible DOM). On return visits, one-tap
   fill has a username target to write into. It is `readonly`, `tabIndex={-1}`
   and `aria-hidden` — inert for keyboard and screen-reader users, fully
   visible to autofill.
2. **Hidden `current-password` input on the email step** — many managers fill
   *on page load*, writing both username and password immediately. The email
   step pre-renders a hidden, **uncontrolled** password input to catch that
   write; when the machine routes to `signIn`, `AuthFlow.tsx` reads the ref
   and seeds the visible password field — the step appears pre-filled, exactly
   like a classic two-field login. It is uncontrolled because managers set
   `.value` directly without reliably firing React's synthetic events; reading
   the ref at branch time captures whatever was written. On the `signUp`
   branch the captured value is discarded (it's a stale credential, not a new
   password).
3. **`clip-path` hiding, never `display:none`** — `auth-visually-hidden` uses
   the clip technique (`position:absolute; width:1px; height:1px;
   clip-path:inset(50%); overflow:hidden; white-space:nowrap`). Managers
   (LastPass measurably) skip `display:none`, `hidden`, and `opacity:0`
   fields. (SPEC §11.2)
4. **Success removes the form from the DOM** — the documented signal that
   tells SPA-aware managers "the submitted credentials worked, offer to save".
   `SuccessStep` renders outside the form.
5. **Stable `name`/`id` on credential inputs** (`auth-email`, `auth-password`,
   `auth-new-password`, `auth-code`) — autofill heuristics key on them; never
   generate random ids there. (SPEC §11.3)

The exact `autocomplete` stacks (`username webauthn`, `current-password`,
`new-password`, `one-time-code`, `name`) are invariants — see SPEC §11.3 and
the release checklist in [UX-DECISIONS.md](./UX-DECISIONS.md).

## 5. Stale responses: the `seq` design

The classic identifier-first bug: the user submits `a@typo.com`, the lookup is
slow, they hit the email pill, fix the address, resubmit — and the *first*
lookup resolves last, clobbering the current step with the wrong route.

The machine prevents this with a monotonically increasing sequence number:

- Before each adapter call, the machine captures the current `seq`.
- When the promise settles, the response is applied **only if `seq` is
  unchanged**; otherwise it is dropped silently.
- `editEmail()` bumps `seq` (and returns to `email`), so it doubles as the
  universal "abort": any in-flight `lookup`/`signIn`/`signUp`/`verifyCode`
  response arriving afterwards is ignored.

Why sequence numbers instead of `AbortController`: the adapter contract stays
trivially implementable (no signal plumbing; adapters aren't required to be
fetch-based), and ignoring a settled result is sufficient for UI correctness.
The tradeoff: the server-side effect may still complete (a `sendCode` email
may still arrive after the user backs out) — inherent to any client-side
cancel and harmless here. A `signal` parameter on adapter methods is a
compatible future extension.

Two adjacent guards complete the picture:

- **Pending flag** — while `pending`, `submit*`/`resend*` are no-ops, so there
  is never more than one state-affecting call in flight.
- **Defensive catch** — adapters must *resolve* with `{ ok:false, error }`,
  but if one throws anyway, the machine maps the rejection to
  `{ code:'unknown' }` rather than leaving the UI stuck in `pending`.
- **Rejected-code memory** — `submitCode` records the last rejected code and
  silently ignores a resubmission of the identical value, so the CodeInput's
  auto-submit-at-6-digits can never loop on the same wrong code (SPEC §11.14).

## 6. Building another presentation layer (Vue / Svelte / vanilla)

The core and styles are the reusable 80%. A port keeps `src/core/`,
`src/adapters/`, and `src/styles/` byte-for-byte and rebuilds only the
component layer. (This section is about rebuilding the UI in another
framework — to reuse the shipped *React* UI in a host app, the canonical
file set and test-rig setup are AGENTS.md §4 step 0.)

Protocol:

1. **Copy `src/core/` and `src/adapters/` unchanged.** Zero dependencies, no
   React imports (SPEC §11.12). `src/core/machine.test.ts`,
   `email.test.ts`, and `password.test.ts` run as-is in any Vitest setup.
2. **Copy `src/styles/tokens.css` + `src/styles/auth.css` unchanged.** The
   class inventory (SPEC §9) is the styling contract; your markup uses the
   same classes and gets the same skin, theming, dark mode, and
   reduced-motion behavior for free.
3. **Create the flow once and subscribe.**

   Vanilla:

   ```ts
   import { createAuthFlow, type AuthFlowState } from './src/core'
   import { createMockAdapter } from './src/adapters/mock'

   const { adapter } = createMockAdapter()
   const flow = createAuthFlow({
     adapter,
     onSuccess: (session) => { window.location.assign('/app') },
   })

   function render(state: AuthFlowState): void {
     // swap the visible panel on state.step; toggle data attributes; etc.
   }

   const unsubscribe = flow.subscribe(render)
   render(flow.getState())
   ```

   Vue 3:

   ```ts
   import { shallowRef, onUnmounted } from 'vue'
   import { createAuthFlow, type AuthFlowConfig } from './src/core'

   export function useAuthFlow(config: AuthFlowConfig) {
     const flow = createAuthFlow(config)
     const state = shallowRef(flow.getState())
     const stop = flow.subscribe((s) => { state.value = s })
     onUnmounted(stop)
     return { flow, state }
   }
   ```

   Svelte (store bridge):

   ```ts
   import { readable } from 'svelte/store'
   import { createAuthFlow, type AuthFlowConfig } from './src/core'

   export function createAuthFlowStore(config: AuthFlowConfig) {
     const flow = createAuthFlow(config)
     const state = readable(flow.getState(), (set) => flow.subscribe(set))
     return { flow, state }
   }
   ```

4. **Rebuild the DOM invariants** — this is the actual work of a port, and it
   is all specified: the single persistent form + hidden inputs (§4 above;
   SPEC §11.1–2), exact autocomplete/name/id attributes (SPEC §11.3–4), the
   type-flip password toggle (§11.5), never-disabled submits (§11.6), copy
   only via `AuthCopy` (§11.7), focus management and ARIA wiring (§11.9–10),
   single-input OTP with auto-submit (§11.14). Treat SPEC §11 as the port's
   acceptance checklist and mirror the behaviors covered by
   `src/react/AuthFlow.test.tsx` in your framework's testing tools.
5. **Reuse copy** — `mergeCopy(overrides)` from `src/core/copy.ts` gives you
   the same string table the React layer uses.

## 7. Browser history (opt-in)

`src/core/history.ts` exports `bindHistory(flow: AuthFlow): () => void` — it
pushes a state-only history entry per forward step and maps `popstate` to
`editEmail()`/`back()`; the return value unbinds. It is **off by default** and
never imported by the machine: in real apps a router (Next, React Router)
owns history, and two writers corrupt the stack. Call it only on standalone
auth pages with no router. This is deliberate deviation #5 from the research
brief (SPEC §14).

## 8. Future enhancements

Deliberately out of v1, designed not to require breaking changes:

- **shadcn registry packaging.** v1 distribution is plain copy-in (SPEC §14.6).
  A later `registry.json` (schema:
  `https://ui.shadcn.com/schema/registry-item.json`) would publish the flow as
  `registry:block` (React layer), `registry:lib` (core + adapter port),
  `registry:hook` (`useAuthFlow`), with `cssVars` carrying the token defaults —
  release-gated on `npx shadcn add <url>` into fresh Next.js and Vite apps.
  Nothing in the file layout blocks this; it is packaging, not architecture.
- **Full WebAuthn integration.** Today passkeys are a host-owned slot:
  `getPasskeySession(signal)` on `AuthFlowProps` runs conditional mediation
  while the email step is mounted (the template handles abort on unmount and
  before submit; resolves via `flow.completeExternally(session)`). A full
  integration would add optional adapter methods for challenge/verify, a
  username-less challenge endpoint recipe, and post-login enrollment prompts
  for cross-platform authenticators — extending `AuthAdapter` with optional
  methods keeps existing adapters valid.
- **`stateReducer` veto hook.** A Downshift-style
  `stateReducer(state, actionAndChanges)` option on `AuthFlowConfig` would let
  hosts veto or modify any transition without forking the machine (e.g.
  invite-only products rerouting the `signUp` branch). `onStepChange` is
  deliberately observation-only today; the reducer is the mutation-capable
  counterpart.
- **Smaller candidates:** WebOTP SMS autofill (`transport:['sms']`), opt-in
  magic link alongside the OTP email (using either invalidates both — see
  RESEARCH-BRIEF), an HIBP k-anonymity breached-password hook surfacing as
  `weak-password`, and packaged translations of `AuthCopy`.
