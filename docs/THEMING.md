# Theming

Re-theming this template means editing **one file**: `src/styles/tokens.css`.
This document explains the token system, walks a full restyle, wires dark
mode, bridges to shadcn/Tailwind hosts, and shows the strength-scorer swap.

## 1. The two-layer token system

```
src/styles/tokens.css   ← LAYER 1: design decisions (edit this)
        │  defines --auth-* custom properties, layered primitive → semantic
        ▼
src/styles/auth.css     ← LAYER 2: structure (you rarely touch this)
           consumes ONLY var(--auth-*) for color/space/type — zero literals
        ▼
src/react/*             ← components use only the SPEC §9 class names
```

- **Layer 1 — `tokens.css`.** Every color, font, size, radius, shadow, and
  motion value, expressed as `--auth-*` custom properties on `:root`.
  Internally layered primitive → semantic so a palette swap is a few lines.
- **Layer 2 — `auth.css`.** Layout, states, focus rings, target sizes,
  animations, the visually-hidden technique. It contains **no** color/space/
  type literals — only `var(--auth-*)` (pure structural values like `1px`,
  `50%`, `flex` are fine). That is what makes token editing sufficient.

Components are locked to this system by SPEC §11.13: they use only the §9
class inventory and never inline styles for themable values.

### Token inventory (the contract — SPEC §9)

| Token | Role |
|---|---|
| `--auth-font-family` / `--auth-font-family-mono` | UI stack / code input (`.auth-code-input`) |
| `--auth-font-size-base` | Body + inputs. **Keep ≥ 16px** — smaller triggers iOS focus-zoom |
| `--auth-font-size-sm` / `--auth-font-size-lg` / `--auth-font-size-xl` | Hints, meta & context / reserved (defined but not consumed by the shipped CSS) / headings & code input |
| `--auth-color-bg` / `--auth-color-surface` | Page backdrop — provided for the host's page wrapper (the shipped CSS never paints outside the card; apply it to your own container or skip it) / card & input surface |
| `--auth-color-text` / `--auth-color-text-muted` | Primary / secondary text |
| `--auth-color-primary` / `--auth-color-primary-contrast` / `--auth-color-primary-hover` | Brand action color, text on it, hover shade |
| `--auth-color-border` / `--auth-color-border-focus` | Control borders, focused border |
| `--auth-color-error` / `--auth-color-error-bg` | Error text/icon, alert background |
| `--auth-color-success` / `--auth-color-warning` / `--auth-color-warning-bg` | Met rules & success icon / caps-lock text & mid-strength segments / reserved (defined but not consumed by the shipped CSS) |
| `--auth-radius-card` / `--auth-radius-control` | Card corners / inputs & buttons |
| `--auth-space` | 4px base unit; all spacing is `calc()` multiples |
| `--auth-card-max-width` / `--auth-card-padding` | Card geometry (default 400px) |
| `--auth-shadow-card` | Card elevation |
| `--auth-control-height` | Min height of inputs/buttons (default 44px — WCAG target size; don't go lower) |
| `--auth-focus-ring` | Full `box-shadow` value for `:focus-visible` on every interactive |
| `--auth-duration-out` / `--auth-duration-in` / `--auth-duration-micro` | 150ms / 250ms / 120ms motion timings |
| `--auth-ease-out` / `--auth-ease-in` | `cubic-bezier(0.2,0,0,1)` / `cubic-bezier(0.4,0,1,1)` |

## 2. Worked example: restyling to a fictional brand

Say you're shipping **Lagoon**, a deep-teal brand with the Sora typeface and
rounder controls. The entire restyle is this `tokens.css` diff (the `-` lines
show the shipped defaults; if they've drifted, match on token *name* — names
are the contract):

```diff
 :root {
-  --auth-font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
+  --auth-font-family: "Sora", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;

-  --auth-color-primary: var(--auth-gray-950);
-  --auth-color-primary-hover: var(--auth-gray-800);
+  --auth-color-primary: #0f766e;
+  --auth-color-primary-hover: #115e59;
   --auth-color-primary-contrast: var(--auth-white);  /* unchanged: white on teal-700 keeps ≥4.5:1 */

-  --auth-color-border-focus: var(--auth-gray-950);
+  --auth-color-border-focus: #0f766e;

-  --auth-radius-card: 12px;
-  --auth-radius-control: 8px;
+  --auth-radius-card: 20px;
+  --auth-radius-control: 12px;
 }

 @media (prefers-color-scheme: dark) {
   :root:not([data-theme="light"]) {
-    --auth-color-primary: var(--auth-gray-50);
-    --auth-color-primary-hover: var(--auth-gray-200);
-    --auth-color-primary-contrast: var(--auth-gray-950);
+    --auth-color-primary: #2dd4bf;          /* lighter teal reads on dark surfaces */
+    --auth-color-primary-hover: #5eead4;
+    --auth-color-primary-contrast: #042f2e; /* near-black teal text on the light button */

-    --auth-color-border-focus: var(--auth-gray-50);
+    --auth-color-border-focus: #2dd4bf;
   }
 }
```

Apply the same dark-value edits inside the `:root[data-theme="dark"]` block —
it repeats the dark palette for the forced-dark case (see §3).

No focus-ring edit is needed: `--auth-focus-ring` is defined once on `:root`
in terms of `--auth-color-surface` and `--auth-color-border-focus`, so it
re-tints automatically in both themes when you re-point
`--auth-color-border-focus` as above.

That's the whole restyle. No component, no `auth.css`, no React changes.
Before shipping, run the checklist in §8.

## 3. Dark mode wiring

`tokens.css` defines the palette three times, and the ordering is what makes
both OS preference *and* an explicit in-app toggle work (SPEC §9):

```css
:root {
  /* 1. light values — the default */
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    /* 2. dark values — applies when the OS is dark AND the host
          hasn't explicitly forced light */
  }
}

:root[data-theme="dark"] {
  /* 3. dark values again — applies when the host forces dark,
        regardless of OS preference */
}
```

Resulting precedence — `data-theme` always wins, OS preference fills the gap:

| `<html data-theme>` | OS preference | Renders |
|---|---|---|
| *(absent)* | light | light |
| *(absent)* | dark | dark |
| `"light"` | dark | light (block 2 is opted out by `:not([data-theme="light"])`) |
| `"dark"` | light | dark (block 3) |

Toggling from the host is one line per direction:

```ts
document.documentElement.dataset.theme = 'dark'   // force dark
document.documentElement.dataset.theme = 'light'  // force light
delete document.documentElement.dataset.theme     // follow the OS
```

The demo panel's theme toggle (`demo/main.tsx`) does exactly this. There is no
dark-mode CSS anywhere in `auth.css` or the components — only token values
change, which is why the toggle is instant and complete.

## 4. The shadcn / Tailwind bridge

If your app already has a shadcn-style theme (`--primary`, `--background`,
`--radius`, …), you don't want to hand-pick hexes — you want the auth card to
inherit your theme automatically. `tokens.css` ships a **commented-out bridge
block** for exactly this. Enabling it is two edits in `tokens.css`:

1. Uncomment the bridge block (and delete the literal light-theme values it
   replaces).
2. **Delete (or comment out) the template's two dark-theme blocks** —
   `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { … } }`
   and `:root[data-theme="dark"] { … }`. Their selectors have specificity
   (0,2,0) and beat the bridge's plain `:root` (0,1,0), so if they stay, dark
   mode resets the bridged tokens back to the template's default zinc palette
   and your shadcn theme is ignored. Once they're gone, dark mode is owned
   entirely by your host theme's own variable flipping.

The mapping (verbatim from the block in `tokens.css`):

```css
:root {
  --auth-color-bg: var(--background);
  --auth-color-surface: var(--card);
  --auth-color-text: var(--card-foreground);
  --auth-color-text-muted: var(--muted-foreground);

  --auth-color-primary: var(--primary);
  --auth-color-primary-contrast: var(--primary-foreground);
  --auth-color-primary-hover:
    color-mix(in srgb, var(--primary) 88%, var(--primary-foreground));

  --auth-color-border: var(--border);
  --auth-color-border-focus: var(--ring);

  --auth-color-error: var(--destructive);
  --auth-color-error-bg: color-mix(in srgb, var(--destructive) 10%, var(--card));

  --auth-radius-card: var(--radius);
  --auth-radius-control: calc(var(--radius) - 2px);
  --auth-focus-ring: 0 0 0 2px var(--card), 0 0 0 4px var(--ring);
}
```

Because custom properties resolve at *computed-value* time, CSS import order
doesn't matter for the bridge — the auth card re-themes live when your app's
`--primary` changes. With the template's dark blocks removed (step 2 above),
your app's own `.dark` handling carries through too: when your shadcn
variables flip in dark mode, the bridged `--auth-*` tokens flip with them.

**Tailwind v4 hosts.** shadcn on Tailwind v4 defines its theme with CSS
variables plus an `@theme inline` mapping. The auth template slots in as two
extra imports — it needs no Tailwind config of its own because `auth.css`
carries all structure:

```css
/* app/globals.css */
@import "tailwindcss";
@import "./auth/tokens.css";   /* bridge uncommented, dark blocks removed */
@import "./auth/auth.css";

:root {
  --background: oklch(1 0 0);
  --primary: oklch(0.55 0.15 250);
  --primary-foreground: oklch(0.98 0 0);
  --radius: 0.625rem;
  /* … the rest of your shadcn palette … */
}

@theme inline {
  /* your existing shadcn → Tailwind utility mapping, unchanged */
  --color-background: var(--background);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
}
```

The `@theme inline` block serves *your* utilities; the bridge serves the auth
card. They read the same source variables, so the two stay in sync by
construction.

## 5. `auth.css`: what it is and why you rarely touch it

`auth.css` styles the fixed class inventory from SPEC §9 (`auth-card`,
`auth-input`, `auth-button[data-variant]`, `auth-alert[data-visible]`,
`auth-transition-panel[data-entering|data-exiting]`, …). It encodes behavior
that took research to get right, which is why editing it is rarely a good
idea. If you do open it, preserve these four properties — they are invariants,
not styling opinions:

1. **`auth-visually-hidden` uses the clip technique, never `display:none`**
   (`position:absolute; width:1px; height:1px; clip-path:inset(50%);
   overflow:hidden; white-space:nowrap`). Password managers must be able to
   fill the hidden username/password inputs; LastPass demonstrably skips
   `display:none`, `hidden`, and `opacity:0` fields (SPEC §11.2).
2. **Every animation lives inside `@media (prefers-reduced-motion:
   no-preference)`** — step slides, the alert shake, the spinner, strength
   transitions. Base CSS is motionless (SPEC §11.11). Never move an animation
   out of that block; add new ones inside it.
3. **`:focus-visible` ring via `--auth-focus-ring` on all interactives**, and
   **target sizes**: controls ≥ `--auth-control-height`, the password-toggle
   suffix button gets a ≥44px hit area, links are padded to ≥24px targets
   (WCAG 2.5.8).
4. **The card does not center itself** — page layout belongs to the host
   (the demo centers it with `.demo-page`). Don't add margins/positioning to
   `auth-card`.

Structural tweaks that *are* reasonable in `auth.css`: divider style, alert
layout, strength-meter segment shape. Anything involving a color, size, font,
or duration should be a token instead.

## 6. Swapping fonts

1. Load the face yourself (host-owned: `@font-face`, `next/font`, etc. — the
   template never fetches fonts).
2. Point the tokens at it:

```css
:root {
  --auth-font-family: 'Inter', system-ui, sans-serif;
  --auth-font-family-mono: 'JetBrains Mono', ui-monospace, monospace;
}
```

Notes: `--auth-font-family-mono` is used by `.auth-code-input` (the 6-digit
code field) where fixed-width digits keep the letter-spaced layout stable.
Keep `--auth-font-size-base` at ≥ `16px` — iOS Safari zooms the viewport when
focusing inputs with a smaller computed font size.

## 7. Swapping the strength scorer (lazy zxcvbn)

The template ships a built-in, dependency-free scorer
(`defaultStrengthScore` in `src/core/password.ts`) — documented as a floor,
not a zxcvbn replacement (deliberate deviation #3, SPEC §14). Every consumer
of strength goes through the `assessStrength` config hook, so upgrading to
zxcvbn is five lines — lazy-loaded, because its dictionaries are ~400 kB and
must never sit in the entry bundle:

```tsx
import { AuthFlow, defaultStrengthScore, type AuthAdapter, type StrengthContext } from './src/react'

let zxcvbn: ((pw: string, userInputs?: string[]) => { score: 0 | 1 | 2 | 3 | 4 }) | null = null
void import('zxcvbn').then((m) => { zxcvbn = m.default })  // resolves in the background

const assessStrength = (pw: string, ctx: StrengthContext): 0 | 1 | 2 | 3 | 4 =>
  zxcvbn
    ? zxcvbn(pw, [ctx.email, ctx.name].filter((s): s is string => Boolean(s))).score
    : defaultStrengthScore(pw, ctx)  // floor until the dictionaries arrive

export function SignUpPage({ adapter }: { adapter: AuthAdapter }) {
  return <AuthFlow adapter={adapter} assessStrength={assessStrength} />
}
```

How it behaves: `assessStrength` is synchronous by contract, so the built-in
scorer answers until the dynamic import resolves (typically before the user
reaches the password field); after that, zxcvbn scores every keystroke,
including identifier-derived passwords — that's why `ctx.email`/`ctx.name`
are passed as `userInputs`. To defer the download further, kick off the
`import()` on password-field focus instead of at module scope.

The score drives only the `StrengthMeter` display. Submission is gated by
`PasswordPolicy` (`minLength`/`maxLength`/`custom`) alone — swapping scorers
never changes who can sign up (SPEC §6).

## 8. Re-theme checklist

1. Edit `src/styles/tokens.css` only. If you're reaching into `auth.css` for a
   color, you're missing a token — stop and check §1's inventory.
2. Contrast: `--auth-color-text` on `--auth-color-surface` and
   `--auth-color-primary-contrast` on `--auth-color-primary` ≥ 4.5:1;
   `--auth-color-border` against surface ≥ 3:1. Check **both** palettes.
3. `--auth-font-size-base` ≥ 16px; `--auth-control-height` ≥ 44px.
4. Focus ring clearly visible on both themes (tab through every control).
5. Error / success / warning colors distinguishable — but remember the UI
   never relies on color alone (icons + text are built in), so you only need
   legibility, not colorblind-safe hue separation.
6. Open the demo (`npm run dev`), flip the panel's theme toggle both ways,
   and re-check with OS dark mode and `prefers-reduced-motion` enabled.
