import { useState } from 'react'
import {
  Bot,
  CalendarClock,
  ClipboardList,
  FileText,
  HeartPulse,
  LayoutDashboard,
  Pill,
  QrCode,
  ShieldCheck,
  Video,
} from 'lucide-react'
import { BackendStatusBanner } from '../components/common/BackendStatusBanner'
import { NotificationBell } from '../components/common/NotificationBell'
import { ConsultationSessionPanel } from '../components/patient/ConsultationSessionPanel'
import { IncomingCallBanner } from '../components/patient/IncomingCallBanner'
import { IslTranslationPanel } from '../components/patient/IslTranslationPanel'
import { LandmarkStatusPanel } from '../components/patient/LandmarkStatusPanel'
import { PatientAppointmentsPanel } from '../components/patient/PatientAppointmentsPanel'
import { PatientCameraPreview } from '../components/patient/PatientCameraPreview'
import { PatientHealthProfilePanel } from '../components/patient/PatientHealthProfilePanel'
import { PatientMedicalRecordsPanel } from '../components/patient/PatientMedicalRecordsPanel'
import { PatientOverviewPanel } from '../components/patient/PatientOverviewPanel'
import { PatientPrescriptionsPanel } from '../components/patient/PatientPrescriptionsPanel'
import { PatientQrIdentityPanel } from '../components/patient/PatientQrIdentityPanel'
import { PatientQueryRecorderPanel } from '../components/patient/PatientQueryRecorderPanel'
import { RagHealthcareChatbot } from '../components/patient/RagHealthcareChatbot'
import { Alert, Card, Container, Spinner } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useIslRecognition } from '../hooks/useIslRecognition'
import { useLandmarkStream } from '../hooks/useLandmarkStream'
import { useWebcam } from '../hooks/useWebcam'
import type { SessionConnectionState } from '../types'

type PatientTab =
  | 'overview'
  | 'appointments'
  | 'prescriptions'
  | 'records'
  | 'queries'
  | 'qr'
  | 'assistant'
  | 'profile'
  | 'practice'

/**
 * Authenticated Patient Portal combining backend health monitoring, verified
 * doctor discovery & appointments, prescriptions, private medical records,
 * multimodal queries, QR health identity, RAG assistant, and live ISLiM pre-flight.
 */
export function PatientDashboardPage() {
  const { user, profile, status, profileError, signOut } = useAuth()
  const {
    videoRef,
    permissionState,
    errorMessage,
    deviceLabel,
    isActive: isCameraActive,
    startCamera,
    stopCamera,
  } = useWebcam()

  const {
    wsUrl,
    socketStatus,
    mediapipeReady,
    socketError,
    processingError,
    latestSnapshot,
    metrics,
    connect,
    disconnect,
  } = useLandmarkStream({
    videoRef,
    isCameraActive,
  })

  const [showOverlay, setShowOverlay] = useState(true)
  const [recognitionEnabled, setRecognitionEnabled] = useState(false)
  const [preselectedDoctorId, setPreselectedDoctorId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<PatientTab>('overview')

  const {
    recognitionState,
    modelStatus,
    framesBuffered,
    handFramesCount,
    windowTarget,
    latestPrediction,
    recognizedHistory,
    lastError: islError,
    flushRecognition,
    clearBuffer,
  } = useIslRecognition({
    enabled: recognitionEnabled,
    isCameraActive,
    latestSnapshot,
  })

  const connectionState: SessionConnectionState = 'not_connected'

  if (status === 'loading') {
    return (
      <Container className="flex min-h-[60vh] items-center justify-center py-16">
        <Card padding="lg">
          <Spinner size="lg" label="Loading patient dashboard..." />
        </Card>
      </Container>
    )
  }

  if (profileError || !user || !profile) {
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-xl">
          <Alert variant="error" title="Unable to Load Patient Profile">
            {profileError ||
              'Verified patient profile data could not be retrieved.'}
          </Alert>
        </div>
      </Container>
    )
  }

  const portalTabs: Array<{
    id: PatientTab
    label: string
    icon: typeof LayoutDashboard
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'appointments', label: 'Find Doctors & Appointments', icon: CalendarClock },
    { id: 'prescriptions', label: 'My Prescriptions', icon: Pill },
    { id: 'records', label: 'Medical Records', icon: FileText },
    { id: 'queries', label: 'Patient Queries', icon: ClipboardList },
    { id: 'qr', label: 'My Health QR', icon: QrCode },
    { id: 'assistant', label: 'AI Health Assistant', icon: Bot },
    { id: 'profile', label: 'Health Profile & Consent', icon: ShieldCheck },
    { id: 'practice', label: 'ISL Camera & Recognition', icon: Video },
  ]

  function handleStopCamera() {
    setRecognitionEnabled(false)
    stopCamera()
  }

  return (
    <div className="min-h-screen bg-surface-canvas">
      <div className="mx-auto grid min-h-screen max-w-[1440px] lg:grid-cols-[260px_1fr]">
        {/* Persistent Patient Portal SaaS Sidebar */}
        <aside className="border-b border-navy-100 bg-white p-4 lg:border-r lg:border-b-0">
          <div className="mb-5 flex items-center gap-2.5 border-b border-navy-100 pb-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
              <HeartPulse className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-slate-900">SanketCare</p>
              <p className="truncate text-[11px] font-medium text-blue-600">Patient Portal</p>
            </div>
          </div>

          <nav
            role="tablist"
            aria-label="Patient Portal Sections"
            className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1"
          >
            {portalTabs.map((tab) => {
              const Icon = tab.icon
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </nav>
        </aside>

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-20 border-b border-navy-100 bg-white/95 px-4 py-3.5 backdrop-blur-sm sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold text-navy-900 sm:text-lg">
                  {profile.full_name || user.email}
                </h1>
                <p className="text-[11px] text-navy-500">
                  Patient Portal &bull; Preferred language:{' '}
                  <strong className="uppercase text-teal-700">
                    {profile.preferred_language || 'en'}
                  </strong>
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <NotificationBell />
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="rounded-lg border border-navy-200 px-3 py-1.5 text-xs font-semibold text-navy-700 hover:bg-surface-50 cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            </div>
          </header>

          <section className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6">
            <BackendStatusBanner />
            <IncomingCallBanner />

        {activeTab === 'overview' && (
          <PatientOverviewPanel onNavigateTab={setActiveTab} />
        )}

        {activeTab === 'appointments' && (
          <PatientAppointmentsPanel
            onPushQueryToDoctor={(docId) => {
              setPreselectedDoctorId(docId)
              setActiveTab('queries')
            }}
          />
        )}
        {activeTab === 'prescriptions' && <PatientPrescriptionsPanel />}
        {activeTab === 'records' && <PatientMedicalRecordsPanel />}
        {activeTab === 'queries' && (
          <PatientQueryRecorderPanel preselectedDoctorId={preselectedDoctorId} />
        )}
        {activeTab === 'qr' && <PatientQrIdentityPanel />}
        {activeTab === 'assistant' && <RagHealthcareChatbot />}
        {activeTab === 'profile' && <PatientHealthProfilePanel />}

        {activeTab === 'practice' && (
          <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
            <div className="space-y-6 lg:col-span-7">
              <PatientCameraPreview
                videoRef={videoRef}
                permissionState={permissionState}
                errorMessage={errorMessage}
                deviceLabel={deviceLabel}
                socketStatus={socketStatus}
                recognitionState={recognitionState}
                latestSnapshot={latestSnapshot}
                showLandmarkOverlay={showOverlay}
                onStartCamera={startCamera}
                onStopCamera={handleStopCamera}
              />

              <LandmarkStatusPanel
                wsUrl={wsUrl}
                isCameraActive={isCameraActive}
                socketStatus={socketStatus}
                mediapipeReady={mediapipeReady}
                socketError={socketError}
                processingError={processingError}
                latestSnapshot={latestSnapshot}
                metrics={metrics}
                showOverlay={showOverlay}
                onToggleOverlay={() => setShowOverlay((prev) => !prev)}
                onConnect={connect}
                onDisconnect={disconnect}
              />

              <ConsultationSessionPanel
                patientId={profile.id}
                connectionState={connectionState}
              />
            </div>

            <div className="lg:col-span-5">
              <IslTranslationPanel
                recognitionState={recognitionState}
                connectionState={connectionState}
                isCameraActive={isCameraActive}
                recognitionEnabled={recognitionEnabled}
                onToggleRecognition={setRecognitionEnabled}
                modelStatus={modelStatus}
                framesBuffered={framesBuffered}
                handFramesCount={handFramesCount}
                windowTarget={windowTarget}
                latestPrediction={latestPrediction}
                recognizedHistory={recognizedHistory}
                lastError={islError}
                onFlushRecognition={flushRecognition}
                onClearBuffer={clearBuffer}
              />
            </div>
          </div>
        )}
          </section>
        </div>
      </div>
    </div>
  )
}
