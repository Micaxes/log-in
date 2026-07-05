/**
 * Email normalization, pragmatic syntax validation, and mailcheck-style typo
 * suggestions. Zero dependencies; no DOM.
 */

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/**
 * Pragmatic, not RFC 5322: something@something.tld (tld ≥ 2 chars, no
 * whitespace, single @ region). Deliverability is the server's job — this
 * only catches obvious slips before a round-trip.
 */
export function isValidEmailSyntax(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)
}

/**
 * Domains checked for typo suggestions. Exported so hosts can extend:
 *   KNOWN_EMAIL_DOMAINS.push('mycompany.com')
 * Order matters — distance ties are broken by list position.
 */
export const KNOWN_EMAIL_DOMAINS: string[] = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'gmx.de',
  'mail.com',
  'zoho.com',
  'fastmail.com',
  'hey.com',
  'yandex.com',
  'qq.com',
  'naver.com',
  '163.com',
  '126.com',
  'web.de',
  'orange.fr',
  'wanadoo.fr',
  'comcast.net',
  'verizon.net',
  'att.net',
  'btinternet.com',
  'sbcglobal.net',
]

/** Common TLD typos fixed on ANY domain (longest suffix first). */
const TLD_FIXES: ReadonlyArray<readonly [typo: string, fix: string]> = [
  ['.co.ukk', '.co.uk'],
  ['.orgg', '.org'],
  ['.con', '.com'],
  ['.cmo', '.com'],
  ['.co,', '.com'],
  ['.vom', '.com'],
  ['.xom', '.com'],
  ['.ent', '.net'],
  ['.ogr', '.org'],
]

/**
 * Suggest a corrected address for a likely domain typo, or null.
 * Run this ON BLUR (or submit), never per keystroke — partial domains would
 * trigger it constantly. Suggestion only: the UI must never auto-correct
 * (real domains exist one edit away from gmail.com).
 */
export function suggestEmailCorrection(email: string): string | null {
  const normalized = normalizeEmail(email)
  const at = normalized.lastIndexOf('@')
  if (at <= 0 || at === normalized.length - 1) return null

  const local = normalized.slice(0, at)
  const domain = normalized.slice(at + 1)

  // A typed domain that is itself known never gets a suggestion, even if it
  // is one edit from another known domain (ymail.com vs gmail.com).
  if (KNOWN_EMAIL_DOMAINS.includes(domain)) return null

  let best: string | null = null
  let bestDistance = Infinity
  for (const known of KNOWN_EMAIL_DOMAINS) {
    if (Math.abs(known.length - domain.length) > 2) continue
    const distance = damerauLevenshtein(domain, known)
    if (distance <= 2 && distance < bestDistance) {
      best = known
      bestDistance = distance
    }
  }
  if (best !== null) return `${local}@${best}`

  // Unknown domain (e.g. a company domain): still fix obvious TLD typos.
  for (const [typo, fix] of TLD_FIXES) {
    if (domain.length > typo.length && domain.endsWith(typo)) {
      return `${local}@${domain.slice(0, -typo.length)}${fix}`
    }
  }
  return null
}

/**
 * Damerau–Levenshtein (optimal string alignment): insertions, deletions,
 * substitutions, and adjacent transpositions — 'gmial' → 'gmail' is 1 edit.
 * Inputs are short domain strings, so the full DP table is fine.
 */
function damerauLevenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m

  const d: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = 0; i <= m; i++) d[i][0] = i
  for (let j = 0; j <= n; j++) d[0][j] = j

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(
        d[i - 1][j] + 1, // deletion
        d[i][j - 1] + 1, // insertion
        d[i - 1][j - 1] + cost, // substitution
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1) // transposition
      }
    }
  }
  return d[m][n]
}
