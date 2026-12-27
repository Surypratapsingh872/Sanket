# SanketCare / MED-04 Versioned Prescription Workflow

## 1. End-to-End Lifecycle
Implemented in `backend/app/routers/prescriptions.py`, `backend/app/models.py` (`Prescription`, `PrescriptionVersion`), `src/components/doctor/DoctorPrescriptionsPanel.tsx`, and `src/components/patient/PatientPrescriptionsPanel.tsx`.

```
Patient Query / Consultation
        │
        ▼ POST /api/prescriptions/ai-draft  [Doctor Only]
Prescription (status = "draft") + PrescriptionVersion v1 ("ai_draft")
  • Unpublished & strictly hidden from Patient Portal (403 on download/versions)
  • Flags missing allergies, DOB/age, weight explicitly instead of inventing doses
  • Cannot be published with placeholder text ("VERIFY DOSE" -> HTTP 400)
        │
        ├──► PUT /api/prescriptions/{id}      ──► PrescriptionVersion vN ("doctor_edited")
        ├──► POST /api/prescriptions/{id}/reject  ──► status="rejected" + "doctor_rejected"
        └──► POST /api/prescriptions/{id}/publish ──► status="published" + "doctor_published"
                                                        │
                                                        ▼
                                            Notification sent to Patient
                                            Visible in Patient Portal
                                            Printable HTML / Save PDF (/download)
```

## 2. Audit & Immutability Guarantees
- Original AI draft snapshot is preserved permanently in `prescription_versions` (`version_number=1`, `version_type="ai_draft"`).
- Every doctor edit, approval/publish, or rejection appends an immutable version snapshot with `actor_id`, `actor_role`, and UTC timestamp.
- Direct doctor prescriptions (`POST /api/prescriptions`) also log `version_type="doctor_issued"`.

## 3. Access Control
- Patients only see prescriptions whose status is `issued` or `published` (`PATIENT_VISIBLE_STATUSES`).
- Unpublished `draft` and `rejected` records return `HTTP 403` to patients on `/download` and `/versions`.
- Only the authoring treating doctor can edit, publish, or reject their prescription.
