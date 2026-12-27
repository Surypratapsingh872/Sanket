import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { PasswordChecklist } from '../components/auth/PasswordChecklist'
import { evaluatePasswordPolicy } from '../utils/passwordPolicy'

export function ResetPasswordPage() {
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault()
    const check = evaluatePasswordPolicy(password)
    if (!check.valid && check.errorMessage) {
      setError(check.errorMessage)
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password })
      if (updErr) throw updErr
      setDone(true)
      window.setTimeout(() => navigate('/login'), 1500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-navy-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-bold text-navy-900">Choose a New Password</h1>
        {done ? (
          <p className="mt-4 text-sm font-medium text-teal-700">
            Password updated successfully! Redirecting to login...
          </p>
        ) : (
          <form onSubmit={(e) => void handleUpdate(e)} className="mt-5 space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-700">New Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm"
              />
              <PasswordChecklist password={password} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-700">Confirm Password</label>
              <input
                type="password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm"
              />
            </div>
            {error && <p className="text-xs text-rose-600">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700"
            >
              {loading ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
