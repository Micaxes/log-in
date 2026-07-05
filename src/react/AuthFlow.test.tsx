import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthFlow } from './AuthFlow'
import type { AuthFlowProps } from './AuthFlow'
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
})
