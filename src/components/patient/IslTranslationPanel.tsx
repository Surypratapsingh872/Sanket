import { useState, type FormEvent } from 'react';
import {
  BrainCircuit,
  CheckCircle2,
  FileText,
  Hand,
  Loader2,
  Play,
  RotateCcw,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  ConfirmedClinicalMessage,
  RecognitionStatusState,
  SessionConnectionState,
} from '../../types';
import type { IslModelStatus, IslPredictionResult } from '../../types/telehealth';
import type { RecognizedPhraseEntry } from '../../hooks/useIslRecognition';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
} from '../ui';

export interface IslTranslationPanelProps {
  recognitionState: RecognitionStatusState;
  connectionState: SessionConnectionState;
  isCameraActive?: boolean;
  recognitionEnabled?: boolean;
  onToggleRecognition?: (enable: boolean) => void;
  modelStatus?: IslModelStatus | null;
  framesBuffered?: number;
  handFramesCount?: number;
  windowTarget?: number;
  latestPrediction?: IslPredictionResult | null;
  recognizedHistory?: RecognizedPhraseEntry[];
  lastError?: string | null;
  onFlushRecognition?: () => void;
  onClearBuffer?: () => void;
}

function getBadgeMeta(state: RecognitionStatusState): {
  label: string;
  variant: 'success' | 'warning' | 'neutral' | 'teal';
} {
  switch (state) {
    case 'active':
    case 'listening':
    case 'sign_detected':
      return { label: 'Sign Detected', variant: 'success' };
    case 'collecting_frames':
    case 'processing_sequence':
      return { label: 'Processing Landmarks...', variant: 'teal' };
    case 'waiting_for_hands':
      return { label: 'Awaiting Hands', variant: 'teal' };
    case 'initializing':
    case 'connecting':
      return { label: 'Initializing ISLiM...', variant: 'neutral' };
    case 'low_confidence':
    case 'no_recognized_sign':
      return { label: 'Needs Clearer Sign', variant: 'warning' };
    case 'model_unavailable':
    case 'backend_unavailable':
    case 'error':
      return { label: 'Recognition Unavailable', variant: 'warning' };
    default:
      return { label: 'Paused (Opt-In)', variant: 'neutral' };
  }
}

/**
 * Displays live ISLiM recognition output, sequence buffer telemetry, and an
 * editable patient confirmation interface without fabricating AI predictions.
 */
export function IslTranslationPanel({
  recognitionState,
  connectionState,
  isCameraActive = false,
  recognitionEnabled = false,
  onToggleRecognition,
  modelStatus = null,
  framesBuffered = 0,
  handFramesCount = 0,
  windowTarget = 32,
  latestPrediction = null,
  recognizedHistory = [],
  lastError = null,
  onFlushRecognition,
  onClearBuffer,
}: IslTranslationPanelProps) {
  const [editableText, setEditableText] = useState('');
  const [isConfirmedChecked, setIsConfirmedChecked] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmedMessages, setConfirmedMessages] = useState<
    ConfirmedClinicalMessage[]
  >([]);

  const sessionConnected = connectionState === 'connected';
  const badgeMeta = getBadgeMeta(recognitionState);
  const isErrorOrUnavailable =
    recognitionState === 'model_unavailable' ||
    recognitionState === 'backend_unavailable' ||
    recognitionState === 'error';

  function handleConfirmMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const trimmed = editableText.trim();
    if (!trimmed) {
      setFormError(
        'Enter or edit a clinical English message before confirming.'
      );
      return;
    }

    if (!isConfirmedChecked) {
      setFormError(
        'Please check the confirmation box to verify the clinical message.'
      );
      return;
    }

    const entry: ConfirmedClinicalMessage = {
      id: `${Date.now()}`,
      text: trimmed,
      confirmedAt: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      transmitted: sessionConnected,
    };

    setConfirmedMessages((prev) => [entry, ...prev]);
    setEditableText('');
    setIsConfirmedChecked(false);
  }

  function handleClearDraft() {
    setEditableText('');
    setIsConfirmedChecked(false);
    setFormError(null);
  }

  const bufferPct = Math.min(100, Math.round((framesBuffered / Math.max(1, windowTarget)) * 100));

  return (
    <div className="space-y-6">
      {/* Live ISLiM Temporal Recognition Card */}
      <Card padding="lg" className="bg-white">
        <CardHeader className="sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Live ISLiM Sign Recognition</CardTitle>
            <CardDescription className="mt-1">
              Pretrained 94-landmark temporal encoder &amp; T5 decoder running over verified webcam landmarks.
            </CardDescription>
          </div>
          <Badge
            variant={badgeMeta.variant}
            icon={<BrainCircuit className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            {badgeMeta.label}
          </Badge>
        </CardHeader>

        {onToggleRecognition && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-navy-100 bg-surface-50 p-3">
            <div className="text-xs text-navy-700">
              {recognitionEnabled ? (
                <span className="font-semibold text-teal-800">
                  Recognition active (frames: {framesBuffered}/{windowTarget}, hands: {handFramesCount})
                </span>
              ) : (
                <span>
                  {isCameraActive
                    ? 'Camera active. Enable recognition when ready to sign.'
                    : 'Start your webcam first, then enable ISL recognition.'}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {!recognitionEnabled ? (
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={!isCameraActive}
                  onClick={() => onToggleRecognition(true)}
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                >
                  Start Recognition
                </Button>
              ) : (
                <>
                  {onFlushRecognition && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={framesBuffered === 0}
                      onClick={onFlushRecognition}
                    >
                      Analyze Buffer
                    </Button>
                  )}
                  {onClearBuffer && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onClearBuffer}
                      leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                    >
                      Reset
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onToggleRecognition(false)}
                    leftIcon={<Square className="h-3.5 w-3.5" />}
                  >
                    Stop
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        {recognitionEnabled && (
          <div className="mb-4">
            <div className="h-2 w-full overflow-hidden rounded-full bg-navy-100">
              <div
                className="h-full bg-teal-600 transition-all duration-200"
                style={{ width: `${bufferPct}%` }}
              />
            </div>
            {modelStatus && (
              <p className="mt-1.5 text-[11px] text-navy-500">
                Model: {modelStatus.loaded ? `ISLiM epoch ${modelStatus.checkpoint_epoch ?? '?'} (${modelStatus.device})` : modelStatus.initializing ? 'Initializing weights...' : 'Not loaded'}
              </p>
            )}
          </div>
        )}

        {isErrorOrUnavailable ? (
          <Alert
            variant="warning"
            title="ISLiM Recognition Unavailable"
          >
            {lastError ||
              latestPrediction?.uncertainty_note ||
              'Recognition service is initializing or unreachable. Please verify backend readiness.'}
          </Alert>
        ) : !recognitionEnabled ? (
          <EmptyState
            icon={<Hand className="h-6 w-6" />}
            title="ISL Recognition Standby"
            description="Recognition only starts when you press Start Recognition above. Place your hands and upper body in clear view before enabling."
          />
        ) : recognitionState === 'initializing' || recognitionState === 'connecting' ? (
          <div className="flex items-center gap-2 rounded-xl border border-navy-100 bg-surface-50 p-4 text-xs text-navy-700">
            <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
            Connecting to ISLiM backend and preparing 94-landmark temporal sequence buffer...
          </div>
        ) : latestPrediction && (latestPrediction.status === 'predicted' || latestPrediction.status === 'low_confidence') && latestPrediction.text ? (
          <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-teal-800">
                {latestPrediction.status === 'low_confidence'
                  ? 'Low-Confidence ISLiM Candidate'
                  : 'Decoded ISLiM Prediction'}
              </span>
              <span className="text-[11px] text-navy-500">
                {Math.round(latestPrediction.inference_ms)} ms
                {latestPrediction.confidence_score !== null
                  ? ` · ${(latestPrediction.confidence_score * 100).toFixed(0)}% seq prob`
                  : ''}
              </span>
            </div>
            <p className="mt-2 text-base font-bold text-navy-900">
              {latestPrediction.text}
            </p>
            {latestPrediction.uncertainty_note && (
              <p className="mt-1 text-[11px] text-navy-600">
                {latestPrediction.uncertainty_note}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => {
                  setEditableText(latestPrediction.text || '');
                  setIsConfirmedChecked(false);
                }}
              >
                Use in Clinical Message Draft
              </Button>
            </div>
          </div>
        ) : recognitionState === 'no_recognized_sign' ? (
          <Alert variant="info" title="No Clear Sign Phrase Decoded">
            {latestPrediction?.uncertainty_note ||
              'The sequence buffer completed without a confident phrase. Sign clearly with steady framing or type your clinical note below.'}
          </Alert>
        ) : (
          <EmptyState
            icon={<Hand className="h-6 w-6" />}
            title={
              recognitionState === 'waiting_for_hands'
                ? 'Place your hands clearly in the frame'
                : 'Collecting temporal sign frames...'
            }
            description={`Keep signing naturally (${framesBuffered}/${windowTarget} frames captured, ${handFramesCount} with hand keypoints). Predictions run automatically on each window or via Analyze Buffer.`}
          />
        )}

        {recognizedHistory.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-border-subtle pt-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500">
              Recent Decoded Phrases
            </p>
            <div className="max-h-36 space-y-1.5 overflow-y-auto">
              {recognizedHistory.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-navy-100 bg-surface-50 px-3 py-1.5 text-xs"
                >
                  <div>
                    <span className="font-semibold text-navy-900">{item.text}</span>
                    <span className="ml-2 text-[10px] text-navy-400">
                      {new Date(item.timestampIso).toLocaleTimeString()}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditableText(item.text)}
                    className="font-semibold text-teal-700 hover:underline cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Reconstructed English Translation & Editable Confirmation Card */}
      <Card padding="lg" className="bg-white">
        <CardHeader className="sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Clinical English Translation &amp; Confirmation</CardTitle>
            <CardDescription className="mt-1">
              Review, edit, and explicitly confirm your clinical English message
              before sending to a consulting doctor.
            </CardDescription>
          </div>
          <Badge variant="neutral">
            Confidence:{' '}
            {latestPrediction?.confidence_score !== null && latestPrediction?.confidence_score !== undefined
              ? `${(latestPrediction.confidence_score * 100).toFixed(0)}%`
              : recognitionEnabled
                ? 'Model Ready'
                : 'Manual / Standby'}
          </Badge>
        </CardHeader>

        <form onSubmit={handleConfirmMessage} className="space-y-4" noValidate>
          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="clinical-translation-input"
                className="inline-flex items-center gap-2 text-sm font-semibold text-navy-900"
              >
                <FileText className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Editable Clinical English Message
              </label>
              <span className="text-xs text-slate-500">
                {editableText.trim().length} characters
              </span>
            </div>
            <textarea
              id="clinical-translation-input"
              rows={4}
              value={editableText}
              onChange={(e) => {
                setEditableText(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="Recognized ISLiM phrases can be copied here, or type your clinical symptom description to verify and confirm..."
              className="mt-2 w-full rounded-2xl border border-slate-300 bg-surface-canvas/50 p-4 text-base leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>

          <label
            htmlFor="confirm-translation-checkbox"
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-border-subtle bg-surface-canvas p-3.5"
          >
            <input
              id="confirm-translation-checkbox"
              type="checkbox"
              checked={isConfirmedChecked}
              onChange={(e) => {
                setIsConfirmedChecked(e.target.checked);
                if (formError) setFormError(null);
              }}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-teal-600 accent-teal-600 cursor-pointer"
            />
            <span className="text-sm leading-snug font-medium text-navy-900">
              I confirm this clinical English text accurately reflects what I
              want to communicate.
            </span>
          </label>

          {formError && (
            <Alert variant="error" title="Confirmation Required">
              {formError}
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              type="submit"
              variant="secondary"
              size="lg"
              leftIcon={<Send className="h-4 w-4" aria-hidden="true" />}
            >
              {sessionConnected
                ? 'Confirm & Send Clinical Message'
                : 'Confirm Pre-Flight Draft'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={handleClearDraft}
              disabled={!editableText && !isConfirmedChecked && !formError}
              leftIcon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
            >
              Clear
            </Button>
          </div>
        </form>

        {confirmedMessages.length > 0 && (
          <div className="mt-6 border-t border-border-subtle pt-5 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-navy-900">
              Confirmed Clinical Messages
            </h4>
            <ul className="space-y-3">
              {confirmedMessages.map((msg) => (
                <li
                  key={msg.id}
                  className="rounded-2xl border border-border-subtle bg-surface-canvas p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Confirmed by patient at {msg.confirmedAt}
                    </span>
                    <Badge variant={msg.transmitted ? 'success' : 'neutral'}>
                      {msg.transmitted
                        ? 'Sent to Consultation'
                        : 'Saved Pre-Flight Draft'}
                    </Badge>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-navy-900">
                    {msg.text}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}
