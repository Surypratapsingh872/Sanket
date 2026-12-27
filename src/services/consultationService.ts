import { supabase } from '../lib/supabase';
import type { ConsultationSummary } from '../types';

function readOptionalString(
  record: Record<string, unknown>,
  key: string
): string | null {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value : null;
}

/**
 * Fetches consultations visible to the authenticated user under Supabase RLS.
 * Uses wildcard selection so no unverified column names are assumed in the query.
 */
export async function fetchVisibleConsultations(
  patientId?: string
): Promise<ConsultationSummary[]> {
  const { data, error } = await supabase
    .from('consultations')
    .select('*')
    .limit(10);

  if (error) {
    throw new Error(`Unable to retrieve consultations (${error.message}).`);
  }

  const rows = (data ?? []) as Array<Record<string, unknown>>;

  const filtered = patientId
    ? rows.filter((row) => {
        // If patient_id is present on the row, scope client display cleanly; otherwise rely on RLS.
        if (typeof row.patient_id === 'string') {
          return row.patient_id === patientId;
        }
        return true;
      })
    : rows;

  return filtered.map((row, index) => ({
    id: readOptionalString(row, 'id') ?? `row-${index + 1}`,
    status: readOptionalString(row, 'status'),
    createdAt: readOptionalString(row, 'created_at'),
    raw: row,
  }));
}
