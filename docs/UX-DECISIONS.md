# UX Decisions

The decision log for this template, **as built**. Each entry: the decision,
why, and where it came from. Full research synthesis:
[RESEARCH-BRIEF.md](./RESEARCH-BRIEF.md); binding contract:
[SPEC.md](./SPEC.md). Where the two differ, the SPEC won deliberately — see
[Deliberate deviations](#deliberate-deviations-from-the-research-brief).

## Decisions

### Flow & routing

1. **Identifier-first, single entry point.** Step one is a heading, optional
   OAuth buttons, one email field, one `Continue`. The adapter's `lookup`
   routes to sign-in, sign-up, OTP, or SSO — the user never chooses.
   *Rationale:* converged industry pattern; prerequisite for home-realm
   discovery and passkey routing. *Sources:* Slack, Google, Notion, Vercel,
   Auth0 Universal Login, Yubico.
2. **Merged sign-up/sign-in — never ask "do you have an account?"** No
   tabs, no mode switch; heading reads "Sign in or create an account".
   *Rationale:* users reliably get the question wrong; the system knows.
   *Sources:* Vercel, Notion, Slack, Clerk's `signUpIfMissing` API.
3. **Branch communicated by copy, not chrome.** `signIn` says "Welcome back";
   `signUp` says "Create your account" + "Looks like you're new here…"; the
   layout stays constant. *Sources:* Slack, Notion, Vercel; learnui.design.
4. **Email pill on every later step.** The entered address renders as
   `EmailPill` — a real button (aria-label `Change email address: {email}`)
   that returns to the email step with the value preserved
   (`flow.editEmail()` keeps `state.email`). *Rationale:* the primary
   recovery path for mistyped emails. *Sources:* Google's account pill;
   learnui.design.
5. **SSO home-realm discovery before any password UI.** `lookup` returning
   `{ status:'sso' }` routes to an interstitial ("Your organization uses …")
   with a `Continue with SSO` link to the IdP; SSO-managed users never see a
   password field. *Sources:* Auth0 identifier-first docs; Slack workspace
   SSO.
6. **Email OTP over magic links.** The passwordless path is a 6-digit code
   (`verifyCode` step), not a link. *Rationale:* corporate link-scanners
   consume magic links; cross-device opens strand the original session —
   exactly why Vercel switched to codes. *Sources:* Vercel; brief §6.
7. **Lossless back navigation.** Email lives in machine state and survives
   pill-clicks, errors, and branch switches; `back()` covers
   forgotPassword/resetSent. Browser-history binding exists but is opt-in
   (`bindHistory` — see deviation 5). *Sources:* learnui.design; Google
   account-chooser behavior.

### Buttons, labels & copy

8. **Honest labels: `Continue` first, action names at the end.** `Continue`
   (email) → `Sign in` / `Create account` / `Verify code` / `Send reset
   link`. Never "Submit"; never "Sign in" while the outcome is unknown.
   *Sources:* web.dev; Notion/Vercel/Dropbox; Google.
9. **Submit buttons are never `disabled`.** Double-submit protection is the
   machine's `pending` guard plus a visual state (`data-pending`, fixed
   dimensions, spinner over a hidden label, `aria-label` swap). Disabling
   drops focus and strands keyboard/SR users. *Sources:* Adrian Roselli,
   Adam Silver. (SPEC §11.6)
10. **Existence-neutral error copy everywhere.** `invalid-credentials`
    renders "Incorrect email or password." — never "no account found";
    `resetSentContext` is "If an account exists for {email}…". Tone rules
    ban "invalid", "forbidden", "authentication failure". *Sources:* OWASP
    authentication guidance. (SPEC §11.8)
11. **All strings live in `AuthCopy`** (`src/core/copy.ts`, override via
    `config.copy`, merge with `mergeCopy`). Components contain zero string
    literals; errors are codes mapped to copy; `detail` is never rendered.
    (SPEC §11.7) — this is also the i18n surface.

### Forms, validation & autofill

12. **Reward early, punish late.** Fields validate on blur of non-empty
    input; once invalid they revalidate per keystroke and the error clears
    the instant it's fixed; empty-required errors fire only on submit;
    password strength is live while typing. *Sources:* Smashing Magazine /
    Konjević live-validation research.
13. **Visible labels above fields; placeholders only as format examples**
    (`Email` label + `name@example.com` placeholder). *Sources:* NN/g
    (memory load, contrast, AT support).
14. **One persistent `<form>` + hidden autofill inputs.** The form is never
    remounted across steps; post-email steps carry a visually-hidden readonly
    `username` input; the email step pre-renders a hidden `current-password`
    input to catch page-load autofill; hiding uses clip-path (managers skip
    `display:none`); success removes the form (the SPA save-prompt signal).
    Full mechanics: [ARCHITECTURE.md §4](./ARCHITECTURE.md). *Sources:*
    Chromium per-form credential grouping; LastPass fill behavior. (SPEC
    §11.1–2)
15. **Exact autocomplete stacks, stable ids.** `username webauthn` (email —
    no `inputMode`, redundant with `type="email"`), `current-password`,
    `new-password`, `one-time-code`, `name`; ids `auth-email`,
    `auth-password`, `auth-new-password`, `auth-code` — never generated.
    Never `autocomplete="off"` on credentials; never block paste (WCAG
    3.3.8). *Sources:* WHATWG autofill spec; brief's attribute-stack section.
    (SPEC §11.3–4)
16. **Email typo suggestion on blur, never per keystroke.**
    `suggestEmailCorrection` (Damerau–Levenshtein ≤ 2 against
    `KNOWN_EMAIL_DOMAINS`, independent TLD fixes). Rendered as a dismissible
    `Did you mean {addr}?` button that replaces the value and refocuses —
    never auto-corrects, never auto-submits (real domains exist one edit from
    gmail.com). *Sources:* mailcheck.
17. **Passkey conditional UI as a host slot.** `getPasskeySession(signal)`
    runs while the email step is mounted so registered passkeys appear in the
    email field's dropdown; the template aborts on unmount and before submit,
    restarts the request with a fresh signal when a submit fails while the
    email step remains (so one mis-typed address never kills the passkey
    suggestion), and completes via `flow.completeExternally(session)`.
    WebAuthn server work stays host-owned. *Sources:* brief's
    conditional-mediation section.
18. **Last-used method badge.** `localStorage['auth:last-method']` (guarded
    access) badges the matching OAuth button "Last used"; set on OAuth click
    and on password/code success. *Source:* Vercel.

### Sign-up specifics

19. **Collect email + password only; name is opt-in** (`collectName`,
    default false — defer profile data to onboarding). *Rationale:* each
    extra field costs ~8–10pp of conversion. *Sources:* Baymard.
20. **No confirm-password field, ever.** Show/hide toggle + reset flow cover
    the risk. *Rationale:* >25% of sign-up abandonment traced to it.
    *Sources:* Formisimo; NIST 800-63B (paste + display requirements).
21. **NIST password policy: length only.** `minLength: 8`, `maxLength: 256`
    (passphrases welcome), no composition rules; the policy is the *only*
    submit gate — the strength score never blocks. *Sources:* NIST SP
    800-63B.
22. **Strength meter: informative, honest, pluggable.** 4 segments +
    label (icon + text + color, never color alone — WCAG 1.4.1), polite
    announcements debounced 500ms. The built-in scorer penalizes exactly what
    naive meters miss (common roots with digit suffixes, email-derived
    passwords, sequences); zxcvbn is a 5-line swap via `assessStrength`
    ([THEMING.md §7](./THEMING.md)). See deviation 3.
23. **Requirements visible before typing.** `.auth-rule` lines render
    neutral dots pre-input, flip to checks when met, and turn red only after
    blur/submit — reward early, punish late applied to rules. *Sources:*
    brief's sign-up spec.
24. **One-line clickwrap terms.** "By continuing, you agree to the {terms}
    and {privacy}." adjacent to the button, real links
    (`target="_blank" rel="noopener noreferrer"`), nothing pre-checked.
    *Rationale:* proximity + conspicuousness is what makes clickwrap
    enforceable; pre-checked boxes are invalid under GDPR.

### Verification (OTP)

25. **One input, never six boxes.** Six boxes break paste,
    `one-time-code` autofill, and screen readers; a segmented *look* is a
    styling choice on one input (`.auth-code-input`, monospace,
    letter-spaced). (SPEC §11.14)
26. **Auto-submit at 6 digits, with a repeat guard.** Input sanitizes to
    digits (paste-friendly), `form.requestSubmit()` fires once at length 6;
    the machine records the last rejected code and silently ignores an
    identical resubmission; on rejection the field clears and refocuses. A
    visible `Verify code` button remains (a11y + no-JS fallback). *Sources:*
    brief §Verification (conflict resolved in favor of guarded auto-submit).
27. **Resend with honest cooldown.** Resend is `aria-disabled` (never
    `disabled`) with a live `Resend code in 0:27` countdown driven by
    `resendAvailableAt` — the adapter's `resendAfterSec` always wins over the
    config fallback (default 30s). Success announces "New code sent to
    {email}" via the polite region. Spam-folder hint appears after 45s.

### Motion, focus & accessibility

28. **Directional slide+fade, motion strictly opt-in.** Outgoing 150ms
    ease-in fade + 24px slide; incoming 250ms `cubic-bezier(0.2,0,0,1)`;
    card height animates. Every animation (slides, alert shake, spinner,
    strength transitions) lives inside
    `@media (prefers-reduced-motion: no-preference)`; base CSS is motionless.
    *Sources:* Material 3 duration tokens; WCAG 2.3.3; MDN. (SPEC §11.11)
29. **Focus moves on step change; one polite region for async only.**
    Default focus target is the step's primary input (see deviation 2), with
    routing context wired into `aria-describedby`; `'heading'` mode is one
    prop away. Failed submit focuses the first invalid input. The single
    visually-hidden `role="status"` region announces only async events
    ("Checking your email…", "New code sent…") — step changes are announced
    by the focus move, never doubled by the region. *Sources:* Marcy Sutton;
    VA.gov pattern. (SPEC §11.9)
30. **Error ARIA that actually announces.** `aria-describedby` with the
    error id *before* the hint id; `aria-invalid` present only during a real
    error and **removed** when fixed (never `"false"`, never on pristine
    fields); no `role="alert"` on field errors (double-announcement,
    clipping). Error/hint nodes stay in the DOM with `data-visible` toggles.
    *Sources:* Adrian Roselli's SR testing. (SPEC §11.10)
31. **Caps Lock hint, never a blocker.** `getModifierState('CapsLock')` on
    both keydown and keyup, surfaced politely inside the password field's
    `aria-describedby`, hidden on blur or when caps turns off — a hint,
    because the state is only knowable after a key event.
32. **Show/hide password on the same node.** The toggle flips `type`
    (`password`↔`text`) on one input — never remounts — keeping value, focus,
    caret, and manager bindings; `aria-pressed` + explicit warning label;
    default masked; no auto-re-mask timer. (SPEC §11.5)
33. **Target sizes and text sizes above floors.** Controls ≥ 44px
    (`--auth-control-height`), 44px hit area on the eye toggle even with a
    20px glyph, links padded to ≥24px; input font ≥16px so iOS never
    focus-zooms. *Sources:* WCAG 2.5.8 (24px floor; template targets 44).

## Deliberate deviations from the research brief

The brief (RESEARCH-BRIEF.md) is the evidence; the SPEC made seven deliberate
product calls against it. Reproduced honestly (SPEC §14):

1. **Default enumeration mode is `route`, not `code-first`.** The brief
   defaults to code-first because identifier-first routing is an
   account-existence oracle. This template's product requirement is the
   Slack/Google visible-branch UX, so route mode ships as the default —
   **with the tradeoff documented prominently**: the server-side checklist
   (rate limits, dummy hash, 200ms floor, async email, response parity) is
   mandatory reading in [ADAPTERS.md §7](./ADAPTERS.md), and code-first is
   fully supported by the same machine — an adapter that returns
   `methods:['otp']` for everyone ([ADAPTERS.md §8](./ADAPTERS.md)).
2. **`stepFocus` defaults to `'input'`, not `'heading'`.** The brief's
   accessibility research favors heading focus on step change. The shipped
   default follows the product-converged pattern (Google, Slack): focus the
   primary input, with routing context preserved for screen-reader users via
   `aria-describedby` on that input. Strict-WCAG deployments set
   `stepFocus="heading"` — one prop.
3. **No zxcvbn dependency.** The brief mandates zxcvbn; a copy-in template
   shouldn't impose ~400 kB of dictionaries. The built-in scorer explicitly
   penalizes the failure cases character-class heuristics are criticized for
   (common roots + trailing digits, identifier-derived passwords, sequences),
   and `assessStrength` makes lazy zxcvbn a 5-line swap
   ([THEMING.md §7](./THEMING.md)). The score never gates submission either
   way.
4. **Class-based styling contract, not `data-part` attributes.** The brief
   proposes Zag-style `data-scope`/`data-part`. Classes with an `auth-`
   prefix plus `data-state` attributes are simpler, greppable, and
   collision-safe; design tokens remain the actual theming surface, so the
   difference is cosmetic to consumers.
5. **History integration is opt-in** (`bindHistory` in `src/core/history.ts`)
   rather than automatic pushState per step. Host routers (Next, React
   Router) own history in real apps; two writers corrupt the stack.
6. **No shadcn `registry.json` in v1.** Distribution is plain copy-in;
   registry packaging is a documented future enhancement
   ([ARCHITECTURE.md §8](./ARCHITECTURE.md)).
7. **No `maxlength` attribute on the OTP input.** The brief's attribute stack
   includes `maxlength="6"`, but browsers enforce maxlength on paste *before*
   the input event fires: pasting a space-formatted code (`123 456` — a
   common OTP email rendering) gets clamped to `123 45`, sanitizes to five
   digits, and never auto-submits — conflicting with the brief's own "OTP
   codes fully pastable" requirement (WCAG 3.3.8). The input's sanitizer
   (`replace(/\D/g,'').slice(0,6)`) enforces the six-digit cap after
   stripping non-digits instead, so every paste shape survives. (SPEC §14.7)

## Copy, as shipped

The complete `AuthCopy` defaults from `src/core/copy.ts` (SPEC §7). Override
any subset via `config.copy`; functions receive the interpolated values.

| Key | Default |
|---|---|
| `emailHeading` | `Sign in or create an account` |
| `emailLabel` | `Email` |
| `emailPlaceholder` | `name@example.com` |
| `continue` | `Continue` |
| `orDivider` | `or` |
| `lastUsed` | `Last used` |
| `suggestion` | ``(addr) => `Did you mean ${addr}?` `` |
| `signInHeading` | `Welcome back` |
| `signInContext` | ``(email) => `Signing in as ${email}` `` |
| `passwordLabel` | `Password` |
| `signIn` | `Sign in` |
| `forgotPassword` | `Forgot password?` |
| `signUpHeading` | `Create your account` |
| `signUpContext` | ``(email) => `Looks like you're new here. Set a password for ${email} to get started.` `` |
| `newPasswordLabel` | `Create a password` |
| `nameLabel` | `Name` |
| `createAccount` | `Create account` |
| `minLengthRule` | ``(n) => `At least ${n} characters` `` |
| `termsNotice` | `By continuing, you agree to the {terms} and {privacy}.` (React splits on tokens) |
| `termsLinkText` | `Terms of Service` |
| `privacyLinkText` | `Privacy Policy` |
| `verifyHeading` | `Check your email` |
| `verifyContext` | ``(email) => `We emailed a code to ${email}.` `` |
| `codeLabel` | `6-digit code` |
| `verify` | `Verify code` |
| `resend` | `Resend code` |
| `resendIn` | ``(sec) => `Resend code in ${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}` `` |
| `codeSent` | ``(email) => `New code sent to ${email}` `` |
| `spamHint` | `Don't see it? Check your spam folder.` |
| `forgotHeading` | `Reset your password` |
| `forgotContext` | ``(email) => `We'll send a reset link to ${email}.` `` |
| `sendReset` | `Send reset link` |
| `resetSentHeading` | `Check your email` |
| `resetSentContext` | ``(email) => `If an account exists for ${email}, we've sent password reset instructions. Check your spam folder if you don't see it within a few minutes.` `` |
| `backToSignIn` | `Back to sign in` |
| `ssoHeading` | `Single sign-on` |
| `ssoContext` | ``(provider) => provider ? `Your organization uses ${provider} to sign in.` : "Your organization uses single sign-on."`` |
| `continueWithSso` | `Continue with SSO` |
| `successHeading` | `You're in` |
| `successContext` | `Redirecting…` |
| `editEmail` | ``(email) => `Change email address: ${email}` `` (aria-label) |
| `dismissSuggestion` | `Dismiss suggestion` (aria-label for the suggestion's × button) |
| `showPassword` | `Show password as plain text. Warning: this will display your password on the screen.` |
| `hidePassword` | `Hide password` |
| `capsLockOn` | `Caps Lock is on.` |
| `strength` | `["Too short", "Weak", "Fair", "Good", "Strong"]` |
| `checking` | `Checking your email…` (polite status while lookup pending) |

Error copy (`copy.errors`, keyed by `AuthErrorCode`):

| Code | Default |
|---|---|
| `invalid-email` | `Enter an email address in the format name@example.com.` |
| `invalid-email-empty` | `Enter your email to continue.` (used when `detail === 'empty'`) |
| `invalid-credentials` | `Incorrect email or password.` |
| `weak-password` | `Please choose a stronger password.` |
| `invalid-code` | `That code didn't work. Check the code or resend.` |
| `expired-code` | `That code has expired. Request a new one.` |
| `rate-limited` | ``(sec?) => sec ? `Too many attempts. Try again in ${formatDuration(sec)}.` : "Too many attempts. Try again in a few minutes, or reset your password."`` |
| `signup-disabled` | `Sign-ups are currently closed.` |
| `network` | `Can't reach the server. Check your connection and try again.` |
| `unknown` | `Something went wrong on our end. Please try again.` |

**Tone rules** (enforced in review): specific and blame-free; never
"invalid", "forbidden", "authentication failure"; never reveal account
existence; never "Submit".

## Autofill release checklist

Run before every release that touches `AuthFlow.tsx`, the step components, or
`auth.css`. Test over HTTPS (passkeys and several managers require it) against
the demo (`npm run dev`) or a staging host.

**Matrix — for each of:** Chrome + Google Password Manager (desktop &
Android), Safari + iCloud Keychain (macOS & iOS), Firefox (built-in),
1Password, LastPass, Bitwarden, KeePassXC:

| # | Scenario | Pass condition |
|---|---|---|
| 1 | Fresh sign-in: type email → Continue → type password → Sign in | Save prompt captures **both** email and password (the hidden `username` input did its job) |
| 2 | Return visit: open the email step, invoke the manager | One tap/click fills email (and, via pre-capture, the password step appears pre-filled after Continue) |
| 3 | Sign-up branch: reach `Create a password` | Manager offers a strong generated password (`new-password` triggered) |
| 4 | Passkey (with `getPasskeySession` wired + a registered passkey) | Passkey appears in the email field's autofill dropdown; selecting it lands on success |

**Per-run spot checks** (any manager):

- [ ] Paste works in every field, including the code input (WCAG 3.3.8).
- [ ] The 6-digit code autofills from email/SMS suggestions
      (`one-time-code`), and pasting all six digits auto-submits once.
- [ ] Toggling show/hide password does not break the manager's field binding
      (type flips on the same node).
- [ ] After success, the form leaves the DOM and the save/update prompt
      still fires (SPA signal).
- [ ] The email pill → edit → resubmit path never produces a stale route
      (slow-lookup guard).
- [ ] With `prefers-reduced-motion`, steps swap instantly — no slides, no
      shake, no spinner animation.
