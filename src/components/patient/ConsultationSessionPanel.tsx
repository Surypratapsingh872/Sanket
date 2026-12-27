import {
  ArrowRight,
  CalendarClock,
  PhoneCall,
  Radio,
  RefreshCw,
  Video,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest, classifyApiErrorMessage } from '../../services/apiClient';
import type { SessionConnectionState, StatusLevel } from '../../types';
import type { ConsultationDetail } from '../../types/telehealth';
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Spinner,
  StatusIndicator,
} from '../ui';

export interface ConsultationSessionPanelProps {
  patientId: string;
  connectionState: SessionConnectionState;
}

function getSessionStatusDisplay(state: SessionConnectionState): {
  value: string;
  level: StatusLevel;
} {
  switch (state) {
    case 'connected':
      return { value: 'Connected to Consultation', level: 'active' };
    case 'connecting':
      return { value: 'Connecting...', level: 'pending' };
    case 'error':
      return { value: 'Connection Error', level: 'error' };
    default:
      return { value: 'Ready for Instant CALL NOW or Scheduled Room', level: 'ready' };
  }
}

function statusBadgeVariant(status: string): 'success' | 'teal' | 'warning' | 'error' | 'neutral' {
  if (status === 'connected' || status === 'active') return 'success';
  if (status === 'accepted' || status === 'connecting') return 'teal';
  if (status === 'requested' || status === 'ringing' || status === 'waiting' || status === 'reconnecting') return 'warning';
  if (status === 'rejected' || status === 'failed' || status === 'cancelled') return 'error';
  return 'neutral';
}

function formatDateTimeIST(isoString: string | null | undefined): string {
  if (!isoString) return 'Pending start';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return 'Pending start';
  return `${parsed.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })} IST`;
}

/**
 * Displays live consultation status separated cleanly into:
 *   1. Instant Consultations (CALL NOW — no appointment prerequisite)
 *   2. Scheduled Consultations (booked date/time appointments)
 */
export function ConsultationSessionPanel({
  patientId,
  connectionState,
}: ConsultationSessionPanelProps) {
  const {
    data: consultations = [],
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery<ConsultationDetail[]>({
    queryKey: ['patient-consultations-list', patientId],
    queryFn: () => apiRequest<ConsultationDetail[]>('/api/consultations'),
    refetchInterval: 8_000,
  });

  const safeList = Array.isArray(consultations) ? consultations : [];
  const instantConsultations = safeList.filter((c) => !c.appointment_id || c.is_direct_request);
  const scheduledConsultations = safeList.filter((c) => Boolean(c.appointment_id) && !c.is_direct_request);
  const statusDisplay = getSessionStatusDisplay(connectionState);

  const renderRow = (item: ConsultationDetail, isInstant: boolean) => (
    <li
      key={item.id}
      className="flex flex-col justify-between gap-3 rounded-2xl border border-border-subtle bg-surface-canvas p-4 sm:flex-row sm:items-center"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-navy-900">
            {item.doctor_name || 'Consulting Clinician'}
          </span>
          <span className="font-mono text-[11px] text-slate-500">
            ({item.id.slice(0, 8)})
          </span>
          <Badge variant={isInstant ? 'teal' : 'neutral'}>
            {isInstant ? 'Instant CALL NOW' : 'Scheduled'}
          </Badge>
          <Badge variant={statusBadgeVariant(item.status)}>
            {item.status.replace(/_/g, ' ').toUpperCase()}
          </Badge>
        </div>
        <p className="text-xs text-slate-600">
          {isInstant
            ? `Requested: ${formatDateTimeIST(item.requested_at || item.started_at || item.created_at)}`
            : `Started: ${formatDateTimeIST(item.started_at || item.created_at)}`}
          {item.ended_at ? ` • Ended: ${formatDateTimeIST(item.ended_at)}` : ''}
        </p>
      </div>
      <ButtonLink
        to={`/consultation/${item.id}`}
        variant={item.status === 'accepted' || item.status === 'connected' ? 'primary' : 'outline'}
        size="sm"
        rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
      >
        {item.status === 'requested' ? 'Waiting Room' : 'Open Consultation Room'}
      </ButtonLink>
    </li>
  );

  return (
    <Card padding="lg" className="bg-white">
      <CardHeader className="sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle>Consultation Sessions</CardTitle>
            <Badge variant={connectionState === 'connected' ? 'success' : 'teal'}>
              {connectionState === 'connected' ? 'Live' : 'Instant & Scheduled'}
            </Badge>
          </div>
          <CardDescription className="mt-1">
            Use <strong>CALL NOW</strong> from Find Doctors for an instant call with any online doctor — no appointment required — or join a booked appointment room below.
          </CardDescription>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          isLoading={isFetching}
          leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
        >
          Refresh
        </Button>
      </CardHeader>

      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <StatusIndicator
          label="Session Connection"
          value={statusDisplay.value}
          status={statusDisplay.level}
          icon={<Radio className="h-4 w-4" />}
        />
        <StatusIndicator
          label="Media Transport (WebRTC)"
          value={
            safeList.length > 0
              ? 'Ready — Instant & Scheduled Rooms Active'
              : 'Ready — Use CALL NOW with Any Online Doctor'
          }
          status="ready"
          icon={<Video className="h-4 w-4" />}
        />
      </div>

      {isLoading ? (
        <div className="flex justify-center rounded-2xl border border-border-subtle bg-surface-canvas py-10">
          <Spinner label="Loading your consultations..." />
        </div>
      ) : error ? (
        <Alert variant="error" title="Unable to Load Consultations">
          {classifyApiErrorMessage(error, 'Failed to load consultation records.')}
        </Alert>
      ) : (
        <div className="space-y-6">
          <section>
            <h3 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-navy-700">
              <PhoneCall className="h-3.5 w-3.5 text-teal-600" />
              Instant Consultations (No Appointment Required)
            </h3>
            {instantConsultations.length === 0 ? (
              <EmptyState
                icon={<PhoneCall className="h-6 w-6" />}
                title="No instant calls yet"
                description="Open Find Doctors & Appointments, locate an ONLINE doctor, and click CALL NOW to start a live WebRTC consultation immediately."
              />
            ) : (
              <ul className="space-y-3">{instantConsultations.map((c) => renderRow(c, true))}</ul>
            )}
          </section>

          <section>
            <h3 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-navy-700">
              <CalendarClock className="h-3.5 w-3.5 text-navy-600" />
              Scheduled Consultations (Booked Appointments)
            </h3>
            {scheduledConsultations.length === 0 ? (
              <EmptyState
                icon={<CalendarClock className="h-6 w-6" />}
                title="No scheduled consultations yet"
                description="Book a specific date and time slot under Find Doctors & Appointments whenever you want a scheduled visit."
              />
            ) : (
              <ul className="space-y-3">{scheduledConsultations.map((c) => renderRow(c, false))}</ul>
            )}
          </section>
        </div>
      )}
    </Card>
  );
}
