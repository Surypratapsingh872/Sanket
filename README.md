# Sanket — Real-Time ISL Telehealth Bridge

### Building the technical foundation for accessible healthcare communication through real-time computer vision.

<p align="center">
  <img src="https://img.shields.io/badge/Project-MED--04-blue?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Frontend-React%20%2B%20TypeScript-61DAFB?style=for-the-badge&logo=react&logoColor=black" />
  <img src="https://img.shields.io/badge/Backend-FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white" />
  <img src="https://img.shields.io/badge/Computer%20Vision-MediaPipe-orange?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Runtime-CPU%20Optimized-success?style=for-the-badge" />
</p>

<p align="center">
  <b>GitHub Repository:</b>
  <a href="https://github.com/Surypratapsingh872/Sanket">Surypratapsingh872/Sanket</a>
</p>

---

## 1. Overview

**Sanket** is a computer-vision-based healthcare accessibility project developed under the MED-04 problem statement: *ISL Telehealth Bridge*.

The project focuses on building a real-time webcam-to-landmark processing pipeline that can serve as the foundation for communication between deaf or hard-of-hearing patients and healthcare professionals.

Traditional telehealth platforms primarily depend on spoken communication, which can create communication barriers for people who use Indian Sign Language (ISL).

Sanket explores how real-time computer vision, facial landmarks, body pose estimation, hand tracking and efficient data streaming can help build more accessible healthcare communication systems.

The current implementation focuses on reliable and low-latency landmark extraction. An ISL recognition and translation model is not yet integrated.

## 2. Problem Statement

Communication is a critical part of healthcare.

However, deaf and speech-impaired patients may experience difficulties when communicating symptoms, discomfort and other health-related information during remote consultations.

Some common challenges include:

- Communication barriers during online medical consultations.
- Dependence on interpreters or third-party assistance.
- Difficulty capturing hand movements and facial expressions through conventional telehealth interfaces.
- Processing delays during real-time webcam communication.
- Limited accessibility in technology designed primarily around spoken communication.

### Our Approach

Sanket develops a real-time computer vision pipeline that captures webcam frames, extracts important human landmarks and streams structured information to the application.

This creates a technical foundation for future ISL recognition and translation systems.

## 3. Why We Developed Sanket

We developed Sanket to explore how technology can make digital healthcare more inclusive.

Our primary objectives are:

- Build a webcam-based real-time computer vision system.
- Extract hand, face and body landmarks.
- Process incoming video frames efficiently.
- Reduce unnecessary CPU computation.
- Minimize streaming latency.
- Maintain ordered frame processing.
- Create an extensible foundation for future ISL recognition models.

## 4. Current Implemented Features

### 4.1 Real-Time Webcam Integration

- Captures live webcam input through the browser.
- Displays the camera preview independently of landmark inference.
- Supports continuous frame transmission to the backend.
- Uses configurable capture resolution.

### 4.2 Human Landmark Extraction

Powered by MediaPipe Holistic.

The current pipeline extracts:

| Landmark Category | Landmark Count |
|---|---:|
| Pose landmarks | 33 |
| Face landmarks | 468 |
| Left-hand landmarks | Up to 21 |
| Right-hand landmarks | Up to 21 |

These landmarks provide structured information about body position, facial geometry and hand movement.

### 4.3 Real-Time WebSocket Communication

- Establishes persistent WebSocket communication between frontend and backend.
- Supports binary JPEG frame transmission.
- Supports compact MLF1 binary frame packets.
- Retains compatibility with JSON text-based frame messages.
- Maintains frame sequence and client timestamp information.

### 4.4 CPU-Optimized Processing

The backend uses several optimization techniques:

- MediaPipe model complexity set to 0 by default.
- Smart wrist-gated hand fallback.
- Pre-warmed MediaPipe sessions.
- Dedicated inference worker threads.
- Bounded latest-frame queue.
- Compact JSON serialization.
- Reduced unnecessary frame processing.

### 4.5 Adaptive Frame Scheduling

The frontend uses an adaptive frame scheduler instead of relying on a fixed polling interval.

This helps:

- Avoid unnecessary frame accumulation.
- Reduce stale-frame processing.
- Maintain a responsive camera preview.
- Adapt frame capture to backend processing speed.

### 4.6 Live Performance Monitoring

The application includes landmark-stream telemetry.

Available metrics include:

- Frame sequence.
- Decode time.
- Inference time.
- Queue waiting time.
- Dropped frames.
- Transport mode.
- Capture resolution.

### 4.7 Backend Health Information

The backend exposes health information through its FastAPI health response, including configured model complexity and binary-frame support.

---

## 5. System Architecture

```text
                  PATIENT
                     |
                     |
              Webcam / Camera
                     |
                     |
             React Frontend
                     |
                     |
          Frame Capture Scheduler
                     |
                     |
             JPEG Encoding
                     |
                     |
          Binary WebSocket Stream
                     |
                     |
              FastAPI Backend
                     |
                     |
             Frame Decoding
                     |
                     |
           OpenCV Color Conversion
                     |
                     |
             MediaPipe Holistic
                     |
          +----------+----------+
          |          |          |
          |          |          |
         Pose       Face       Hands
          |          |          |
         33         468       21 + 21
          |          |          |
          +----------+----------+
                     |
                     |
             Structured JSON
                     |
                     |
             Frontend Telemetry
                     |
                     |
           Landmark Status Panel
```

### Processing Flow

1. The patient provides webcam input.
2. The frontend captures a video frame.
3. The frame is converted into JPEG data.
4. The frontend transmits the frame using WebSocket.
5. FastAPI receives and decodes the frame.
6. MediaPipe Holistic processes the image.
7. Pose, face and hand landmarks are extracted.
8. The backend serializes the landmark information.
9. The frontend receives the response.
10. The application updates its landmark-stream monitoring interface.

---

## 6. Technology Stack

| Category | Technology | Purpose |
|---|---|---|
| Frontend | React 19 | Component-based user interface |
| Language | TypeScript | Type-safe frontend development |
| Build Tool | Vite | Development and production builds |
| Styling | Tailwind CSS | Responsive interface styling |
| Routing | React Router | Frontend navigation |
| Data Fetching | TanStack Query | Server-state management |
| Backend | Python | Backend development |
| API Framework | FastAPI | API and WebSocket services |
| ASGI Server | Uvicorn | Backend server execution |
| Computer Vision | MediaPipe Holistic | Pose, face and hand landmarks |
| Image Processing | OpenCV | Image decoding and color conversion |
| Numerical Processing | NumPy | Numerical operations |
| Communication | WebSockets | Real-time frame transmission |
| Database / Client Layer | Supabase | Supabase integration dependency and project infrastructure |
| Testing | Pytest | Backend testing |
| Frontend Testing | Vitest | Frontend test tooling |
| Code Quality | ESLint | Code quality checks |

---

## 7. Performance Optimization

A major engineering focus of Sanket is making real-time computer vision processing efficient on CPU-only hardware.

Instead of depending on GPU acceleration, the implementation optimizes the existing FastAPI and MediaPipe pipeline.

### Benchmark Results

Recorded measurements on a CPU-only test environment:

| Scenario | Before | After |
|---|---:|---:|
| Two-hand processing FPS | 6.38 | 20.76 |
| One-hand processing FPS | 4.91–5.05 | 20.35 |
| Two-hand mean RTT | 100.70 ms | 48.17 ms |
| One-hand mean RTT | 149.81–154.85 ms | 49.14 ms |

### Key Improvements

- Approximately 3.25× higher two-hand throughput.
- Approximately 4× higher one-hand throughput.
- 52% lower mean RTT in the two-hand benchmark.
- 67–68% lower mean RTT in the one-hand benchmark.
- Binary JPEG transport reduces frame payload size.
- Pre-warming reduces cold WebSocket connection delays.
- Latest-frame queue prevents stale-frame backlog.

**Important:** These measurements describe webcam frame processing and landmark extraction. They are not ISL translation latency measurements.

For complete benchmark details, see:

- `BENCHMARK_RESULTS.md`
- `IMPLEMENTATION_REPORT.md`
- `PROJECT_PERFORMANCE_AUDIT.md`

---

## 8. Project Structure

```text
Sanket/
│
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── schemas.py
│   │   └── landmark_extractor.py
│   │
│   ├── benchmarks/
│   └── tests/
│
├── docs/
│
├── public/
│
├── scripts/
│
├── src/
│   ├── components/
│   ├── hooks/
│   ├── types/
│   └── ...
│
├── supabase/
│
├── .env.example
├── .gitignore
├── BENCHMARK_RESULTS.md
├── IMPLEMENTATION_REPORT.md
├── PROJECT_PERFORMANCE_AUDIT.md
├── package.json
├── tsconfig.json
├── vite.config.ts
└── README.md
```

*The structure above highlights the major project directories and important implementation files.*

---

## 9. Installation and Setup

### Prerequisites

Install the following:

- Node.js and npm
- Python 3.12.5
- Git
- A working webcam

### Step 1: Clone the Repository

```bash
git clone https://github.com/Surypratapsingh872/Sanket.git

cd Sanket
```

### Step 2: Install Frontend Dependencies

```bash
npm install
```

### Step 3: Configure Environment Variables

Create your local environment configuration using the provided example files.

Frontend configuration:

```bash
cp .env.example .env
```

Backend configuration:

```bash
cd backend
cp .env.example .env
```

On Windows, you can also create these files manually.

Add the actual values required by your local configuration. Never commit real secrets or API keys.

### Step 4: Install Backend Dependencies

```bash
cd backend

python -m venv .venv
```

Activate the environment on Windows:

```powershell
.venv\Scripts\activate
```

Install the backend dependencies:

```bash
pip install -r requirements.txt
```

### Step 5: Start the Backend

From the backend directory:

```bash
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### Step 6: Start the Frontend

Open another terminal in the project root:

```bash
npm run dev
```

Open the local URL displayed by Vite in your browser.

---

## 10. Testing and Verification

### Backend Tests

From the backend directory:

```bash
pytest -v
```

### Frontend Lint

From the project root:

```bash
npm run lint
```

### Frontend Production Build

```bash
npm run build
```

### Verification Status

The recorded implementation report documents:

- 33 backend tests passed.
- Frontend lint passed.
- TypeScript production build passed.
- Vite production build passed.

---

## 11. Current Limitations and Future Scope

Sanket is designed as an extensible foundation. The following capabilities are future development goals and should not be considered implemented features yet.

| Capability | Current Status |
|---|---|
| Webcam capture | Implemented |
| Real-time landmark extraction | Implemented |
| Hand and pose tracking | Implemented |
| Facial landmark extraction | Implemented |
| WebSocket frame streaming | Implemented |
| CPU performance optimization | Implemented |
| ISL sign recognition | Not integrated yet |
| ISL-to-text translation | Future development |
| Clinical language translation | Future development |
| Doctor speech-to-text | Future development |
| Text-to-sign avatar | Future development |
| Complete two-way ISL communication | Future development |

### Planned Improvements

1. Integrate a trained Indian Sign Language recognition model.
2. Develop gesture-sequence recognition.
3. Convert recognized signs into meaningful text.
4. Explore clinical vocabulary and healthcare-specific translation.
5. Add doctor-side speech-to-text functionality.
6. Explore text-to-sign avatar generation.
7. Improve accessibility and multilingual support.
8. Extend real-time telehealth workflows.

---

## 12. Privacy and Responsible Development

Healthcare-related applications require careful handling of user information.

Important development considerations include:

- Avoid storing webcam frames without explicit consent.
- Protect patient-related information.
- Secure communication between frontend and backend.
- Keep credentials and API keys outside version control.
- Apply authentication and authorization before production deployment.
- Validate all incoming data.
- Follow applicable privacy and healthcare data requirements.

Sanket is a development project and is not currently presented as a certified medical device or a production-ready clinical communication system.

---

## 13. Project Impact

Sanket explores how real-time computer vision can contribute to accessible digital healthcare.

Its technical foundation focuses on:

- Reducing communication technology barriers.
- Supporting future ISL-based healthcare interfaces.
- Enabling efficient webcam-based landmark processing.
- Building a foundation for low-latency gesture recognition.
- Making computer vision processing more practical on CPU-only systems.

Our long-term vision is to make digital healthcare communication more inclusive and accessible.

---

## 14. Contributing

Contributions, suggestions and technical improvements are welcome.

1. Fork the repository.
2. Create a feature branch.
3. Implement your changes.
4. Test your implementation.
5. Submit a pull request.

---

## 15. Acknowledgements

- Google MediaPipe
- FastAPI
- React
- OpenCV
- Python open-source community

---

## 16. License

A license has not yet been specified for this repository. Please check the repository for licensing updates before reusing or redistributing the project.

---

<p align="center">
  <b>Sanket — Building the Foundation for More Accessible Healthcare Communication.</b>
  <br/>
  <br/>
  Made with purpose for healthcare accessibility.
</p>
