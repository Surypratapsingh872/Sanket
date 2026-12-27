import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MailCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      })
      if (resetErr) throw resetErr
      setSent(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-navy-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-bold text-navy-900">Reset Your Password</h1>
        <p className="mt-1 text-xs text-navy-500">
          Enter the email associated with your SanketCare account.
        </p>

        {sent ? (
          <div className="mt-5 rounded-xl border border-teal-200 bg-teal-50 p-4 text-xs text-teal-900">
            <p className="flex items-center gap-1.5 font-bold">
              <MailCheck className="h-4 w-4" /> Password reset email requested
            </p>
            <p className="mt-1">Check your inbox for a recovery link to choose a new password.</p>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            <div>
              <label htmlFor="reset-email" className="mb-1 block text-xs font-semibold text-navy-700">
                Email Address
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
              />
            </div>
            {error && <p className="text-xs text-rose-600">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
            >
              {loading ? 'Sending...' : 'Send Recovery Link'}
            </button>
          </form>
        )}

        <div className="mt-5 text-center">
          <Link to="/login" className="text-xs font-semibold text-teal-700 hover:underline">
            Return to Sign In
          </Link>
        </div>
      </div>
    </div>
  )
}
