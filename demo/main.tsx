import { StrictMode, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'

import '../src/styles/tokens.css'
import '../src/styles/auth.css'
import './demo.css'

import { AuthFlow, type OAuthProvider } from '../src/react'
import type { Session } from '../src/core'
import { createMockAdapter } from '../src/adapters/mock'

// One mock "backend" for the whole page — the demo panel tweaks the same
// instance the auth flow talks to.
const { adapter, controls } = createMockAdapter()

/* ------------------------------------------------------------------ icons */

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"
      />
    </svg>
  )
}

function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m6 15 6-6 6 6"
      />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m5 12.5 4.5 4.5L19 7.5"
      />
    </svg>
  )
}

function BrandMark() {
  return (
    <span className="demo-brand">
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <rect width="24" height="24" rx="7" fill="#4F46E5" />
        <path
          fill="#ffffff"
          d="M12 4l2.2 5.8L20 12l-5.8 2.2L12 20l-2.2-5.8L4 12l5.8-2.2z"
        />
      </svg>
      Acme
    </span>
  )
}

/* ------------------------------------------------------------ demo config */

const oauthProviders: OAuthProvider[] = [
  { id: 'google', label: 'Continue with Google', icon: <GoogleIcon /> },
  { id: 'github', label: 'Continue with GitHub', icon: <GitHubIcon /> },
]

type ThemeChoice = 'system' | 'light' | 'dark'

const THEME_LABELS: Record<ThemeChoice, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
}

function applyTheme(choice: ThemeChoice): void {
  // tokens.css honors data-theme on <html> in both directions.
  if (choice === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', choice)
}

interface SignedIn {
  session: Session
  email: string
  isNewUser: boolean
}

/* -------------------------------------------------------------- signed in */

function SessionView({
  signedIn,
  onStartOver,
}: {
  signedIn: SignedIn
  onStartOver: () => void
}) {
  return (
    <section className="demo-session" aria-labelledby="demo-session-heading">
      <span className="demo-session-check">
        <CheckIcon />
      </span>
      <h1 id="demo-session-heading">Signed in</h1>
      <p className="demo-session-meta">
        {signedIn.email} · {signedIn.isNewUser ? 'new account' : 'returning user'}
      </p>
      <pre className="demo-json">
        <code>{JSON.stringify(signedIn.session, null, 2)}</code>
      </pre>
      <button type="button" className="demo-button" data-variant="primary" onClick={onStartOver}>
        Start over
      </button>
    </section>
  )
}

/* ------------------------------------------------------------- demo panel */

function DemoPanel({
  onToast,
  onResetDemo,
}: {
  onToast: (message: string) => void
  onResetDemo: () => void
}) {
  const [open, setOpen] = useState(true)
  const [theme, setTheme] = useState<ThemeChoice>('system')
  const [latency, setLatency] = useState(600) // mirrors the mock's default

  // controls.subscribe is a stable reference, so this never re-subscribes.
  const code = useSyncExternalStore(controls.subscribe, () => controls.getVerificationCode())

  const chooseTheme = (choice: ThemeChoice) => {
    setTheme(choice)
    applyTheme(choice)
  }

  const changeLatency = (ms: number) => {
    setLatency(ms)
    controls.setLatency(ms)
  }

  const simulate = (kind: 'network' | 'rate-limited') => {
    controls.failNextWith(kind)
    onToast(
      kind === 'network'
        ? 'The next request will fail with a network error.'
        : 'The next request will fail with a rate limit.',
    )
  }

  return (
    <aside className="demo-panel" data-open={open || undefined} aria-label="Demo controls">
      <button
        type="button"
        className="demo-panel-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        Demo controls
        <ChevronIcon />
      </button>
      {open && (
        <div className="demo-panel-body">
          <section className="demo-panel-section">
            <h2>Seeded accounts</h2>
            <ul className="demo-cred">
              <li>
                <code>demo@example.com</code> / <code>password123</code>
              </li>
              <li>
                <code>code@example.com</code> <span className="demo-cred-method">emailed code</span>
              </li>
              <li>
                <code>you@acme-corp.com</code> <span className="demo-cred-method">SSO</span>
              </li>
            </ul>
            <p className="demo-panel-note">Any other address goes through sign-up.</p>
          </section>

          <section className="demo-panel-section">
            <h2>Verification code</h2>
            <p className="demo-code-display" data-empty={code === null || undefined}>
              {code ?? 'no code pending'}
            </p>
          </section>

          <section className="demo-panel-section">
            <h2>Theme</h2>
            <div className="demo-seg" role="group" aria-label="Theme">
              {(Object.keys(THEME_LABELS) as ThemeChoice[]).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={theme === choice}
                  onClick={() => chooseTheme(choice)}
                >
                  {THEME_LABELS[choice]}
                </button>
              ))}
            </div>
          </section>

          <section className="demo-panel-section">
            <h2>Network</h2>
            <label className="demo-latency">
              <span>
                Latency <span className="demo-latency-value">{latency} ms</span>
              </span>
              <input
                className="demo-range"
                type="range"
                min={0}
                max={2000}
                step={100}
                value={latency}
                onChange={(event) => changeLatency(Number(event.currentTarget.value))}
              />
            </label>
            <div className="demo-panel-row">
              <button type="button" className="demo-button" onClick={() => simulate('network')}>
                Fail next: network
              </button>
              <button
                type="button"
                className="demo-button"
                onClick={() => simulate('rate-limited')}
              >
                Fail next: rate limit
              </button>
            </div>
          </section>

          <button type="button" className="demo-button" data-variant="danger" onClick={onResetDemo}>
            Reset demo
          </button>
        </div>
      )}
    </aside>
  )
}

/* -------------------------------------------------------------------- app */

function App() {
  const [flowKey, setFlowKey] = useState(0)
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const showToast = (message: string) => {
    clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = setTimeout(() => setToast(null), 4000)
  }

  const startOver = () => {
    setSignedIn(null)
    setFlowKey((key) => key + 1) // new key = brand-new flow instance
  }

  const resetDemo = () => {
    controls.reset()
    startOver()
    showToast('Demo reset.')
  }

  return (
    <div className="demo-page">
      <p className="demo-tagline">log-in · identifier-first auth template</p>
      <main className="demo-main">
        {signedIn ? (
          <SessionView signedIn={signedIn} onStartOver={startOver} />
        ) : (
          <AuthFlow
            key={flowKey}
            adapter={adapter}
            brand={<BrandMark />}
            oauthProviders={oauthProviders}
            onOAuth={() => showToast('OAuth is host-owned — see docs/ADAPTERS.md')}
            termsUrl="#"
            privacyUrl="#"
            onSuccess={(session, meta) =>
              setSignedIn({ session, email: meta.email, isNewUser: meta.isNewUser })
            }
          />
        )}
      </main>
      <p className="demo-footnote">
        Mock backend — no emails are sent. Verification codes show up in the demo panel and the
        browser console.
      </p>
      <DemoPanel onToast={showToast} onResetDemo={resetDemo} />
      <div className="demo-toast" role="status" data-visible={toast !== null || undefined}>
        {toast}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
