import { CheckCircle2, Circle } from 'lucide-react'
import { evaluatePasswordPolicy } from '../../utils/passwordPolicy'

export function PasswordChecklist({ password }: { password: string }) {
  const check = evaluatePasswordPolicy(password)

  const rules = [
    { key: 'len', label: 'At least 8 characters', met: check.minLength },
    { key: 'lower', label: 'Lowercase letter (a-z)', met: check.hasLowercase },
    { key: 'upper', label: 'Uppercase letter (A-Z)', met: check.hasUppercase },
    { key: 'num', label: 'Number (0-9)', met: check.hasNumber },
    { key: 'sym', label: 'Special symbol (!@#$%^&*...)', met: check.hasSymbol },
  ]

  return (
    <ul
      aria-label="Password requirements"
      className="mt-2 grid grid-cols-1 gap-1 rounded-lg border border-slate-200 bg-surface-50 p-2.5 text-xs sm:grid-cols-2"
    >
      {rules.map((r) => (
        <li
          key={r.key}
          className={`flex items-center gap-1.5 ${
            r.met ? 'font-medium text-teal-700' : 'text-slate-600'
          }`}
        >
          {r.met ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-600" aria-hidden="true" />
          ) : (
            <Circle className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          )}
          {r.label}
        </li>
      ))}
    </ul>
  )
}
