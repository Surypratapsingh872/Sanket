# SanketCare Frontend Design System

- **Brand:** **SanketCare** — *Connecting Healthcare Through Sign Language*
- **Typography:** `Plus Jakarta Sans` (headings/UI hierarchy) & `Inter` (readable clinical body copy, loaded in `index.html`).
- **Color Palette (Healthcare SaaS):**
  - Primary Authority: Deep Navy (`bg-navy-900`, `text-navy-900`)
  - Clinical Accent / Action: Teal (`bg-teal-600`, `text-teal-700`, `border-teal-200`)
  - Live / Online / Instant Call: Emerald (`bg-emerald-600`, `bg-emerald-100`)
  - Demo / Caution / Pending: Amber (`bg-amber-100`, `text-amber-900`)
  - Error / Urgent / Red Flag: Rose (`bg-rose-50`, `text-rose-700`)
  - Neutral Surface: Soft Canvas (`bg-surface-50` / `bg-white`)
- **Reusable Primitives (`src/components/ui/`):** `Alert`, `Badge` (`navy | teal | success | warning | error | neutral`), `Button`, `ButtonLink`, `Card`, `Container`, `EmptyState`, `Spinner`, `StatusIndicator`.
- **Key UX Safeguards:**
  - Doctor Portal keeps **`Video Consultations & Calls`** directly visible in primary top navigation with live `(N Incoming)` / `(N Active)` badges.
  - Patient Portal cleanly separates **Instant Consultations (`CALL NOW`)** and **Scheduled Consultations** inside `ConsultationSessionPanel`.
  - All demo accounts carry explicit **`DEMO / TEST DOCTOR`** badges; hackathon instant booking carries **`DEMO INSTANT MODE`**.
  - All date/time schedules render in **`Asia/Kolkata` (IST)** while storing UTC.
