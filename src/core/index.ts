/**
 * Public surface of the headless core. Zero runtime dependencies; nothing
 * here imports React or touches the DOM (bindHistory guards for non-browser
 * environments internally).
 */
export * from './types'
export { createAuthFlow } from './machine'
export { normalizeEmail, isValidEmailSyntax, suggestEmailCorrection, KNOWN_EMAIL_DOMAINS } from './email'
export { DEFAULT_POLICY, assessPassword, defaultStrengthScore } from './password'
export type { PasswordAssessment } from './password'
export { defaultCopy, mergeCopy, formatDuration } from './copy'
export type { AuthCopy, AuthErrorCopy } from './copy'
export { bindHistory } from './history'
