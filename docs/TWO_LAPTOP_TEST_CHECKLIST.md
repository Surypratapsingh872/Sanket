# SanketCare — Two-Laptop Physical Test Checklist

> Automated two-browser Chromium E2E (`task-3009`) **passed** on Laptop A. Use this checklist when executing the **physical** Laptop A ↔ Laptop B test (currently **`NOT TESTED`**).

- [ ] Laptop A runs backend (`0.0.0.0:8000`) and frontend (`0.0.0.0:5173`) via `scripts\start_all.ps1`
- [ ] `https://<tunnel>` (or flagged LAN URL) opens cleanly on Laptop B and `/health/ready` reports `ready`
- [ ] All 3 demo doctors show **`OFFLINE`** initially before login
- [ ] Laptop B logs in as **Demo Doctor 1 (`General Physician`)** → status changes to **`ONLINE`**
- [ ] Laptop A (Patient) sees Demo Doctor 1 **`ONLINE`** with **`DEMO / TEST DOCTOR`** badge and enabled **`CALL NOW`**
- [ ] Demo Doctors 2 & 3 remain **`OFFLINE`** with **`CALL NOW`** disabled
- [ ] Patient clicks **`CALL NOW`** → enters `/consultation/{id}` waiting room immediately (no appointment required)
- [ ] Laptop B receives **`Incoming Calls`** badge & banner **without refreshing**
- [ ] Laptop B clicks **`Accept & Join Call`** → both laptops enter the same consultation room
- [ ] Both laptops allow camera + microphone and show **`Connected (DTLS-SRTP)`** with **`1V/1A`** remote video/audio
- [ ] Test **Mute/Unmute**, **Camera On/Off**, and **Reconnect Peer**
- [ ] Test Patient ISL signing draft → confirm message → Doctor sees confirmed text
- [ ] Test Doctor speech/text reply → Patient receives readable captions + optional TTS / honest avatar fallback
- [ ] Click **End Consultation** → verify session persists as `ended` with `started_at` and `ended_at`
- [ ] Sign Out on Laptop B → verify Laptop A sees Demo Doctor 1 return to **`OFFLINE`** immediately
- [ ] Record cross-network result (`STUN Only` vs `TURN Relay Ready`)
