# RERF Examination Workspace

Regent Education and Research Foundation · AI-based online examination system

A responsive examination workspace built with Django, MongoDB, HTML, CSS and JavaScript. It includes separate student and staff workspaces, exam authoring, automatic MCQ scoring, classroom analytics and browser-based webcam proctoring.

## Run locally

### Requirements

- Python 3.10 or newer
- Docker Desktop for the included local MongoDB option, MongoDB Community Server, or a MongoDB Atlas connection string
- A modern browser with camera permission for proctored exams

### Setup (Windows PowerShell)

For a one-click Windows start, double-click `start_aiboes.bat`. It creates `.env` and the virtual environment as needed, starts the included MongoDB container when Docker is installed, installs Python dependencies on first run, and launches the app. Keep its window open while using the RERF examination workspace.

For a manual setup:

```powershell
cd C:\path\to\AIBOES
docker compose up -d
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
py manage.py runserver
```

For MongoDB Atlas or another server, set `MONGODB_URI` in `.env` (the app also accepts the older `MONGO_URI` name). The first API request creates the MongoDB indexes. Django's signed browser cookie carries a random session identifier; a MongoDB `auth_sessions` record lets the server revoke that session at logout and expire it. No relational application data or migrations are used. The one-click launcher persists a local signing key; for manual local setup, set a random `SECRET_KEY` in `.env` to keep sessions valid across server restarts.

### Split MongoDB databases

The app can keep authentication and examination records in separate databases on the same MongoDB cluster. Set `MONGO_IDENTITY_DB_NAME` for `users`, `auth_sessions`, and `password_resets`; set `MONGO_ACADEMIC_DB_NAME` for `exams`, `exam_sessions`, `submissions`, and `alerts`. If either setting is blank, it falls back to `MONGO_DB_NAME`, so an existing single-database setup continues working. Both destinations use the same `MONGODB_URI` and MongoDB credentials.

To split an existing database, first take an Atlas backup and pause application writes for the migration and cutover. Preview the collection counts, then copy and verify the records:

```powershell
py manage.py split_mongodb_database --identity-db aibo_identity --academic-db aibo_academic
py manage.py split_mongodb_database --identity-db aibo_identity --academic-db aibo_academic --apply
```

The command reads from `MONGO_DB_NAME` by default, refuses unknown source collections or unrelated destination collections, preserves document `_id` values, verifies the copies, and creates the app indexes. It does not delete or modify the source database. After verification, set `MONGO_IDENTITY_DB_NAME=aibo_identity` and `MONGO_ACADEMIC_DB_NAME=aibo_academic` in every deployment environment and restart/redeploy the app before resuming writes. Keep the source database until the split has been reviewed. For a fresh installation, set the two destination variables directly; no copy command is needed.

Password-reset emails use EmailJS when its four settings are present: `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, and `EMAILJS_PRIVATE_KEY`. The EmailJS API/public key belongs in `EMAILJS_PUBLIC_KEY`. The backend sends the recipient as `to_email` and `email`, the 6-digit code as `otp`, and its lifetime as `expiry` and `expires_in_minutes`; configure the EmailJS template's **To Email** field as `{{to_email}}` (or `{{email}}`) and use `{{otp}}` and `{{expiry}}` in its body. The code expires after 10 minutes, is single-use, and allows five guesses. Enable Hybrid or Server-side API access in EmailJS when private-key authentication is required. Keep the private key in server-side environment variables; never put it in `static/` or other browser code. If EmailJS is not configured, the app keeps the existing SMTP backend (console email locally when SMTP is not configured). Set `PUBLIC_BASE_URL` when the public site URL differs from the request host. Set `SUPPORT_WHATSAPP_URL` (a full `wa.me` URL or international number), `SUPPORT_FACEBOOK_URL`, and `SUPPORT_INSTAGRAM_URL` to the school's support destinations to show them on the public pages.

New passwords must include at least one punctuation mark or symbol (for example `!@#$%`). They must be at least 8 characters for students and faculty or 12 characters for administrators, with a 256-character maximum. Sign-up asks users to confirm their password before creating an account.

The first application API request creates the MongoDB indexes. Create the first administrator from a terminal with `py manage.py create_initial_admin`; the command prompts for a unique name, email and password and does not use a shared demo credential. On a database used by an older RERF version, the first API request suspends only the two original seeded demo accounts and replaces their passwords; no exam, submission, alert, or other user records are deleted. Restore an existing administrator with `py manage.py rotate_admin_password --email <admin-email>`, which prompts for a new password and reactivates that account. Existing exam and student records are kept.

Open <http://127.0.0.1:8000>.

## Deploy on Vercel

`vercel.json` pins the `"django"` framework preset without custom `builds`, routing, or build overrides. Vercel detects this Django project from `manage.py`, uses `config.wsgi.application` (also exposed as `app`), and collects the files under `static/` into the Vercel CDN because `STATIC_ROOT` is configured. The project pins Python 3.12 in `.python-version` and includes `pymongo[srv]` for MongoDB Atlas `mongodb+srv://` connections. You can import the Git repository in Vercel or deploy from this folder with the Vercel CLI (`vercel --prod`).

Before the first deployment, add these project environment variables in Vercel for Production (and Preview if you use preview deployments):

| Variable | Value |
| --- | --- |
| `DEBUG` | `False` |
| `SECRET_KEY` | A unique random Django secret (at least 32 characters; `DJANGO_SECRET_KEY` is also accepted); do not commit it |
| `MONGODB_URI` | The MongoDB Atlas connection string (`mongodb+srv://...`) |
| `MONGO_IDENTITY_DB_NAME` | `aibo_identity` after the identity collections are copied there |
| `MONGO_ACADEMIC_DB_NAME` | `aibo_academic` after the exam/result collections are copied there |
| `REDIS_URL` | Optional shared Redis-compatible URL (`KV_URL` also accepted); with a remote `MONGODB_URI`, Redis connection failures fall back to the shared MongoDB TTL cache (`rate_limits`) |
| `PUBLIC_BASE_URL` | Your production URL, for example `https://your-project.vercel.app` |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD` | Your SMTP provider settings for password-reset emails |
| `DEFAULT_FROM_EMAIL` | The verified sender address for reset emails |
| `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID` | EmailJS service and password-reset OTP template identifiers |
| `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY` | EmailJS account keys used by the server-side password-reset sender; keep the private key secret |
| `PASSWORD_RESET_TIMEOUT` | Reset-code lifetime in seconds (600 by default) |

Generate the Django key locally with `py -c "import secrets; print(secrets.token_urlsafe(64))"`. Add the output as `SECRET_KEY` (or `DJANGO_SECRET_KEY`) under Vercel Project Settings > Environment Variables, select Production and Preview as needed, and redeploy. The build-time settings probe may use a temporary key to collect static files, but the running application requires this stable environment value for signed sessions and CSRF protection. Never put the key in `vercel.json` or commit it to the repository.

Keep `MONGO_IDENTITY_DB_NAME` and `MONGO_ACADEMIC_DB_NAME` unset or set both to `aibo_es` until the Atlas copy has completed; setting them to the new names before copying would point the app at empty databases. Follow the split migration steps above, then configure both names in Vercel. In MongoDB Atlas **Network Access**, allow Vercel serverless connections (for example `0.0.0.0/0` unless using static egress IPs). Set `EMAIL_USE_TLS` or `EMAIL_USE_SSL` to match your provider. Add `ALLOWED_HOSTS` with your exact hostnames if you do not enable Vercel system environment variables; when enabled, the app adds Vercel's deployment, branch, and production hostnames (plus `PUBLIC_BASE_URL` and matching `CSRF_TRUSTED_ORIGINS`) automatically. Do not set `ALLOWED_HOSTS=*`.

The local `.env` and SQLite file are excluded from Vercel uploads. Environment variable changes only affect new deployments, so redeploy after changing them. Preview deployments should use separate non-production database names and credentials to avoid preview traffic changing production exam data. Vercel's current Django deployment, static-file, and environment-variable behavior is documented in the [Django deployment guide](https://vercel.com/docs/frameworks/full-stack/django) and [environment variable guide](https://vercel.com/docs/environment-variables).

## Included modules

- **Student workspace:** self-service registration and sign-in, available examinations, timed exam sessions, results, progress charts and a next-score trend estimate.
- **Staff workspace:** visual question builder, exam edit/delete, student and faculty profile management with suspend/reactivate controls, and result add/edit/delete with score-change history.
- Examinations can have an optional expiry date and time. The server withholds questions until the scheduled start, enforces expiry, and checks elapsed duration at submission. Attempts begun within the valid schedule can be resumed.
- **Browser proctoring:** full-screen mode is enabled where the browser supports it; copy, cut, paste, context-menu and print actions are blocked in the exam page. Webcam access and MediaPipe face-presence/multiple-face checks run in the student's browser. Background-tab, full-screen exit, camera-stop, clipboard and face alerts are checked against the student's active exam session and rate-limited by event type on the server. Video stays on the student's device; only event type and timestamp are sent to the server. These browser controls are advisory and can be bypassed; they do not provide high-assurance identity verification or prove that a student followed every rule.
- **Automatic evaluation:** server-side MCQ scoring, weighted questions, attempt summaries and per-question answer accuracy reports. Staff may also enter a manually recorded score.
- **Advanced assessment controls:** administrators can set workspace defaults for exam duration and question points, control student self-registration, and choose the proctoring warning threshold. Faculty can optionally shuffle question and answer-choice order per attempt; each student's order stays stable when they resume, while scoring and question analytics keep the original answer mapping.
- **Sign-in protection:** twenty failed attempts for the same email and client IP trigger a 15-minute pause. Public registration is limited to ten requests per client IP per hour. Production uses `REDIS_URL` when set, and switches to a shared MongoDB TTL cache (`rate_limits`) if Redis cannot connect, so limits continue across worker processes.
- **Role-based security center:** students and faculty can review recent sign-ins and end their other sessions. Administrators can review the latest 200 workspace sessions, end a single session, or revoke all sessions for an account. Sign-ins, password changes, resets, account access changes and proctoring review actions are recorded in a security activity log.

Create questions in the examination form by entering the prompt, adding answer choices and selecting the correct choice. JSON editing is not required.

The next-score estimate is a lightweight linear trend over a student's submitted scores. It is shown as an estimate and needs at least two attempts. The MediaPipe model files load from a CDN when the student starts a proctored exam; camera access requires localhost or HTTPS and user permission.

## MongoDB collections

- `users` — student, faculty and administrator profiles with Django password hashes
- `exams` — schedules, duration and answer keys
- `submissions` — selected answers, score, timing and alert count
- `alerts` — proctoring event type, exam, student and timestamp
- `auth_sessions` — revocable authenticated-session identifiers and expiry times
- `workspace_settings` — administrator-controlled enrollment, exam defaults and proctoring rules
- `security_events` — sign-ins, password updates/resets, account access changes, proctoring review actions and session revocations, without recording passwords or client IP addresses

## Main API routes

- `POST /api/auth/login/`, `POST /api/auth/register/`, `POST /api/auth/logout/`
- `GET/PUT /api/workspace-settings/` (staff can view settings; administrators can update them)
- `GET/POST /api/exams/`, `GET/PUT/DELETE /api/exams/<id>/`, `POST /api/exams/<id>/submit/`
- `GET/POST /api/students/`, `PATCH/DELETE /api/students/<id>/`
- `GET/POST /api/faculty/`, `PATCH/DELETE /api/faculty/<id>/`
- `GET/POST /api/results/`, `PATCH/DELETE /api/results/<id>/`, `GET /api/analytics/`, `GET /api/performance/`
- `GET/POST/DELETE /api/proctor/alerts/`
- `GET/POST /api/security/` (users can review their own sessions; administrators can review workspace sessions and revoke account access)

Before a public deployment, set a unique `SECRET_KEY`, `DEBUG=False`, `ALLOWED_HOSTS`, and `REDIS_URL`, then use HTTPS. Secure session and CSRF cookies are enabled automatically when `DEBUG=False`. MongoDB stays bound to localhost in the included Compose setup; configure database authentication and network access separately for a remote database. Follow your institution's policy for examination integrity and student data.

During an examination, face absence, multiple-face detection, a stopped camera, leaving the exam tab or full-screen mode, and blocked clipboard or print actions can trigger an audible and on-screen warning. The configured warning threshold suspends the attempt; faculty can review and re-enable it from Proctoring activity. The student’s answer draft is preserved for review and continuation.

Students can update their profile and change their password from the account menu. Staff dashboards include shortcuts for exam creation, student management, result review, and suspended-attempt review.

The Administration navigation option is displayed only for accounts with the administrator role. It summarizes workspace access, suspended attempts, login protection, and privileged management shortcuts.

Existing administrators can create additional administrator accounts from the Administration page. The server verifies the requester’s administrator role, and each new account is created with its own password.

Administrators can also edit, suspend, reactivate, or remove other administrator accounts from the Faculty page. An administrator cannot change their own access there, and the last active administrator cannot be suspended or removed.

The administrator **Settings** page controls student self-registration, the default duration and points used by the examination builder, and the number of proctoring warnings before an attempt is suspended. Examination authors can separately enable question-order and answer-choice shuffling in the assessment builder. The server stores a stable randomized layout for each attempt so refreshes and resumes preserve question order and automatic scoring remains correct.
