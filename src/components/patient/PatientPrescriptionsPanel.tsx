import { AlertTriangle, FileText, Printer, RefreshCw } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { apiFetchBlob, apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { PrescriptionItem } from '../../types/telehealth'

export function PatientPrescriptionsPanel() {
  async function handlePrintRx(rxId: string) {
    const blob = await apiFetchBlob(`/api/prescriptions/${rxId}/download`)
    const url = URL.createObjectURL(blob)
    window.open(url, '_blank', 'noopener,noreferrer')
  }
  const {
    data: prescriptions = [],
    isLoading,
    error,
    refetch,
    isFetching,
  } = useQuery<PrescriptionItem[]>({
    queryKey: ['my-prescriptions'],
    queryFn: () => apiRequest<PrescriptionItem[]>('/api/prescriptions'),
  })

  return (
    <div className="rounded-xl border border-navy-200 bg-white p-6 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 pb-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900">
            <FileText className="h-5 w-5 text-teal-600" />
            My Prescriptions
          </h2>
          <p className="text-xs text-navy-500">
            Verified digital prescriptions issued by consulting doctors inside SanketCare.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="inline-flex items-center gap-1.5 rounded-lg border border-navy-200 px-3 py-1.5 text-xs font-semibold text-navy-700 hover:bg-surface-50 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {isLoading ? (
        <p className="py-8 text-center text-xs text-navy-500">Loading your prescriptions...</p>
      ) : error ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800"
        >
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {classifyApiErrorMessage(error, 'Unable to load prescriptions.')}
          </span>
          <button
            type="button"
            onClick={() => void refetch()}
            className="rounded border border-rose-300 bg-white px-3 py-1 font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : prescriptions.length === 0 ? (
        <div className="py-10 text-center">
          <FileText className="mx-auto h-8 w-8 text-navy-300" />
          <p className="mt-2 text-sm font-semibold text-navy-900">No prescriptions issued yet</p>
          <p className="mt-1 text-xs text-navy-500">
            Prescriptions issued after your video consultations will automatically appear here.
          </p>
        </div>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {prescriptions.map((rx) => (
            <div key={rx.id} className="rounded-xl border border-navy-100 bg-surface-50 p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-navy-900">{rx.medicine_name}</h3>
                <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-teal-800">
                  {rx.status}
                </span>
              </div>
              <dl className="mt-2 space-y-1 text-xs text-navy-700">
                <div>
                  <span className="font-semibold">Dosage:</span> {rx.dosage}
                </div>
                <div>
                  <span className="font-semibold">Frequency:</span> {rx.frequency}
                </div>
                <div>
                  <span className="font-semibold">Duration:</span> {rx.duration}
                </div>
                {rx.instructions && (
                  <div className="rounded-lg border border-navy-100 bg-white p-2 text-navy-700">
                    <span className="font-semibold">Instructions:</span> {rx.instructions}
                  </div>
                )}
              </dl>
              <p className="mt-3 text-[11px] text-navy-500">
                Prescribed by <strong>{rx.doctor_name || 'Clinician'}</strong> on{' '}
                {new Date(rx.issued_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
              </p>
              <button
                type="button"
                onClick={() => void handlePrintRx(rx.id)}
                className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-navy-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-navy-700 hover:bg-navy-50 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" /> Print / Save PDF
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
