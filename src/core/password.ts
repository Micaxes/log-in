/**
 * Password policy checks and a built-in strength heuristic.
 *
 * The heuristic is a FLOOR, not zxcvbn: length-dominant scoring with
 * penalties for the failure modes naive meters are criticized for (common
 * roots with digit suffixes, identifier-derived passwords, sequences).
 * Swap in zxcvbn via AuthFlowConfig.assessStrength — see docs/THEMING.md /
 * docs/ADAPTERS.md for the 5-line lazy import.
 *
 * The score gates nothing by itself; `meetsPolicy` (minLength / maxLength /
 * custom rules) is the only submit gate.
 */
import type { AuthFlowConfig, PasswordPolicy, StrengthContext } from './types'
import { defaultCopy } from './copy'

export interface PasswordAssessment {
  score: 0 | 1 | 2 | 3 | 4
  label: string            // from copy.strength
  meetsPolicy: boolean
  unmet: Array<{ id: string; label: string }>   // unmet policy rules
}

export const DEFAULT_POLICY: PasswordPolicy = { minLength: 8, maxLength: 256 }

/** Built-in rule ids: 'min-length', 'max-length'; custom rules use their own. */
export function assessPassword(
  pw: string,
  policy: PasswordPolicy,
  ctx?: StrengthContext,
  scorer?: AuthFlowConfig['assessStrength'],
): PasswordAssessment {
  const unmet: Array<{ id: string; label: string }> = []
  if (pw.length < policy.minLength) {
    unmet.push({ id: 'min-length', label: defaultCopy.minLengthRule(policy.minLength) })
  }
  if (pw.length > policy.maxLength) {
    unmet.push({ id: 'max-length', label: `At most ${policy.maxLength} characters` })
  }
  for (const rule of policy.custom ?? []) {
    if (!rule.test(pw)) unmet.push({ id: rule.id, label: rule.label })
  }
  const score = (scorer ?? defaultStrengthScore)(pw, ctx ?? {})
  return {
    score,
    label: defaultCopy.strength[score],
    meetsPolicy: unmet.length === 0,
    unmet,
  }
}

/**
 * Length-dominant score:
 *   <8 → 0 · 8–9 → 1 · 10–11 → 2 · ≥12 → 3
 * minus one per penalty (floor 1). Common-password roots cap at 1 outright.
 * Score 4 requires: no penalties, length ≥ 12, and ≥2 character classes OR
 * length ≥ 16 (long single-class passphrases still rate Strong — NIST:
 * length beats composition).
 */
export function defaultStrengthScore(pw: string, ctx?: StrengthContext): 0 | 1 | 2 | 3 | 4 {
  const len = pw.length
  if (len < 8) return 0
  if (isCommonPassword(pw)) return 1

  let penalties = 0
  if (containsIdentifier(pw, ctx)) penalties += 1
  // Single character class only penalizes short-ish passwords; a 16+ char
  // all-lowercase passphrase is fine.
  if (countCharClasses(pw) < 2 && len < 16) penalties += 1
  if (/(.)\1{3,}/.test(pw)) penalties += 1 // repeated runs: aaaa
  if (hasSequence(pw)) penalties += 1 // 1234, abcd, qwerty/asdf rows

  if (penalties === 0 && len >= 12 && (countCharClasses(pw) >= 2 || len >= 16)) return 4

  const base = len >= 12 ? 3 : len >= 10 ? 2 : 1
  return Math.max(1, base - penalties) as 1 | 2 | 3
}

function countCharClasses(pw: string): number {
  let classes = 0
  if (/[a-z]/.test(pw)) classes += 1
  if (/[A-Z]/.test(pw)) classes += 1
  if (/[0-9]/.test(pw)) classes += 1
  if (/[^a-zA-Z0-9]/.test(pw)) classes += 1
  return classes
}

/** Email local part or name (whole or word, ≥4 chars) inside the password. */
function containsIdentifier(pw: string, ctx?: StrengthContext): boolean {
  if (!ctx) return false
  const haystack = pw.toLowerCase()
  const needles: string[] = []
  if (ctx.email) needles.push(ctx.email.split('@')[0])
  if (ctx.name) needles.push(ctx.name, ...ctx.name.split(/\s+/))
  return needles.some((needle) => {
    const n = needle.trim().toLowerCase()
    return n.length >= 4 && haystack.includes(n)
  })
}

const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890']

/** Any 4-char straight run (±1 char codes) or keyboard-row slice, either direction. */
function hasSequence(pw: string): boolean {
  const lower = pw.toLowerCase()
  for (let i = 0; i + 4 <= lower.length; i++) {
    const d1 = lower.charCodeAt(i + 1) - lower.charCodeAt(i)
    const d2 = lower.charCodeAt(i + 2) - lower.charCodeAt(i + 1)
    const d3 = lower.charCodeAt(i + 3) - lower.charCodeAt(i + 2)
    if ((d1 === 1 && d2 === 1 && d3 === 1) || (d1 === -1 && d2 === -1 && d3 === -1)) return true
  }
  for (const row of KEYBOARD_ROWS) {
    const reversed = [...row].reverse().join('')
    for (const source of [row, reversed]) {
      for (let i = 0; i + 4 <= source.length; i++) {
        if (lower.includes(source.slice(i, i + 4))) return true
      }
    }
  }
  return false
}

/** Case-insensitive; also matches with trailing digits stripped (password123 → password). */
function isCommonPassword(pw: string): boolean {
  const lower = pw.toLowerCase()
  if (COMMON_PASSWORDS.has(lower)) return true
  const stripped = lower.replace(/\d+$/, '')
  return stripped.length > 0 && stripped !== lower && COMMON_PASSWORDS.has(stripped)
}

/**
 * Top ~120 leaked passwords (SecLists / HIBP frequency lists, lowercased).
 * Roots only where digit suffixes are common — the stripping above covers
 * password1/password123/jordan23 etc.
 */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  'password', '123456', '123456789', '12345678', '12345', '1234567',
  '1234567890', '123123', '111111', '000000', '121212', '112233', '654321',
  '666666', '987654321', '696969', 'qwerty', 'qwertyuiop', 'qwerty123',
  'asdfgh', 'asdfghjkl', 'zxcvbnm', '1q2w3e4r', '1qaz2wsx', 'q1w2e3r4',
  'zaq12wsx', 'abc123', 'abcd1234', 'password1', 'password123', 'passw0rd',
  'p@ssw0rd', 'p@ssword', 'pass123', 'letmein', 'welcome', 'welcome1',
  'admin', 'administrator', 'root', 'toor', 'login', 'guest', 'test',
  'changeme', 'default', 'iloveyou', 'iloveu', 'lovely', 'sunshine',
  'princess', 'flower', 'butterfly', 'angel', 'monkey', 'dragon', 'master',
  'shadow', 'superman', 'batman', 'spiderman', 'starwars', 'pokemon',
  'naruto', 'trustno1', 'whatever', 'freedom', 'secret', 'summer', 'winter',
  'hello', 'hello123', 'charlie', 'thomas', 'michael', 'jordan', 'jessica',
  'jennifer', 'michelle', 'ashley', 'amanda', 'daniel', 'joshua', 'matthew',
  'andrew', 'anthony', 'robert', 'george', 'william', 'nicole', 'hannah',
  'hunter', 'killer', 'ninja', 'soldier', 'football', 'baseball', 'soccer',
  'basketball', 'hockey', 'mustang', 'corvette', 'ferrari', 'camaro',
  'harley', 'ranger', 'buster', 'tigger', 'pepper', 'ginger', 'cookie',
  'cheese', 'banana', 'orange', 'purple', 'yellow', 'silver', 'diamond',
  'computer', 'internet', 'samsung', 'google', 'apple', 'facebook',
  'access', 'matrix', 'liverpool', 'arsenal',
])
