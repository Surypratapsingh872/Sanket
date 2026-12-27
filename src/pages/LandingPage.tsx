import { ArrowRight, Captions, FileText, ShieldCheck, Stethoscope, User, Video } from 'lucide-react';
import { ButtonLink, Container } from '../components/ui';

const coreCapabilities = [
  {
    title: 'Real-Time Video Consultations',
    description: 'Encrypted WebRTC audio and video calling with instant doctor requests and scheduled slots.',
    icon: Video,
  },
  {
    title: 'ISL Captions & Live Transcript',
    description: 'Camera landmark extraction, pretrained ISL translation, speech-to-text, and multilingual captions.',
    icon: Captions,
  },
  {
    title: 'Clinical Records & Prescriptions',
    description: 'Patient-consented health records, lab uploads, doctor review, and versioned digital prescriptions.',
    icon: FileText,
  },
];

/**
 * Clean Blue + White healthcare SaaS landing page for SanketCare.
 */
export function LandingPage() {
  return (
    <div className="flex flex-col bg-white">
      <section className="border-b border-slate-200 bg-surface-canvas py-16 sm:py-24">
        <Container>
          <div className="mx-auto max-w-3xl text-center">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
              Accessible telehealth with{' '}
              <span className="text-blue-600">Indian Sign Language</span>
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-600">
              Real-time video consultations connecting patients and clinicians through live ISL captions, speech transcription, and digital clinical workflows.
            </p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <ButtonLink
                to="/login?role=patient"
                variant="secondary"
                size="lg"
                leftIcon={<User className="h-5 w-5" aria-hidden="true" />}
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
              >
                Patient Login
              </ButtonLink>
              <ButtonLink
                to="/login?role=doctor"
                variant="outline"
                size="lg"
                leftIcon={<Stethoscope className="h-5 w-5 text-blue-700" aria-hidden="true" />}
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
              >
                Doctor Login
              </ButtonLink>
            </div>
          </div>
        </Container>
      </section>

      <section className="bg-white py-16">
        <Container>
          <div className="grid gap-6 md:grid-cols-3">
            {coreCapabilities.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-2xl border border-slate-200 bg-white p-6 transition hover:border-blue-200 hover:bg-blue-50/30"
                >
                  <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="text-base font-semibold text-slate-900">{item.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.description}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-6 rounded-2xl border border-blue-100 bg-blue-50/60 px-6 py-4 text-xs font-medium text-slate-700">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Role-verified authentication
            </span>
            <span className="inline-flex items-center gap-2">
              <Video className="h-4 w-4 text-blue-600" aria-hidden="true" />
              WebRTC DTLS-SRTP media encryption
            </span>
            <span className="inline-flex items-center gap-2">
              <FileText className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Patient confirmation before clinical records
            </span>
          </div>
        </Container>
      </section>
    </div>
  );
}
