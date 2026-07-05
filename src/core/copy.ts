/**
 * Every user-facing string in the template. Projects override tone/i18n by
 * passing `copy` in AuthFlowConfig (merged via mergeCopy) — components never
 * contain string literals.
 *
 * Tone rules: specific, blame-free; never "invalid", "forbidden",
 * "authentication failure"; never reveal account existence
 * ('invalid-credentials' and resetSentContext are existence-neutral);
 * never "Submit".
 */

/**
 * Keys mirror AuthErrorCode (types.ts) plus 'invalid-email-empty', the
 * variant used when AuthError.detail === 'empty'. Keep in sync manually —
 * the explicit interface keeps hover docs and overrides readable.
 */
export interface AuthErrorCopy {
  'invalid-email': string
  'invalid-email-empty': string
  'invalid-credentials': string
  'weak-password': string
  'invalid-code': string
  'expired-code': string
  'rate-limited': (sec?: number) => string
  'signup-disabled': string
  network: string
  unknown: string
}

export interface AuthCopy {
  emailHeading: string
  emailLabel: string
  emailPlaceholder: string
  continue: string
  orDivider: string
  lastUsed: string
  suggestion: (addr: string) => string
  signInHeading: string
  /** Rendered adjacent to the EmailPill; screen-reader-friendly routing context. */
  signInContext: (email: string) => string
  passwordLabel: string
  signIn: string
  forgotPassword: string
  signUpHeading: string
  signUpContext: (email: string) => string
  newPasswordLabel: string
  nameLabel: string
  createAccount: string
  minLengthRule: (n: number) => string
  /** Contains {terms} and {privacy} tokens; the React layer splits on them. */
  termsNotice: string
  termsLinkText: string
  privacyLinkText: string
  verifyHeading: string
  verifyContext: (email: string) => string
  codeLabel: string
  verify: string
  resend: string
  resendIn: (sec: number) => string
  codeSent: (email: string) => string
  spamHint: string
  forgotHeading: string
  forgotContext: (email: string) => string
  sendReset: string
  resetSentHeading: string
  resetSentContext: (email: string) => string
  backToSignIn: string
  ssoHeading: string
  ssoContext: (provider?: string | null) => string
  continueWithSso: string
  successHeading: string
  successContext: string
  /** aria-label for the email pill. */
  editEmail: (email: string) => string
  /** aria-label for the suggestion dismiss button. */
  dismissSuggestion: string
  showPassword: string
  hidePassword: string
  capsLockOn: string
  /** Labels for strength scores 0–4. */
  strength: [string, string, string, string, string]
  /** Polite status while lookup is pending. */
  checking: string
  errors: AuthErrorCopy
}

/**
 * Human-friendly duration for rate-limit copy: under 90 seconds render
 * seconds ("45s"), otherwise whole minutes rounded up ("2 minutes" — the
 * 90s cutoff means the minute count is always ≥ 2, so no singular case).
 */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return s < 90 ? `${s}s` : `${Math.ceil(s / 60)} minutes`
}

export const defaultCopy: AuthCopy = {
  emailHeading: 'Sign in or create an account',
  emailLabel: 'Email',
  emailPlaceholder: 'name@example.com',
  continue: 'Continue',
  orDivider: 'or',
  lastUsed: 'Last used',
  suggestion: (addr) => `Did you mean ${addr}?`,
  signInHeading: 'Welcome back',
  signInContext: (email) => `Signing in as ${email}`,
  passwordLabel: 'Password',
  signIn: 'Sign in',
  forgotPassword: 'Forgot password?',
  signUpHeading: 'Create your account',
  signUpContext: (email) => `Looks like you're new here. Set a password for ${email} to get started.`,
  newPasswordLabel: 'Create a password',
  nameLabel: 'Name',
  createAccount: 'Create account',
  minLengthRule: (n) => `At least ${n} characters`,
  termsNotice: 'By continuing, you agree to the {terms} and {privacy}.',
  termsLinkText: 'Terms of Service',
  privacyLinkText: 'Privacy Policy',
  verifyHeading: 'Check your email',
  verifyContext: (email) => `We emailed a code to ${email}.`,
  codeLabel: '6-digit code',
  verify: 'Verify code',
  resend: 'Resend code',
  resendIn: (sec) => `Resend code in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`,
  codeSent: (email) => `New code sent to ${email}`,
  spamHint: "Don't see it? Check your spam folder.",
  forgotHeading: 'Reset your password',
  forgotContext: (email) => `We'll send a reset link to ${email}.`,
  sendReset: 'Send reset link',
  resetSentHeading: 'Check your email',
  resetSentContext: (email) =>
    `If an account exists for ${email}, we've sent password reset instructions. Check your spam folder if you don't see it within a few minutes.`,
  backToSignIn: 'Back to sign in',
  ssoHeading: 'Single sign-on',
  ssoContext: (provider) =>
    provider ? `Your organization uses ${provider} to sign in.` : 'Your organization uses single sign-on.',
  continueWithSso: 'Continue with SSO',
  successHeading: "You're in",
  successContext: 'Redirecting…',
  editEmail: (email) => `Change email address: ${email}`,
  dismissSuggestion: 'Dismiss suggestion',
  showPassword: 'Show password as plain text. Warning: this will display your password on the screen.',
  hidePassword: 'Hide password',
  capsLockOn: 'Caps Lock is on.',
  strength: ['Too short', 'Weak', 'Fair', 'Good', 'Strong'],
  checking: 'Checking your email…',
  errors: {
    'invalid-email': 'Enter an email address in the format name@example.com.',
    'invalid-email-empty': 'Enter your email to continue.',
    'invalid-credentials': 'Incorrect email or password.',
    'weak-password': 'Please choose a stronger password.',
    'invalid-code': "That code didn't work. Check the code or resend.",
    'expired-code': 'That code has expired. Request a new one.',
    'rate-limited': (sec) =>
      sec === 0
        ? 'You can try again now.'
        : sec
          ? `Too many attempts. Try again in ${formatDuration(sec)}.`
          : 'Too many attempts. Try again in a few minutes, or reset your password.',
    'signup-disabled': 'Sign-ups are currently closed.',
    network: "Can't reach the server. Check your connection and try again.",
    unknown: 'Something went wrong on our end. Please try again.',
  },
}

/** Shallow merge over defaultCopy; `errors` is merged one level deeper. */
export function mergeCopy(overrides?: Partial<AuthCopy>): AuthCopy {
  if (!overrides) return defaultCopy
  return {
    ...defaultCopy,
    ...overrides,
    errors: { ...defaultCopy.errors, ...overrides.errors },
  }
}
