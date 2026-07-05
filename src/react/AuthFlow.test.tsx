import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthFlow } from './AuthFlow'
import type { AuthFlowProps } from './AuthFlow'
import { StepTransition } from './components/StepTransition'
import type {
  AuthAdapter,
  AuthErrorCode,
  LookupOutcome,
  Result,
  Session,
  SignInData,
} from '../core'

const CORRECT_PASSWORD = 'correct horse battery staple'
const CORRECT_CODE = '123456'

function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

function fail(code: AuthErrorCode): { ok: false; error: { code: AuthErrorCode } } {
  return { ok: false, error: { code } }
}

/**
 * Deterministic zero-latency adapter: `new*@…` addresses route to sign-up,
 * everything else to password sign-in.
 */
function createTestAdapter(overrides: Partial<AuthAdapter> = {}): AuthAdapter {
  return {
    async lookup(email): Promise<Result<LookupOutcome>> {
      if (email.startsWith('new')) return ok({ status: 'new' as const })
      return ok({ status: 'existing' as const, methods: ['password' as const] })
    },
    async signIn({ password }): Promise<Result<SignInData>> {
      if (password === CORRECT_PASSWORD) return ok({ session: { userId: 'u1' } as Session })
      return fail('invalid-credentials')
    },
    async signUp(): Promise<Result<SignInData>> {
      return ok({ requiresVerification: true as const, resendAfterSec: 30 })
    },
    async verifyCode({ code }): Promise<Result<{ session: Session }>> {
      if (code === CORRECT_CODE) return ok({ session: { userId: 'u2' } })
      return fail('invalid-code')
    },
    async sendCode(): Promise<Result<{ resendAfterSec?: number }>> {
      return ok({ resendAfterSec: 30 })
    },
    async requestPasswordReset(): Promise<Result> {
      return ok(null)
    },
    ...overrides,
  }
}

function renderFlow(props: Partial<AuthFlowProps> = {}) {
  const user = userEvent.setup()
  const utils = render(<AuthFlow adapter={createTestAdapter()} {...props} />)
  return { user, ...utils }
}

async function goToSignIn(user: ReturnType<typeof userEvent.setup>, email = 'demo@example.com') {
  await user.type(screen.getByLabelText('Email'), email)
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Welcome back' })
}

/** Drives the sign-up path (new@…) through to the verifyCode step. */
async function goToVerifyCode(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email'), 'new@example.com')
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Create your account' })
  await user.type(screen.getByLabelText('Create a password'), CORRECT_PASSWORD)
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  await screen.findByRole('heading', { name: 'Check your email' })
}

/** AuthFlow's single polite status region (async announcements). */
function statusRegion(container: HTMLElement): HTMLElement {
  // div-scoped: StrengthMeter renders its own visually-hidden status span.
  const region = container.querySelector<HTMLElement>('div.auth-visually-hidden[role="status"]')
  expect(region).not.toBeNull()
  return region!
}

/**
 * jsdom storage implementations vary across harnesses (some ship broken
 * stubs) — and AuthFlow must survive that via its try/catch guards. Tests
 * that assert storage behavior install a known-good implementation on
 * `window`, where the component reads it.
 */
function stubLocalStorage() {
  const store = new Map<string, string>()
  const stub = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => void store.clear(),
  }
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage')
  Object.defineProperty(window, 'localStorage', { value: stub, configurable: true })
  return {
    stub,
    restore() {
      if (original) Object.defineProperty(window, 'localStorage', original)
    },
  }
}

/** Same window-level treatment for matchMedia (jsdom doesn't implement it). */
function stubMatchMedia(matches: boolean) {
  const original = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  Object.defineProperty(window, 'matchMedia', {
    value: vi.fn().mockReturnValue({ matches }),
    configurable: true,
  })
  return {
    restore() {
      if (original) Object.defineProperty(window, 'matchMedia', original)
      else delete (window as { matchMedia?: unknown }).matchMedia
    },
  }
}

afterEach(() => {
  // No vitest `globals` in this project, so RTL cannot self-register cleanup.
  cleanup()
})

describe('AuthFlow', () => {
  it('routes email → signIn and focuses the password input (default stepFocus)', async () => {
    const { user } = renderFlow()
    await goToSignIn(user)

    expect(screen.getByText('Signing in as demo@example.com')).toBeInTheDocument()
    const password = screen.getByLabelText('Password')
    await waitFor(() => expect(password).toHaveFocus())
    expect(password).toHaveAttribute('autocomplete', 'current-password')
  })

  it('routes email → signUp → verifyCode and auto-submits at 6 digits', async () => {
    const onSuccess = vi.fn()
    const { user, container } = renderFlow({ onSuccess })

    await user.type(screen.getByLabelText('Email'), 'new@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Create your account' })

    await user.type(screen.getByLabelText('Create a password'), CORRECT_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Check your email' })

    // No click on "Verify code": the 6th digit submits the form itself.
    await user.type(screen.getByLabelText('6-digit code'), CORRECT_CODE)
    await screen.findByRole('heading', { name: "You're in" })

    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess.mock.calls[0][1]).toMatchObject({
      email: 'new@example.com',
      isNewUser: true,
    })
    // Success renders outside the form; the form is gone — the documented
    // SPA signal that tells password managers the credentials worked.
    expect(container.querySelector('form')).toBeNull()
  })

  it('keeps the SAME form node across steps (never remounted)', async () => {
    const { user, container } = renderFlow()
    const form = container.querySelector('form')
    expect(form).not.toBeNull()

    await goToSignIn(user)
    expect(container.querySelector('form')).toBe(form)

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
    await screen.findByRole('heading', { name: 'Reset your password' })
    expect(container.querySelector('form')).toBe(form)
  })

  it('renders the hidden username input, fully attributed, on the signIn step', async () => {
    const { user, container } = renderFlow()
    await goToSignIn(user)

    const hidden = container.querySelector<HTMLInputElement>('input[autocomplete="username"]')
    expect(hidden).not.toBeNull()
    expect(hidden).toHaveValue('demo@example.com')
    expect(hidden).toHaveAttribute('name', 'email')
    expect(hidden).toHaveAttribute('readonly')
    expect(hidden).toHaveAttribute('aria-hidden', 'true')
    expect(hidden!.tabIndex).toBe(-1)
    // Clip-technique class, NOT display:none — managers must still fill it.
    expect(hidden!.className).toBe('auth-visually-hidden')
    // Same form as the password input, so managers capture the pair.
    expect(hidden!.form).toBe(container.querySelector('form'))
  })

  it('shows generic copy on wrong password, returns focus, and clears aria-invalid on edit', async () => {
    const { user } = renderFlow()
    await goToSignIn(user)

    const password = screen.getByLabelText('Password')
    await user.type(password, 'not-the-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    // Existence-neutral, blame-free copy — never "wrong password".
    await screen.findByText('Incorrect email or password.')
    expect(password).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(password).toHaveFocus())

    await user.type(password, 'x')
    // Removed entirely when the user edits — never aria-invalid="false".
    await waitFor(() => expect(password).not.toHaveAttribute('aria-invalid'))
  })

  it('shows and hides the caps-lock hint from KeyboardEvent modifier state', async () => {
    const { user } = renderFlow()
    await goToSignIn(user)

    const password = screen.getByLabelText('Password')
    fireEvent.keyDown(password, { key: 'A', modifierCapsLock: true })
    expect(screen.getByText('Caps Lock is on.')).toBeInTheDocument()

    fireEvent.keyUp(password, { key: 'A', modifierCapsLock: false })
    expect(screen.queryByText('Caps Lock is on.')).toBeNull()
  })

  it('marks resend aria-disabled (never disabled) with a countdown during cooldown', async () => {
    const { user } = renderFlow()
    await user.type(screen.getByLabelText('Email'), 'new@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Create your account' })
    await user.type(screen.getByLabelText('Create a password'), CORRECT_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Check your email' })

    const resend = screen.getByRole('button', { name: /Resend code in 0:\d\d/ })
    expect(resend).toHaveAttribute('aria-disabled', 'true')
    expect(resend).not.toBeDisabled()
  })

  it('offers a typo suggestion on blur and applies it on click without submitting', async () => {
    const { user } = renderFlow()
    const email = screen.getByLabelText('Email')

    await user.type(email, 'someone@gmial.com')
    await user.tab()
    const suggestion = await screen.findByRole('button', {
      name: 'Did you mean someone@gmail.com?',
    })

    await user.click(suggestion)
    expect(email).toHaveValue('someone@gmail.com')
    expect(email).toHaveFocus()
    expect(
      screen.queryByRole('button', { name: /Did you mean/ }),
    ).toBeNull()
    // Applying a suggestion never auto-submits.
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).toBeNull()
  })

  it('returns to the email step from the pill with the value preserved', async () => {
    const { user } = renderFlow()
    await goToSignIn(user)

    await user.click(
      screen.getByRole('button', { name: 'Change email address: demo@example.com' }),
    )
    await screen.findByRole('heading', { name: 'Sign in or create an account' })
    expect(screen.getByLabelText('Email')).toHaveValue('demo@example.com')
  })

  it('transitions without crashing when matchMedia is missing (jsdom default)', async () => {
    // jsdom ships no window.matchMedia; StepTransition must degrade to an
    // instant swap rather than throw.
    const { user } = renderFlow()
    await goToSignIn(user)
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
  })

  it('transitions when matchMedia reports motion is allowed', async () => {
    const media = stubMatchMedia(true)
    try {
      const { user } = renderFlow()
      await goToSignIn(user)
      // Exiting panel unmounts once the transition settles.
      await waitFor(() =>
        expect(document.querySelector('[data-exiting]')).toBeNull(),
      )
      expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    } finally {
      media.restore()
    }
  })

  it('fires onOAuth and records the last-used method', async () => {
    const storage = stubLocalStorage()
    try {
      const onOAuth = vi.fn()
      const { user } = renderFlow({
        oauthProviders: [{ id: 'google', label: 'Continue with Google' }],
        onOAuth,
      })

      await user.click(screen.getByRole('button', { name: 'Continue with Google' }))
      expect(onOAuth).toHaveBeenCalledTimes(1)
      expect(onOAuth).toHaveBeenCalledWith('google')
      expect(storage.stub.getItem('auth:last-method')).toBe('google')
    } finally {
      storage.restore()
    }
  })

  it('badges the last-used OAuth provider on return visits', () => {
    const storage = stubLocalStorage()
    try {
      storage.stub.setItem('auth:last-method', 'google')
      renderFlow({
        oauthProviders: [
          { id: 'google', label: 'Continue with Google' },
          { id: 'github', label: 'Continue with GitHub' },
        ],
      })

      const google = screen.getByRole('button', { name: /Continue with Google/ })
      const github = screen.getByRole('button', { name: /Continue with GitHub/ })
      expect(google).toHaveTextContent('Last used')
      expect(github).not.toHaveTextContent('Last used')
    } finally {
      storage.restore()
    }
  })

  it('runs the passkey slot and completes externally on a resolved session', async () => {
    let resolveSession!: (s: Session | null) => void
    const getPasskeySession = vi.fn(
      (_signal: AbortSignal) =>
        new Promise<Session | null>((resolve) => {
          resolveSession = resolve
        }),
    )
    const onSuccess = vi.fn()
    renderFlow({ getPasskeySession, onSuccess })

    expect(getPasskeySession).toHaveBeenCalledTimes(1)
    resolveSession({ userId: 'passkey-user' })
    await screen.findByRole('heading', { name: "You're in" })
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it('aborts the passkey request when the email form is submitted', async () => {
    let signal: AbortSignal | undefined
    const getPasskeySession = vi.fn(
      (s: AbortSignal) =>
        new Promise<Session | null>(() => {
          signal = s
        }),
    )
    const { user } = renderFlow({ getPasskeySession })

    expect(signal?.aborted).toBe(false)
    await goToSignIn(user)
    expect(signal?.aborted).toBe(true)
  })

  it('re-arms passkey conditional UI after a submit that stays on the email step', async () => {
    const signals: AbortSignal[] = []
    const getPasskeySession = vi.fn(
      (signal: AbortSignal) =>
        new Promise<Session | null>(() => {
          signals.push(signal)
        }),
    )
    const { user } = renderFlow({ getPasskeySession })
    expect(getPasskeySession).toHaveBeenCalledTimes(1)

    // Invalid syntax: the submit aborts the request but never leaves the step.
    await user.type(screen.getByLabelText('Email'), 'not-an-email')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByText('Enter an email address in the format name@example.com.')

    await waitFor(() => expect(getPasskeySession).toHaveBeenCalledTimes(2))
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
  })

  it('re-arms passkey conditional UI after a lookup that fails with a network error', async () => {
    const getPasskeySession = vi.fn(
      (_signal: AbortSignal) => new Promise<Session | null>(() => {}),
    )
    const { user } = renderFlow({
      adapter: createTestAdapter({ lookup: async () => fail('network') }),
      getPasskeySession,
    })
    expect(getPasskeySession).toHaveBeenCalledTimes(1)

    await user.type(screen.getByLabelText('Email'), 'demo@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByText("Can't reach the server. Check your connection and try again.")

    expect(screen.getByLabelText('Email')).toBeInTheDocument() // still on the email step
    await waitFor(() => expect(getPasskeySession).toHaveBeenCalledTimes(2))
  })

  it('pastes a space-formatted code in full and auto-submits exactly once', async () => {
    const verifyCode = vi.fn(async ({ code }: { email: string; code: string }) =>
      code === CORRECT_CODE ? ok({ session: { userId: 'u2' } as Session }) : fail('invalid-code'),
    )
    const { user } = renderFlow({ adapter: createTestAdapter({ verifyCode }) })
    await goToVerifyCode(user)

    // Browsers clamp pasted text to maxlength BEFORE the input event; with a
    // maxLength attribute this common OTP email format would lose its 6th digit.
    const input = screen.getByLabelText('6-digit code')
    await user.click(input)
    await user.paste('123 456')

    expect(input).toHaveValue('123456')
    await screen.findByRole('heading', { name: "You're in" })
    expect(verifyCode).toHaveBeenCalledTimes(1)
  })

  it('announces a field-owned submit error when focus is already in the field', async () => {
    const { user, container } = renderFlow()
    const region = statusRegion(container)
    const email = screen.getByLabelText('Email')

    // Enter inside the empty field: focus([aria-invalid]) is a no-op, so the
    // error must be mirrored into the polite status region.
    await user.click(email)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(region).toHaveTextContent('Enter your email to continue.'))
    expect(email).toHaveFocus()

    // A REPEATED identical failure must still mutate the live region.
    const firstNode = region.firstElementChild
    await user.keyboard('{Enter}')
    await waitFor(() => expect(region.firstElementChild).not.toBe(firstNode))
    expect(region).toHaveTextContent('Enter your email to continue.')
  })

  it('renders a stray server invalid-email in the Alert on post-email steps', async () => {
    // ADAPTERS.md directs adapters to return 'invalid-email' from signUp for
    // server-side deliverability checks; no field renders it on this step.
    const { user, container } = renderFlow({
      adapter: createTestAdapter({ signUp: async () => fail('invalid-email') }),
    })
    await user.type(screen.getByLabelText('Email'), 'new@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Create your account' })
    await user.type(screen.getByLabelText('Create a password'), CORRECT_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    const alert = container.querySelector('.auth-alert')!
    await waitFor(() => {
      expect(alert).toHaveAttribute('data-visible')
      expect(alert).toHaveTextContent(
        'Enter an email address in the format name@example.com.',
      )
    })
  })

  it('auto-submits a code entered while a resend is pending once it settles', async () => {
    let resolveSend!: (result: Result<{ resendAfterSec?: number }>) => void
    const verifyCode = vi.fn(async ({ code }: { email: string; code: string }) =>
      code === CORRECT_CODE ? ok({ session: { userId: 'u2' } as Session }) : fail('invalid-code'),
    )
    const { user } = renderFlow({
      adapter: createTestAdapter({
        signUp: async () => ok({ requiresVerification: true as const, resendAfterSec: 0 }),
        sendCode: () =>
          new Promise<Result<{ resendAfterSec?: number }>>((resolve) => {
            resolveSend = resolve
          }),
        verifyCode,
      }),
    })
    await goToVerifyCode(user)

    await user.click(screen.getByRole('button', { name: 'Resend code' }))
    // The code arrives while the resend request is still in flight.
    await user.type(screen.getByLabelText('6-digit code'), CORRECT_CODE)
    expect(verifyCode).not.toHaveBeenCalled()

    resolveSend(ok({ resendAfterSec: 30 }))
    await screen.findByRole('heading', { name: "You're in" })
    expect(verifyCode).toHaveBeenCalledTimes(1)
  })

  it('keeps typed content visible in the exiting ghost panel during a transition', async () => {
    const media = stubMatchMedia(true)
    try {
      const user = userEvent.setup()
      const { rerender } = render(
        <StepTransition stepKey="a" direction={1}>
          <input aria-label="scratch" />
        </StepTransition>,
      )
      // Uncontrolled: the typed value lives in the DOM node, so a ghost that
      // REMOUNTS the outgoing step would visibly blank it mid-animation.
      await user.type(screen.getByLabelText('scratch'), '123')

      rerender(
        <StepTransition stepKey="b" direction={1}>
          <div>next</div>
        </StepTransition>,
      )
      const ghostInput = document.querySelector<HTMLInputElement>('[data-exiting] input')
      expect(ghostInput).not.toBeNull()
      expect(ghostInput!.value).toBe('123')
      await waitFor(() => expect(document.querySelector('[data-exiting]')).toBeNull())
    } finally {
      media.restore()
    }
  })

  it('does not steal focus on initial mount under StrictMode with autofocusEmail={false}', () => {
    render(
      <StrictMode>
        <AuthFlow adapter={createTestAdapter()} autofocusEmail={false} />
      </StrictMode>,
    )
    // StrictMode's doubled mount effect must not defeat the initial-mount
    // guard and fire onSettled → focusStep.
    expect(document.activeElement).toBe(document.body)
  })

  it('does not announce "New code sent" when editEmail supersedes an in-flight resend', async () => {
    let resolveSend!: (result: Result<{ resendAfterSec?: number }>) => void
    const { user, container } = renderFlow({
      adapter: createTestAdapter({
        signUp: async () => ok({ requiresVerification: true as const, resendAfterSec: 0 }),
        sendCode: () =>
          new Promise<Result<{ resendAfterSec?: number }>>((resolve) => {
            resolveSend = resolve
          }),
      }),
    })
    await goToVerifyCode(user)

    await user.click(screen.getByRole('button', { name: 'Resend code' }))
    // Abandon the step while the resend request is still in flight.
    await user.click(
      screen.getByRole('button', { name: 'Change email address: new@example.com' }),
    )
    await screen.findByRole('heading', { name: 'Sign in or create an account' })

    resolveSend(fail('network'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(statusRegion(container).textContent).toBe('')
  })

  it('announces repeat resends even though the message text is identical', async () => {
    const { user, container } = renderFlow({
      adapter: createTestAdapter({
        signUp: async () => ok({ requiresVerification: true as const, resendAfterSec: 0 }),
        sendCode: async () => ok({ resendAfterSec: 0 }),
      }),
    })
    await goToVerifyCode(user)
    const region = statusRegion(container)

    await user.click(screen.getByRole('button', { name: 'Resend code' }))
    await waitFor(() => expect(region).toHaveTextContent('New code sent to new@example.com'))
    const firstNode = region.firstElementChild

    await user.click(screen.getByRole('button', { name: 'Resend code' }))
    // The identical string must still produce a DOM mutation (node swap) —
    // otherwise screen readers stay silent on the second send.
    await waitFor(() => expect(region.firstElementChild).not.toBe(firstNode))
    expect(region).toHaveTextContent('New code sent to new@example.com')
  })

  it('show/hide toggle keeps focus in the input and does not punish rules early', async () => {
    const { user, container } = renderFlow()
    await user.type(screen.getByLabelText('Email'), 'new@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Create your account' })

    const password = screen.getByLabelText('Create a password')
    await user.type(password, 'abcd')
    await user.click(screen.getByRole('button', { name: /Show password as plain text/ }))

    expect(password).toHaveAttribute('type', 'text')
    // No blur: focus (and caret) stay in the input, and the min-length rule
    // stays neutral instead of flipping red mid-composition.
    expect(password).toHaveFocus()
    expect(container.querySelector('.auth-rule')).toHaveAttribute('data-state', 'neutral')
  })

  it('dismisses the typo suggestion via its labelled control', async () => {
    const { user } = renderFlow()
    const email = screen.getByLabelText('Email')

    await user.type(email, 'someone@gmial.com')
    await user.tab()
    await screen.findByRole('button', { name: 'Did you mean someone@gmail.com?' })

    await user.click(screen.getByRole('button', { name: 'Dismiss suggestion' }))
    expect(screen.queryByRole('button', { name: /Did you mean/ })).toBeNull()
    expect(email).toHaveFocus()
  })

  it('refuses to link a non-http(s) ssoUrl and links an https one', async () => {
    const renderSso = async (url: string) => {
      const { user, container } = renderFlow({
        adapter: createTestAdapter({
          lookup: async () => ok({ status: 'sso' as const, url, provider: 'Okta' }),
        }),
      })
      await user.type(screen.getByLabelText('Email'), 'someone@corp.example')
      await user.click(screen.getByRole('button', { name: 'Continue' }))
      await screen.findByRole('heading', { name: 'Single sign-on' })
      return container.querySelector<HTMLAnchorElement>('[data-step="sso"] a.auth-button')!
    }

    // eslint-disable-next-line no-script-url
    expect(await renderSso('javascript:alert(1)')).not.toHaveAttribute('href')
    cleanup()
    expect(await renderSso('https://sso.example.com/start')).toHaveAttribute(
      'href',
      'https://sso.example.com/start',
    )
  })
})
