import { describe, expect, it } from 'vitest'
import { assessPassword, DEFAULT_POLICY, defaultStrengthScore } from './password'
import type { PasswordPolicy } from './types'

describe('DEFAULT_POLICY', () => {
  it('is NIST-shaped: length only, passphrase-friendly max', () => {
    expect(DEFAULT_POLICY).toEqual({ minLength: 8, maxLength: 256 })
  })
})

describe('defaultStrengthScore', () => {
  it('is length-dominant', () => {
    expect(defaultStrengthScore('')).toBe(0)
    expect(defaultStrengthScore('K9#mfw2')).toBe(0) // 7 chars: too short
    expect(defaultStrengthScore('K9#mfw2L')).toBe(1) // 8
    expect(defaultStrengthScore('K9#mfw2Lq8')).toBe(2) // 10
    expect(defaultStrengthScore('K9#mfw2Lq8Rv')).toBe(4) // 12, multi-class, clean
  })

  it('never decreases as a clean password grows (monotonicity)', () => {
    const pw = 'K9#mfw2Lq8Rv4Tzx'
    let previous = 0
    for (let len = 1; len <= pw.length; len++) {
      const score = defaultStrengthScore(pw.slice(0, len))
      expect(score).toBeGreaterThanOrEqual(previous)
      previous = score
    }
  })

  it('caps common passwords at 1, including with trailing digits stripped', () => {
    expect(defaultStrengthScore('password')).toBe(1)
    expect(defaultStrengthScore('password123')).toBe(1) // strips to 'password'
    expect(defaultStrengthScore('PASSWORD123')).toBe(1) // case-insensitive
    expect(defaultStrengthScore('qwertyuiop2024')).toBe(1)
  })

  it('penalizes passwords containing the email local part', () => {
    const ctx = { email: 'jonathan@example.com' }
    expect(defaultStrengthScore('jonathanX9#mQ2', ctx)).toBe(2) // 14 chars but identifier-derived
    expect(defaultStrengthScore('jonathanX9#mQ2')).toBe(4) // same string, no context
    expect(defaultStrengthScore('JONATHANx9#mq2', ctx)).toBe(2) // case-insensitive
  })

  it('penalizes passwords containing the name', () => {
    const ctx = { name: 'Alexandra Smith' }
    expect(defaultStrengthScore('xAlexandra42#Z', ctx)).toBe(2)
    expect(defaultStrengthScore('xAlexandra42#Z')).toBe(4)
  })

  it('penalizes single character class below 16 chars, forgives it at 16+', () => {
    expect(defaultStrengthScore('kwmrtvpblnsd')).toBe(2) // 12, single class
    expect(defaultStrengthScore('correct horse battery staple')).toBe(4) // long passphrase
  })

  it('penalizes repeated runs and straight sequences', () => {
    expect(defaultStrengthScore('Xaaaa9#mfkw2')).toBe(2) // aaaa
    expect(defaultStrengthScore('abcdXk29#mfw')).toBe(2) // abcd
    expect(defaultStrengthScore('Zqwer!93kfmw')).toBe(2) // qwerty-row slice
  })
})

describe('assessPassword', () => {
  it('reports an unmet min-length rule', () => {
    const result = assessPassword('short', DEFAULT_POLICY)
    expect(result.meetsPolicy).toBe(false)
    expect(result.unmet).toEqual([{ id: 'min-length', label: 'At least 8 characters' }])
  })

  it('reports an unmet max-length rule', () => {
    const policy: PasswordPolicy = { minLength: 8, maxLength: 10 }
    const result = assessPassword('x'.repeat(11), policy)
    expect(result.meetsPolicy).toBe(false)
    expect(result.unmet.map((r) => r.id)).toEqual(['max-length'])
  })

  it('evaluates custom rules and keeps their id/label', () => {
    const policy: PasswordPolicy = {
      minLength: 8,
      maxLength: 256,
      custom: [{ id: 'has-digit', label: 'At least one digit', test: (pw) => /\d/.test(pw) }],
    }
    const failing = assessPassword('nodigitshere!', policy)
    expect(failing.meetsPolicy).toBe(false)
    expect(failing.unmet).toEqual([{ id: 'has-digit', label: 'At least one digit' }])

    const passing = assessPassword('digits4here!', policy)
    expect(passing.meetsPolicy).toBe(true)
    expect(passing.unmet).toEqual([])
  })

  it('never gates on the score: a weak-but-policy-compliant password passes', () => {
    const result = assessPassword('password123', DEFAULT_POLICY)
    expect(result.score).toBe(1)
    expect(result.meetsPolicy).toBe(true)
  })

  it('maps scores to the copy.strength labels', () => {
    expect(assessPassword('abc', DEFAULT_POLICY).label).toBe('Too short')
    expect(assessPassword('password123', DEFAULT_POLICY).label).toBe('Weak')
    expect(assessPassword('K9#mfw2Lq8Rv4Tzx', DEFAULT_POLICY).label).toBe('Strong')
  })

  it('uses a custom scorer when provided (zxcvbn swap point)', () => {
    const result = assessPassword('whatever it is', DEFAULT_POLICY, {}, () => 4)
    expect(result.score).toBe(4)
    expect(result.label).toBe('Strong')
  })

  it('passes the strength context through to the default scorer', () => {
    const withCtx = assessPassword('jonathanX9#mQ2', DEFAULT_POLICY, { email: 'jonathan@example.com' })
    const withoutCtx = assessPassword('jonathanX9#mQ2', DEFAULT_POLICY)
    expect(withCtx.score).toBeLessThan(withoutCtx.score)
  })
})
