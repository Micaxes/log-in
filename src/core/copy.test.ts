import { describe, expect, it } from 'vitest'
import { defaultCopy } from './copy'

describe('defaultCopy.resendIn', () => {
  it('formats sub-minute cooldowns as 0:SS', () => {
    expect(defaultCopy.resendIn(30)).toBe('Resend code in 0:30')
    expect(defaultCopy.resendIn(5)).toBe('Resend code in 0:05')
  })

  it('formats cooldowns of a minute or more as M:SS', () => {
    expect(defaultCopy.resendIn(60)).toBe('Resend code in 1:00')
    expect(defaultCopy.resendIn(90)).toBe('Resend code in 1:30')
  })
})
