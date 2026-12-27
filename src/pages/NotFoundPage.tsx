import { ArrowLeft } from 'lucide-react';
import { ButtonLink, Card, Container } from '../components/ui';

/**
 * Accessible 404 fallback page.
 */
export function NotFoundPage() {
  return (
    <Container className="py-16 sm:py-24">
      <div className="mx-auto max-w-lg text-center">
        <Card padding="lg">
          <p className="font-mono text-sm font-semibold text-teal-700">404</p>
          <h1 className="mt-2 text-2xl font-bold text-navy-900">
            Page not found
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            The requested SanketCare page could not be found. Return to the home
            page to continue.
          </p>
          <div className="mt-6 flex justify-center">
            <ButtonLink
              to="/"
              variant="primary"
              size="md"
              leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
            >
              Return Home
            </ButtonLink>
          </div>
        </Card>
      </div>
    </Container>
  );
}
