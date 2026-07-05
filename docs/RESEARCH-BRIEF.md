# Identifier-First Auth Template — Authoritative Design Brief

This document synthesizes six research briefs into one implementation spec for the sign-up/sign-in template (TypeScript headless core + React reference UI + CSS design tokens, distributed as copy-into-your-project source). Where briefs conflicted, the conflict is called out and resolved. Everything marked **MUST** is an invariant that will be enforced by tests and listed in AGENTS.md.

---

# UX Decisions

1. **Identifier-first, single entry point.** Step 1 is: heading + OAuth/SSO buttons + one email field + one `Continue` submit. The server decides the branch (password / OTP / sign-up / enterprise SSO) after submit via `POST /auth/identify {email}` → `{flow:'password'} | {flow:'otp', challengeId} | {flow:'sso', redirectUrl} | {flow:'signup'}`. The client never receives a raw "email exists" boolean.
   *Rationale:* Converged pattern across Slack, Google, Notion, Vercel, Auth0 Universal Login; prerequisite for Home Realm Discovery and passkey routing (Yubico, Auth0).

2. **Merged sign-up/sign-in — never ask "do you have an account?"** One flow; the system routes. No Sign in / Sign up tabs. Provide only a small text link to force a mode (`Already have an account? Sign in`).
   *Rationale:* Vercel ("Sign up or log in"), Notion, Slack, Clerk's first-class `signIn.create({identifier, signUpIfMissing: true})` API.

3. **Email chip on all later steps.** The entered email renders as a read-only chip that is itself the change affordance: `<button type="button" class="email-chip" aria-label="Change email address: user@example.com">user@example.com <chevron/></button>`. Clicking it returns to step 1 with the value preserved and caret at end.
   *Rationale:* Google's password-step account pill; primary recovery path for mistyped emails.

4. **Button labels: honest on step 1, action-named at the end.** Step 1: `Continue`. Password sign-in step: `Sign in`. Sign-up final step: `Create account`. OTP step: `Verify code`. Never `Submit`; never `Sign in` on step 1 where the outcome is unknown. Social buttons: `Continue with Google` / `Continue with Apple` (works for both new and returning users).
   *Rationale:* web.dev (final submit names the action); Notion/Vercel/Dropbox use `Continue`; Google uses `Next`.

5. **Branch communicated by copy, not a mode switch.** Sign-in password branch heading: `Welcome back`. Sign-up branch heading: `Create your account` + `Looks like you're new here. Finish setting up your account for user@example.com.` OTP branch: `Check your email` + `We emailed a code to user@example.com`.
   *Note (enumeration interaction):* in `code-first` security mode (see below), new-vs-returning copy appears only **after** OTP verification, since only the legitimate inbox owner should learn the branch.
   *Rationale:* Slack/Notion/Vercel; learnui.design.

6. **Email OTP is the primary passwordless method; magic link is optional and secondary.** 6-digit numeric code, single-use, 10-minute expiry (stated in the email body). Magic links MUST NOT be the only path (corporate scanners consume them; cross-device opens strand the original session — the exact reason Vercel chose OTP). Config `email.includeMagicLink` (default `false`) adds a link to the same email; if both exist, using either invalidates both.
   *Conflict resolved:* brief 1 leaned toward Notion's code+link hybrid; briefs 5's failure-mode analysis wins — OTP-only default, link opt-in.

7. **Home Realm Discovery runs on email submit, before any password UI.** If the domain matches a registered enterprise connection, respond `{flow:'sso', redirectUrl}`. Interstitial: `Your organization <Acme> uses single sign-on. Continue to <Okta> to sign in.` + button `Continue with SSO`. Keep a manual `Sign in with SSO` escape hatch (accepts a workspace slug) for personal-domain users on SSO orgs. Users on SSO-managed domains MUST never see the password branch.
   *Rationale:* Auth0 identifier-first docs; Slack per-workspace SSO enforcement.

8. **Lossless back navigation.** Push a history entry per step (`history.pushState({step:2}, '', '#password')`); handle `popstate` with the reverse transition. Email lives in machine state (not just the DOM) and survives chip-click, browser Back, failed attempts, branch switches, and the reset screen (reset never re-asks for email). Never erase user input on error.
   *Rationale:* learnui.design; Google account-chooser behavior.

9. **Step transitions: directional slide+fade, motion opt-in.** Outgoing: opacity 1→0, translateX 0→−24px, 150ms ease-in. Incoming: opacity 0→1, translateX 24px→0, 250ms `cubic-bezier(0.2,0,0,1)` (Material emphasized-decelerate). Reverse X for back. Animate card height (~250ms) to avoid layout jumps.
   *Conflict resolved:* brief 1 suggested a global reduced-motion kill switch; brief 4's opt-in architecture wins — base styles are motionless, animation is added only inside `@media (prefers-reduced-motion: no-preference)`. Reduced-motion users get a ≤150ms opacity fade or instant swap.
   *Sources:* Material 3 duration tokens, WCAG 2.3.3, MDN.

10. **Validation timing: "reward early, punish late."** Per-field state machine: pristine → validate on blur of a non-empty field → if invalid, switch to live mode (revalidate every keystroke, clear the error the instant it's fixed) → if valid and re-edited, wait for blur again. Empty-required errors fire **only on submit**. Email format validates on blur only. Password strength (sign-up) is live while typing. Server checks debounce 500–1000ms and never block typing.
    *Rationale:* Smashing Magazine / Konjević live-validation research.

11. **Submit buttons are never disabled before submission.** On invalid submit: `preventDefault`, set errors, focus the first invalid input. Double-submit protection is a JS guard (ignore clicks while pending) + loading state — not the `disabled` attribute, which drops focus and strands keyboard/SR users.
    *Conflict resolved:* brief 1 said "disable after click"; briefs 4's accessibility analysis (Roselli, Adam Silver) wins — JS-guard while pending, `aria-disabled` at most.

12. **Reflect the previously used method; badge the last-used one.** If an account's only credential is OAuth, the branch screen says: `You previously signed in with Google. Continue with Google to access your account.` (route mode only — this reveals method existence). Store last-used method in `localStorage` and badge the matching button `Last used` on return visits (Vercel pattern).

13. **Autofocus etiquette.** On a dedicated `/login` route whose only purpose is the email field: `autofocus` the email input (this also makes the passkey/password autofill dropdown appear immediately). If marketing content or banners precede the form, skip it. On step changes, never autofocus an input — focus the step heading (see Accessibility). Config `autofocusIdentifier` (default `true`).

14. **Visible labels above every field; placeholders only as format examples.** `<label for="email">Email</label>`; optional `placeholder="name@company.com"`. Never placeholder-as-label (NN/g: memory load, contrast failure, skipped by some AT).

15. **Caps Lock hint on password fields.** Detect via `e.getModifierState('CapsLock')` on both `keydown` and `keyup` (keyup catches the CapsLock key itself). Show `Caps Lock is on.` in a node included in the input's `aria-describedby`, container `aria-live="polite"`. Hide on blur or when caps turns off. Treat as a hint, never a blocker (state is only knowable after a key event and can misreport across window focus changes).

---

# Security Decisions

## Enumeration tradeoff — an explicit, configurable design decision

Identifier-first routing is an account-existence oracle by construction. Google/Amazon/Microsoft/Slack knowingly accept the leak for conversion; Auth0 refuses existence-based routing outright; myGov's leak-free design paid ~10× in passkey adoption. There is no free lunch, so the template exposes **three modes** and defaults safe:

- **`code-first` (DEFAULT).** Always send a 6-digit OTP to the submitted address whether or not the account exists (Clerk/Notion/Medium model). The identify endpoint returns an identical body in both cases — `{"ok":true,"message":"We sent a code to {email}","challengeId":"<uuid>"}` — with a real `challengeId` minted even for nonexistent accounts. Verification doubles as email verification for new users. Zero enumeration leak; slight friction for password users (offer `Use password instead` when one exists).
- **`opaque`.** Identify always returns the same shape; the next screen is identical for both cases (password + code options); errors stay generic.
- **`route`.** Identify returns routing info and the UI branches visibly (Google/Slack model; best UX, accepts the leak). **MUST** be paired with rate limits + CAPTCHA/bot detection — the core emits a lint-style dev warning if `mode:'route'` is set without `captcha` and `rateLimits` configured.

Config shape the core ships with:

```ts
{
  enumeration: { mode: 'route' | 'opaque' | 'code-first',   // default 'code-first'
                 signupOnUnknown: boolean },
  timing:      { dummyHashOnMiss: true, minResponseMs: 200, asyncEmail: true },
  rateLimits:  { lookup:   { perIp: '10/min', perIpSustained: '50/hr', perEmail: '5/hr' },
                 password: { perAccount: '5-then-backoff' },
                 otpSend:  '3/15min/email',
                 otpVerify:'5/challenge',
                 resetSend:'3/hr/email' },
  captcha:     { provider: Hook | null, afterFailures: 3 },
  lockout:     { strategy: 'backoff', windowMin: 15, notifyUser: true, resetBypassesLockout: true },
  messages:    { loginFailed, resetSent, signupEmailSent, throttled, tokenInvalid }, // all overridable
  hooks:       { onBreachedPassword, onSuspiciousLogin, fingerprint },
}
```

## Timing side-channel defenses (server-adapter requirements, documented in the template)

- **Dummy hash on miss.** Precompute one static hash at boot (`const DUMMY_HASH = await argon2.hash('dummy-password-for-timing')`); when the user doesn't exist, run `verify(DUMMY_HASH, submittedPassword)` and discard. Never `if (!user) return 401` early (Vendure advisory GHSA-6f65-4fv2-wwch measured 166ms vs 0.6ms — trivially measurable).
- **Async email dispatch.** All OTP/magic-link/reset sends go to a queue; the handler returns immediately (OWASP WSTG: synchronous SMTP adds hundreds of ms only for real accounts).
- **Minimum-response-time floor** on identify/reset: respond no earlier than a fixed 200ms deadline (`await Promise.all([handler, delay(200)])`). A fixed floor, not random jitter — jitter averages out under repeated sampling.
- **Constant-time comparison** (`crypto.timingSafeEqual` or the hash library's verify) for all token/OTP checks.
- **HTTP layer parity:** same status code (200), same JSON schema, same headers for both branches everywhere. Diff the full response, not the prose.

## Error message policy (existence-neutral everywhere)

OWASP-derived defaults, shipped verbatim in `messages`:

| Surface | String |
|---|---|
| Login failure | `Incorrect email or password.` (never "Incorrect password" alone, never "No account found") |
| Password reset request | `If an account exists for {email}, we've sent password reset instructions. Check your spam folder if you don't see it within a few minutes.` |
| Sign-up with existing email (opaque/code-first) | `A link to activate your account has been emailed to the address provided.` — send an email either way: new users get verification, existing users get "you already have an account — sign in or reset" |
| Throttle/lockout | `Too many attempts. Try again in 15 minutes, or reset your password.` |
| Invalid/expired token or code | `This link is invalid or has expired. Request a new one.` / `That code didn't work. Check the code or resend.` |

Every existence-adjacent surface — login, sign-up, reset, OTP resend, change-email — uses the same neutrality; attackers use the weakest endpoint.

## Lockout & rate-limit hooks

- Failed-attempt counters are keyed to the **submitted identifier string** (not IP, not only real accounts) — so nonexistent emails hit the same wall and lockout messaging leaks nothing; distributed stuffing across IPs is still caught (OWASP: per-account counters).
- Escalation: 5 failures → CAPTCHA hook → time-boxed exponential backoff (starting 1s, doubling). Never silent hard lock (attacker-triggered DoS); `Forgot password?` always bypasses lockout. Return `429` + `Retry-After`.
- Notify the account owner by email on lockout ("We noticed several failed sign-in attempts") — on meaningful events only, not every failure.
- The state machine consumes rate-limit data from the adapter: on `over_email_send_rate_limit`, transition to a `cooldown` state driven by adapter-returned `resendAfterSec` — never hardcoded timers.
- Expose hooks for defense-in-depth signals: device/connection fingerprinting, IP intelligence, headless detection, breached-password checks (HIBP k-anonymity), audit counter events (detected vs mitigated).

## Password reset hardening

Token ≥128 bits from a CSPRNG; store only its hash; 30-minute expiry; single-use; invalidated on use, on reissue, and on password change. Reset page sets `Referrer-Policy: no-referrer`. No state change until the token round-trips. On successful reset: invalidate all other sessions; sign the user in by default (config `highSecurity: true` disables auto-login). OTP verify: max 5 attempts per `challengeId`, then invalidate. Honor the two most recent unexpired OTPs (handles out-of-order email delivery); issuing a third invalidates the first.

---

# Autofill & Passkey Compatibility Requirements

These are **hard invariants** — they go in AGENTS.md and are covered by DOM snapshot tests.

## Exact field attribute stacks

**Email (step 1):**
```html
<input type="email" name="email" id="email"
       autocomplete="username webauthn"
       autocapitalize="none" autocorrect="off" spellcheck="false"
       required autofocus>
```
- `autocomplete="username webauthn"` — space-separated, `username` first, `webauthn` last (order is specified). `username` is what password managers key on even for emails; `webauthn` opts into passkey conditional UI.
- **No `inputmode`** — `type="email"` already selects the correct keyboard. *(Conflict resolved: brief 1 added `inputmode="email"`; brief 3 is correct that it's redundant with `type="email"` — omit it.)*
- Suppression attributes set **directly on the input** (iOS ignores inherited `autocapitalize` and autocorrects username fields by default).

**Password, sign-in:** `<input type="password" name="password" id="current-password" autocomplete="current-password" required>` (optionally `autocomplete="current-password webauthn"` so passkeys also surface on step 2).

**Password, sign-up:** `id="new-password" autocomplete="new-password"` (triggers Chrome/Safari strong-password generation), `aria-describedby` pointing at the rules text; consider iOS `passwordrules`. If a confirm field ever exists (it shouldn't — see Sign-up Spec), `new-password` goes on **both**.

**OTP:** `<input type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>` — never `type="number"` (spinners, stripped leading zeros).

**Name (onboarding):** `autocomplete="name" autocapitalize="words" spellcheck="false"`.

## DOM-structure invariants (MUST hold)

1. **One persistent `<form method="post" action="…">` per auth process, never unmounted between steps.** Steps are panels toggled with visibility inside the form — never conditional-render a new `<form>` (Chromium groups credentials per form; remounting breaks fill and save). Sign-in and sign-up are **separate** `<form>` elements if both exist on a page.
2. **The password step's form contains a prefilled username field:**
   ```html
   <input type="email" name="email" autocomplete="username"
          value="user@example.com" readonly tabindex="-1"
          aria-hidden="true" class="visually-hidden">
   ```
   Hiding technique matters: use off-screen clip CSS (`position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden`) — **not** `display:none`, not the `hidden` attribute, not `opacity:0` (LastPass fails to fill with all three). Pre-render the password input in the DOM from step 1 (hidden the same way) so managers that fill on page load find it.
3. **Stable, unique `name`/`id` values** across renders and deploys — no hashed/random React ids on auth fields; Chromium heuristics and Apple AutoFill key on them.
4. **A real `<button type="submit">`** in every form (Enter-to-submit, iOS "go", manager auto-submit). Never a styled `<div>`.
5. **Never `autocomplete="off"`** on credential fields (browsers ignore it there; it only breaks compliant managers) and never block paste.
6. **Show/hide toggle flips `type` on the SAME input element** (`password` ↔ `text`), default `password`; name/id/autocomplete unchanged. Never mount a fresh input or default to `type="text"`.
7. **Signal success to managers in the SPA:** on auth success, `history.pushState()`/`replaceState()` AND remove the form from the DOM, with a real HTTP success status from the endpoint. On failure, keep the form mounted with values intact.

## Passkey conditional UI

Markup alone does nothing — passkeys only appear in the autofill dropdown while a conditional request is pending. On step-1 mount:

```ts
if (window.PublicKeyCredential
    && PublicKeyCredential.isConditionalMediationAvailable
    && await PublicKeyCredential.isConditionalMediationAvailable()) {
  const ac = new AbortController();
  const cred = await navigator.credentials.get({
    publicKey: { challenge, rpId, allowCredentials: [], userVerification: 'preferred' },
    mediation: 'conditional',
    signal: ac.signal,
  });
  // resolve → POST /api/webauthn/authenticate, skip all steps
}
```

- `userVerification: 'preferred'`, never `'required'` (biometric-less devices get repeated system-password prompts); verify the UV flag server-side.
- `ac.abort()` before any modal WebAuthn call; swallow `AbortError`; treat `NotAllowedError` as user-cancel.
- Server needs a username-less challenge endpoint. If `authenticatorAttachment === 'cross-platform'`, offer local passkey enrollment after login.

## Test matrix (release gate)

Chrome/Android, Safari/iOS (iCloud Keychain), Firefox, 1Password, LastPass, Bitwarden, KeepassXC. Per manager: (1) fresh fill of both steps → save prompt captures **both** email and password; (2) return visit → one-tap fill populates hidden email + password; (3) sign-up triggers strong-password suggestion; (4) passkey appears in the email field's dropdown (HTTPS + registered passkey).

---

# Accessibility Requirements

## Focus management

- **Step change:** move focus programmatically to the new step's heading — `<h1 tabindex="-1">Enter your password</h1>`, `headingRef.focus()` in `requestAnimationFrame` after mount/transition. Do **not** autofocus the first input of later steps, and do **not** fire an aria-live announcement on top of the focus move (conflicting speech).
  *Conflict resolved:* brief 1 said "focus the first field and announce via live region"; brief 4's cross-SR testing (Marcy Sutton / VA.gov pattern) wins — heading focus announces context by itself. The routed email must be adjacent text to the heading (`Signing in as user@example.com` + `Not you?` button) so context is read.
- **Failed submit:** focus the first invalid input (its label + error announce via `aria-describedby`); for multi-error forms, focus a `tabindex="-1"` error summary.
- **Loading:** do not remove focus from the submit button while pending.
- One visually-hidden `aria-live="polite"` status region exists for **async events only** ("Checking your email…", "New code sent…"), never for step changes.

## Error ARIA wiring

- `aria-describedby` + `aria-invalid` — **not** `aria-errormessage` (not announced when tabbing, per Roselli's testing), and **no** `role="alert"`/`aria-live="assertive"` on inline field errors (clips the next field's name; Chrome+JAWS double-announces because describedby changes are already treated as implicitly live).
- Error containers are permanently in the DOM (visibility toggled): `<input id="email" aria-describedby="email-error email-hint" aria-invalid="true">` — error ID **before** hint ID so the error announces first.
- Set `aria-invalid="true"` only after a real validation failure; **remove the attribute entirely** when fixed (don't set `"false"`); never on pristine fields.

## WCAG 2.2 specifics

- **SC 3.3.8 Accessible Authentication (AA):** never block paste anywhere (failure F109), never fight password managers, OTP codes fully pastable, and at least one non-memorization path always present (OAuth, emailed code, passkey — the template's default flow satisfies this by construction). No transcription CAPTCHAs as the only path.
- **SC 1.3.5 Input Purpose:** satisfied by the exact autocomplete tokens above.
- **SC 2.5.8 Target Size (AA):** every control ≥24×24 CSS px floor; template targets **44×44+** (inputs/buttons min-height 44–48px; the eye-toggle gets an explicit 44px hit area even with a 20px glyph; `Forgot password?`-type links padded to ≥24px with ≥24px center-to-center spacing).
- **SC 1.4.1 Use of Color:** strength meter and checklist states use icon + text + color, never color alone.
- **SC 2.3.3 / prefers-reduced-motion:** base styles motionless; slides opt in via `@media (prefers-reduced-motion: no-preference)`; reduced users get ≤150ms opacity fade or instant swap. The submit spinner is gated too (fallback: opacity pulse or plain "Signing in…" text).
- Inputs `font-size ≥ 16px` (prevents iOS auto-zoom); ~20px on mobile recommended.

## Loading button (zero layout shift, reliable announcement)

Fixed dimensions (`position:relative; min-width` reserved); label hidden with `visibility:hidden`; spinner absolutely positioned over it. Announce state via `aria-label="Signing in…"` (or visually-hidden text) — do **not** rely on `aria-busy` (inconsistently conveyed; can hide the button's children from SRs).

## Show/hide password toggle

Real `<button type="button" aria-pressed="false" aria-label="Show password as plain text. Warning: this will display your password on the screen.">`, after the input in DOM order, flips to `aria-pressed="true"` / "Hide password". Doesn't touch value, focus, or autocomplete. Re-masking on blur is fine; no aggressive auto-re-mask timers.

---

# Sign-up Flow Spec

**Flow (code-first default):** email (step 1, shared) → `Verify code` OTP screen → password screen (config) → onboarding (name etc., outside the template).

## Fields

- **Sign-up collects email + password only.** Everything else (name, company, role, avatar) defers to post-verification onboarding — each extra field costs ~8–10pp of conversion (Baymard). Config `passwordless: true` drops the password screen entirely (`Add a password later in Settings`).
- **No confirm-password field, ever.** It caused >25% of sign-up abandonment (Formisimo); the show/hide toggle + reset flow covers the residual risk. NIST 800-63B also requires paste and display options.
- **Name:** not at sign-up. If a host product insists, one `Full name` field (`autocomplete="name"`), single-word accepted, no character whitelist; split given/family only under legal/payment constraints (W3C personal-names guidance).

## Password policy (NIST SP 800-63B)

- Length ≥8 (client + server), `maxlength ≥ 64`, **no composition rules** (SHALL NOT per Rev 4), paste always allowed.
- Breach screening via HIBP k-anonymity (`GET https://api.pwnedpasswords.com/range/{sha1prefix5}`), exposed as the `onBreachedPassword` hook.

## Strength UX (zxcvbn)

- Use zxcvbn / `@zxcvbn-ts` — never character-class heuristics (they rate `P@ssw0rd1` strong and passphrases weak).
- Call `zxcvbn(password, [email, name])` so identifier-derived passwords score low. Gate submit on **score ≥ 3** (config `minScore`, `2` allowed for low-risk apps). Never block typing, only submit.
- Surface `feedback.warning` as the meter caption (populated at score ≤ 2).
- Visual: 4-segment bar, red/orange/yellow/green + text label Weak/Fair/Good/Strong; label changes announced via `aria-live="polite"`; icon+text+color (WCAG 1.4.1).
- **Lazy-load** zxcvbn on password-field focus (dynamic import — ~400 kB gzipped of dictionaries); debounce 50–100ms; runtime ~5–20ms/keystroke.
- Requirements display: with NIST policy there are effectively two rules, so show a single `At least 8 characters` line that flips from neutral dot to green check live, plus the meter. Rules visible **before** first keystroke; unmet items turn red only after blur/submit (reward early, punish late).

## Verification (OTP screen)

- **One input**, never six boxes (breaks paste, `one-time-code` autofill, and screen readers). If a segmented look is wanted, style ONE input with letter-spacing/background stripes.
- Attributes: as specified in the Autofill section. Autofocus this input on screen load (it is the unambiguous single point of attention).
- **Auto-submit on 6th digit** with paste sanitization: on `input`, `value.replace(/\D/g,'').slice(0,6)`; when length === 6, `form.requestSubmit()`. Guard in-flight double submits; on rejection, clear, refocus, show `That code didn't work. Check the code or resend.` — never re-fire the same wrong value. Keep the visible `Verify code` button (a11y + JS-failure fallback). *(Conflict resolved: brief 1 was lukewarm on auto-submit; brief 5's spec with the wrong-code guard is adopted.)*
- **Server:** 6 random digits, 10-minute expiry stated in the email ("This code expires in 10 minutes"), constant-time compare, 5 attempts per challenge then invalidate, honor last 2 unexpired codes.
- **Resend:** disabled 30s with live countdown label `Resend code in 0:27` → enabled `Resend code`; escalate per resend 30s → 60s → 120s; server cap 5 sends/hr/email regardless of client. On resend: transient `New code sent to user@example.com` (polite live region). Escape hatches: spam-folder hint after ~60s, `Use a different email` link. Always show the destination email on this screen.
- If SMS OTP is ever added: WebOTP API (`navigator.credentials.get({otp:{transport:['sms']}})`), abort on manual submit.

## Email typo suggestion (mailcheck)

- Run a mailcheck-style check **on blur** (never per keystroke — flags every partial domain): split at `@`, sift3/sift4 edit distance against known-domain lists; thresholds `domainThreshold=2, secondLevelThreshold=2, topLevelThreshold=2`; correct SLD and TLD independently (`hotmail.cmo` → `hotmail.com`).
- Embed mailcheck's default lists (gmail.com, googlemail.com, icloud.com, me.com, aol.com, msn.com, ymail.com, comcast.net, btinternet.com, web.de, qq.com, …; SLDs yahoo/hotmail/mail/live/outlook/gmx; TLDs com/net/org/co.uk/de/fr/…) in `lib/auth/email-domains.ts` so hosts can extend.
- UX: render under the field — `Did you mean user@gmail.com?` — with the corrected address as a button that replaces the value and refocuses; dismissible; `role="status"`. **Suggestion only — never auto-correct or block** (real domains exist one edit from gmail.com).

## Terms consent

One line adjacent to the primary button: `By continuing, you agree to the Terms of Service and Privacy Policy.` — links styled as links, `target="_blank" rel="noopener"`, ≥12px readable text (conspicuousness and proximity are what courts weigh for clickwrap enforceability). Log timestamp + ToS version + user id at account creation. An explicit **unchecked** checkbox only for GDPR marketing consent (separate, never gating the button) or regulated domains. Never pre-check anything (unenforceable and invalid under GDPR).

---

# Architecture Requirements

## Distribution: copy-source via a shadcn-compatible registry

- Consumers **own the source** (shadcn model) — no npm package for the UI. Publish `registry.json` with items conforming to `https://ui.shadcn.com/schema/registry-item.json`: `registry:block` for the multi-file flow, `registry:lib` for machine + adapter interface, `registry:hook` for the connect layer, `registry:component` per step. Declare `dependencies`, `registryDependencies` (`["button","input","label"]`), `files` with `target` aliases (`@components/`, `@lib/`, `@hooks/`), `cssVars` (scoped `theme`/`light`/`dark`), `envVars` (`AUTH_SECRET`), and `docs` pointing at the port checklist.
- Release gate: `npx shadcn add <registry-url>` into a fresh Next.js and a fresh Vite project.

## Headless core (Zag pattern)

- Framework-agnostic state machine in `lib/auth/machine.ts` — zero React/DOM imports. Explicit state union, never boolean soup:
  `'identifier' | 'checking' | 'password-signin' | 'verify-otp' | 'create-account' | 'sso-redirect' | 'cooldown' | 'done'`.
- Connect layer exposes **prop getters** the presentation binds blindly: `api.getRootProps() / getLabelProps() / getInputProps()` (carries type/autocomplete/aria-invalid/aria-describedby), `getSubmitProps()`, `getErrorProps()`, plus `api.step`, `api.isLoading`, `api.error`.
- Downshift-style `stateReducer(state, actionAndChanges)` option so consumers can veto/modify any transition without forking.
- `enumerationSafe`/mode flags live in the machine config; cooldowns are driven by adapter-returned `resendAfterSec`.

## Styling contract: data attributes, not class names

Every prop getter stamps `data-scope="auth-flow"` and `data-part="root|input|label|submit|error|divider|oauth-button|email-chip|otp-input|strength-meter"`. State via attributes: `[data-state="checking|error"]`, `[data-invalid]`, `[data-loading]`, `[data-disabled]`. The default skin is a separate deletable file; the core contains zero color/spacing values.

## Token layering

- Three tiers — primitive → semantic → (optional) component — as CSS custom properties. **Components reference semantic tokens only** (`var(--primary)`, never a hex/oklch literal or a primitive).
- Adopt shadcn's semantic vocabulary verbatim for zero-mapping drop-in: `--background/--foreground`, `--card/--card-foreground`, `--popover`, `--primary/--primary-foreground`, `--secondary`, `--muted/--muted-foreground`, `--accent`, `--destructive/--destructive-foreground`, `--border`, `--input`, `--ring`, `--radius`. Base token = surface, `-foreground` = text on it — always use matching pairs. OKLCH values. Keep the semantic layer under ~150 tokens.
- **Dark mode:** define light on `:root`; dark under `@media (prefers-color-scheme: dark)`; then explicit `:root[data-theme="light"]` and `:root[data-theme="dark"], .dark` overrides that win in both directions. No dark-mode CSS in components. Tailwind v4 bridge via `@theme inline { --color-background: var(--background); … }`.

## Adapter port (ports-and-adapters, Auth.js conventions)

```ts
interface AuthAdapter {
  checkIdentifier(email: string): Promise<Result<{ methods: Array<'password'|'otp'|`oauth:${string}`|'sso'> }>>;
  signInWithPassword(email: string, password: string): Promise<Result<Session>>;
  signUp(email: string, password?: string): Promise<Result<{ requiresVerification: boolean }>>;
  sendOtp(email: string): Promise<Result<{ challengeId: string; resendAfterSec: number }>>;
  verifyOtp(email: string, code: string): Promise<Result<Session>>;
  signInWithOAuth(provider: string): Promise<Result<void>>;
}
```

- Adapters return normalized plain objects — vendor types (Supabase `Session`, Clerk `User`) never cross the boundary; convert dates, strip driver metadata; lookups return `null` for not-found; creation failures throw.
- **Typed error results** (Supabase model — match on `code`, never message or HTTP status):
  `type AuthResult<T> = { ok: true; data: T } | { ok: false; error: { code: AuthErrorCode; status?: number; message: string } }`
  with the closed union: `invalid_credentials | email_exists | email_not_confirmed | weak_password | otp_expired | over_email_send_rate_limit | over_request_rate_limit | validation_failed | email_address_invalid | signup_disabled | session_expired | user_banned | network_error | unknown`. Unclassifiable vendor errors map to `unknown` (raw code logged, never surfaced).
- One `errorCopy: Record<AuthErrorCode, string>` map in the presentation layer — the single file consumers edit for tone/i18n.
- Ship reference adapters (`supabase`, `authjs`, `mock`) plus `adapter.contract.test.ts` that any adapter must pass. The mock adapter is the dev default and the contract reference.

## File layout (flat, single-purpose, AI-portable)

```
lib/auth/machine.ts                 # registry:lib — pure statechart
lib/auth/adapter.ts                 # port interface + Result/error types
lib/auth/adapters/{supabase,authjs,mock}.ts
lib/auth/adapter.contract.test.ts
hooks/use-auth-flow.ts              # registry:hook — connect layer
components/auth/{identifier-form,password-form,otp-form,oauth-buttons}.tsx
components/auth/AGENTS.md           # travels with the copied code (nearest-file-wins)
styles/auth-tokens.css              # via registry cssVars
lib/auth/error-copy.ts, strings.ts  # all user-facing copy
```

## AGENTS.md porting protocol

One AGENTS.md at the template root (CLAUDE.md is a one-line pointer to it; never duplicate rules across tool files). Exact section skeleton:

1. **What this is** — 3 lines.
2. **Invariants — never change when porting:** the state union and transition table verbatim; every `autocomplete`/`type`/`inputmode` attribute value; the persistent-form and hidden-username DOM invariants; all `aria-*` and `data-part` attributes; the `AuthErrorCode` union and "match on code, never message"; "components reference only semantic tokens, never raw colors."
3. **Variation points — expected to change:** token values in `auth-tokens.css`; copy in `error-copy.ts`/`strings.ts`; the default skin file; which adapter is wired.
4. **Port checklist** as literal steps: map each semantic token to the host's nearest equivalent (ours → theirs table); pick/implement one adapter and run its contract test; wire routes; delete unused adapters.
5. **Verification — exact commands:** `npm run test -- auth-flow.machine.test.ts` (transition-table snapshot), `npm run test:adapter -- --adapter=<name>` (contract test), an axe/a11y check command, and the autofill test-matrix script.

Invariants without enforcement are decoration: the machine snapshot test, adapter contract test, DOM-attribute snapshot test, and a11y check are the enforcement mechanism, named by exact command.

---

# Copy Guidelines

**Tone rules:** specific, constructive, blame-free; never "invalid", "illegal", "forbidden", "authentication failure"; state what happened and the fix; always preserve the user's input; no humor in errors. All strings live in `strings.ts`/`error-copy.ts` and are overridable.

**Button labels:**

| Context | Label |
|---|---|
| Step 1 submit | `Continue` |
| Password sign-in submit | `Sign in` |
| Sign-up final submit | `Create account` |
| OTP submit | `Verify code` |
| Social/SSO | `Continue with Google` / `Continue with Apple` / `Continue with SSO` |
| Resend (cooldown) | `Resend code in 0:27` → `Resend code` |
| Password toggle | aria-label `Show password as plain text. Warning: this will display your password on the screen.` → `Hide password` |

**Headings & context:** `Sign in or create an account` (step 1) · `Welcome back` (password branch) · `Check your email` + `We emailed a code to user@example.com` (OTP) · `Create your account` + `Looks like you're new here. Finish setting up your account for user@example.com.` (post-verification sign-up) · `Signing in as user@example.com` + `Not you?` chip context · `Your organization <Acme> uses single sign-on. Continue to <Okta> to sign in.` (SSO interstitial).

**Exact recommended strings:**

| Situation | String |
|---|---|
| Login failure | `Incorrect email or password.` |
| Password-step mismatch (route mode) | `That email and password don't match. Try again, or reset your password.` |
| Email format error | `Enter an email address in the format name@example.com.` |
| Empty email on submit | `Enter your email to continue.` |
| Reset requested | `If an account exists for user@example.com, we've sent password reset instructions. Check your spam folder if you don't see it within a few minutes.` |
| Existing email at sign-up | `A link to activate your account has been emailed to the address provided.` |
| Bad OTP | `That code didn't work. Check the code or resend.` |
| Expired/invalid link | `This link is invalid or has expired. Request a new one.` |
| Throttled | `Too many attempts. Try again in 15 minutes, or reset your password.` |
| Caps Lock | `Caps Lock is on.` |
| Typo suggestion | `Did you mean user@gmail.com?` |
| Resend confirmation | `New code sent to user@example.com` |
| OAuth-collision (route mode) | `You previously signed in with Google. Continue with Google to access your account.` |
| Terms line | `By continuing, you agree to the Terms of Service and Privacy Policy.` |
| Mode-switch links | `Already have an account? Sign in` / `New here? Create an account` |
| OTP email body must state | `This code expires in 10 minutes.` |

**Never ship:** "No account found for this email", "This account is locked" (existence-gated), "Reset email sent!" (existence-gated), "Invalid input", "Submit".
