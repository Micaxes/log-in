import { describe, expect, it } from 'vitest'
import {
  isValidEmailSyntax,
  KNOWN_EMAIL_DOMAINS,
  normalizeEmail,
  suggestEmailCorrection,
} from './email'

describe('normalizeEmail', () => {
  it('trims and lowercases the whole address', () => {
    expect(normalizeEmail('  Ada.Lovelace@Example.COM  ')).toBe('ada.lovelace@example.com')
    expect(normalizeEmail('')).toBe('')
  })
})

describe('isValidEmailSyntax', () => {
  const valid = [
    'a@b.co',
    'name@example.com',
    'first.last+tag@sub.domain.org',
    'UPPER@EXAMPLE.COM',
    'user_name@my-host.io',
    "o'brien@example.co.uk",
  ]
  const invalid = [
    '',
    'plain',
    '@example.com',
    'name@',
    'a@b',        // no TLD
    'a@b.c',      // 1-char TLD
    'a b@c.com',  // whitespace in local part
    'a@b c.com',  // whitespace in domain
    'a@@b.com',   // double @
    'a@b.com ',   // trailing whitespace (normalize first)
  ]

  it.each(valid)('accepts %s', (email) => {
    expect(isValidEmailSyntax(email)).toBe(true)
  })

  it.each(invalid)('rejects %j', (email) => {
    expect(isValidEmailSyntax(email)).toBe(false)
  })
})

describe('suggestEmailCorrection', () => {
  it('fixes transposed known domains (gmial → gmail.com)', () => {
    expect(suggestEmailCorrection('user@gmial.com')).toBe('user@gmail.com')
  })

  it('fixes transposed TLDs on known domains (hotmail.cmo → hotmail.com)', () => {
    expect(suggestEmailCorrection('user@hotmail.cmo')).toBe('user@hotmail.com')
  })

  it('fixes .con on known domains (gmail.con → gmail.com)', () => {
    expect(suggestEmailCorrection('user@gmail.con')).toBe('user@gmail.com')
  })

  it('fixes TLD typos on unknown (e.g. company) domains', () => {
    expect(suggestEmailCorrection('user@acme-widgets.con')).toBe('user@acme-widgets.com')
    expect(suggestEmailCorrection('user@acme-widgets.ent')).toBe('user@acme-widgets.net')
    expect(suggestEmailCorrection('user@acme-widgets.ogr')).toBe('user@acme-widgets.org')
  })

  it('returns null for an exact known domain', () => {
    expect(suggestEmailCorrection('user@gmail.com')).toBe(null)
    expect(suggestEmailCorrection('user@outlook.com')).toBe(null)
  })

  it('never flags a known domain that is close to another known domain', () => {
    // ymail.com is 1 edit from gmail.com — but it IS a known domain.
    expect(suggestEmailCorrection('user@ymail.com')).toBe(null)
    expect(suggestEmailCorrection('user@me.com')).toBe(null)
    expect(suggestEmailCorrection('user@mail.com')).toBe(null)
  })

  it('returns null beyond distance 2', () => {
    expect(suggestEmailCorrection('user@gmaaaail.com')).toBe(null)
    expect(suggestEmailCorrection('user@totally-different.dev')).toBe(null)
  })

  it('returns null for empty or garbage input', () => {
    expect(suggestEmailCorrection('')).toBe(null)
    expect(suggestEmailCorrection('garbage')).toBe(null)
    expect(suggestEmailCorrection('@gmail.com')).toBe(null)
    expect(suggestEmailCorrection('user@')).toBe(null)
  })

  it('normalizes before suggesting and returns the full corrected address', () => {
    expect(suggestEmailCorrection('  User@GMIAL.com ')).toBe('user@gmail.com')
  })

  it('breaks distance ties by list order', () => {
    // 'gmil.com' is 1 edit from both gmail.com (insert a) and ymail.com is 2 —
    // gmail.com wins on distance; for true ties the earlier list entry wins.
    expect(suggestEmailCorrection('user@gmil.com')).toBe('user@gmail.com')
  })

  it('exposes a mutable known-domain list hosts can extend', () => {
    expect(KNOWN_EMAIL_DOMAINS).toContain('gmail.com')
    KNOWN_EMAIL_DOMAINS.push('internal.test')
    try {
      expect(suggestEmailCorrection('user@internal.tset')).toBe('user@internal.test')
    } finally {
      KNOWN_EMAIL_DOMAINS.pop()
    }
  })
})
