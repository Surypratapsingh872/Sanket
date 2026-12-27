export interface PasswordCheckResult {
  minLength: boolean
  hasLowercase: boolean
  hasUppercase: boolean
  hasNumber: boolean
  hasSymbol: boolean
  valid: boolean
  errorMessage: string | null
}

const SYMBOL_REGEX = /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/

export function evaluatePasswordPolicy(password: string): PasswordCheckResult {
  const minLength = password.length >= 8
  const hasLowercase = /[a-z]/.test(password)
  const hasUppercase = /[A-Z]/.test(password)
  const hasNumber = /[0-9]/.test(password)
  const hasSymbol = SYMBOL_REGEX.test(password)

  const missing: string[] = []
  if (!minLength) missing.push('at least 8 characters')
  if (!hasLowercase) missing.push('one lowercase letter (a-z)')
  if (!hasUppercase) missing.push('one uppercase letter (A-Z)')
  if (!hasNumber) missing.push('one number (0-9)')
  if (!hasSymbol) missing.push('one special character (!@#$%...)')

  const valid = missing.length === 0
  return {
    minLength,
    hasLowercase,
    hasUppercase,
    hasNumber,
    hasSymbol,
    valid,
    errorMessage: valid ? null : `Password must include ${missing.join(', ')}.`,
  }
}
