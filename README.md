# log-in

Identifier-first sign-up/sign-in template: a zero-dependency TypeScript state machine, a React 19 reference UI, and a one-file CSS theming surface — distributed as source you copy into your project and own.

## Why identifier-first

The user types one email address and the system routes them — password sign-in, sign-up, emailed code, or enterprise SSO — instead of asking them to pick the right door. It's the converged pattern of Google, Slack, Notion, and Vercel, and the prerequisite for home-realm discovery and passkey autofill.

```
                        email
             (adapter.lookup routes it)
       ___________________|___________________
      |             |             |           |
   signIn      verifyCode      signUp        sso
  (password)  (code sign-in)      |      (hand-off)
      |             |         verifyCode      |
      +-> forgotPassword          |           |
      |      -> resetSent         |           |
      +_____________|_____________|___________+
                          |
                       success
```

## What makes it different

- **Password-manager-grade DOM.** One persistent `<form>` across every step (never remounted), a visually-hidden readonly `username` input on post-email steps (clip-path hiding, not `display:none` — managers won't fill invisible fields otherwise), and exact autocomplete stacks: `username webauthn`, `current-password`, `new-password`, `one-time-code`. Managers save and fill *both* fields of a two-step flow.
- **Autofill pre-capture.** A hidden `current-password` input on the email step catches what a manager fills at page load, so the sign-in step appears already filled.
- **Passkey slot.** Pass `getPasskeySession` and passkeys surface in the email field's autofill dropdown (WebAuthn conditional mediation); abort-on-unmount and abort-before-submit are handled for you, and the request restarts with a fresh signal if a submit fails while the email step stays put.
- **Enumeration is a decision, not an accident.** Default is visible routing (the Google/Slack UX). Return `methods: ['otp']` for everyone from your adapter and the same machine runs the enumeration-safe code-first flow. `invalid-credentials` and reset-sent copy are existence-neutral either way; the server-side checklist lives in `docs/ADAPTERS.md`.
- **WCAG 2.2 throughout.** Paste never blocked (SC 3.3.8), 44px targets (SC 2.5.8), focus moves on step change, errors wired via `aria-describedby` with a correct `aria-invalid` lifecycle, submit buttons never `disabled`, one polite status region for async events only.
- **Motion is opt-in.** Base CSS is motionless; every animation — step slides, spinner, error shake — lives inside `@media (prefers-reduced-motion: no-preference)`.
- **Typo suggestion.** Damerau–Levenshtein against 33 known domains plus independent TLD fixes (`gmail.con` → `gmail.com`), on blur only. Suggests, never auto-corrects.
- **One-input OTP** with `one-time-code` autofill, auto-submit at 6 digits, adapter-driven resend cooldown, and a guard that never re-fires an identical rejected code.
- **NIST-style passwords.** Length-first policy, no composition rules, no confirm field, live strength meter — swap in zxcvbn with 5 lines via `assessStrength`.
- **Theming is one file.** Every visual decision is an `--auth-*` token in `src/styles/tokens.css`; dark mode works via `prefers-color-scheme` *and* `data-theme`; a commented shadcn/Tailwind bridge block is included.

## Quickstart

```sh
git clone https://github.com/Micaxes/log-in.git && cd log-in
npm install
npm run dev
```

Try these against the mock adapter:

| Input | Branch |
|---|---|
| `demo@example.com` / `password123` | existing account → password sign-in |
| `code@example.com` | passwordless → emailed code (shown in the demo panel) |
| `anyone@acme-corp.com` | enterprise SSO hand-off |
| any other address | sign-up → verification code in demo panel + console |

## Use it in your project (30 seconds)

1. Copy `src/core/`, `src/react/`, `src/styles/`, plus `src/adapters/contract.ts` and
   `src/test-setup.ts` (the verification harness — test-rig setup in AGENTS.md §4 step 0).
   Requires React 19+ (React 18 needs a small `inert` workaround — see AGENTS.md).
2. Implement the `AuthAdapter` interface against your backend (`docs/ADAPTERS.md`).
3. Mount it on your auth route:

   ```tsx
   import { AuthFlow } from './react'
   import './styles/tokens.css'
   import './styles/auth.css'

   <AuthFlow adapter={yourAdapter} onSuccess={(session) => {/* redirect */}} />
   ```

   In a React Server Components host (Next.js app router), render it from a module marked
   `'use client'` and define the function props there — they can't cross a server→client
   boundary (AGENTS.md §4.4).

4. Re-theme by editing `src/styles/tokens.css` — nothing else.

Porting with an AI assistant? Point it at **[AGENTS.md](AGENTS.md)** — the full protocol: invariants, token-mapping table, adapter checklist, verification commands.

## File map

```
src/core/       zero-dependency state machine, email/password helpers, all copy
src/adapters/   mock adapter (demo backend) + reusable adapter contract tests
src/react/      <AuthFlow>, step panels, field components, useAuthFlow hook
src/styles/     tokens.css (the file you edit) + auth.css (structure)
demo/           runnable demo page with mock backend and dev panel
docs/           spec, architecture, theming, adapters, UX rationale
```

## Docs

| Doc | Contents |
|---|---|
| [AGENTS.md](AGENTS.md) | Porting protocol — invariants, variation points, checklist |
| [docs/SPEC.md](docs/SPEC.md) | Authoritative contract: every export, class, and copy string |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Core/React/styles layering and data flow |
| [docs/THEMING.md](docs/THEMING.md) | Token system, dark mode, shadcn bridge |
| [docs/ADAPTERS.md](docs/ADAPTERS.md) | Implementing `AuthAdapter`, error mapping, server checklist |
| [docs/UX-DECISIONS.md](docs/UX-DECISIONS.md) | Rationale, including the enumeration tradeoff |
| [docs/RESEARCH-BRIEF.md](docs/RESEARCH-BRIEF.md) | The research synthesis behind the design |

## License

MIT — see [LICENSE](LICENSE).
