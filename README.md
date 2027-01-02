# Alpha Investigation System

Alpha is a bilingual (Arabic and English) application for managing investigation cases and reviewing AI-assisted analysis. Users can organize case details, work with supporting files, chat about case information, and view incident locations on a map.

The React interface runs on port `8601` by default and also listens on port `8061` for existing Dev Tunnel links. It communicates with a FastAPI backend. The backend stores case data and attachments in SQLite and sends analysis requests to an n8n workflow. n8n uses PostgreSQL for its workflows and execution data. The former Streamlit interface has been removed.

The interface and generated analysis are available in Arabic and English. The About page includes developer information and contact links.

## Architecture

```text
Browser :8601 or :8061 -> React + nginx -> FastAPI :8000 -> n8n :5678 -> language / vision model
                                     |
                                SQLite + attachments

n8n -> PostgreSQL
```

- **Web:** React application served by nginx on port `8601` by default (also `8061`); nginx forwards `/api` requests to FastAPI.
- **API:** FastAPI service that uses the shared analysis, chat, and attachment modules in `app/`.
- **n8n:** Runs the workflow in `n8n/workflows/alpha-analysis.json`. The workflow is imported and published automatically at startup.
- **PostgreSQL:** Stores n8n workflows and execution data.
- **SQLite:** Stores investigation cases, messages, reports, and attachment metadata.
- **Privacy:** Google and Facebook identities each get a private workspace. The session
  cookie is HttpOnly; cases, chat, and uploaded files are isolated between accounts.
  Signing in again with the same provider identity returns to the same workspace. Google
  and Facebook identities are not automatically linked, even if they use the same email.

## Requirements

- Docker Desktop, or Docker Engine with Docker Compose v2.20 or later.
- An API key for an OpenAI-compatible provider (such as OpenAI, Gemini, Anthropic, Groq, or OpenRouter), or a locally running Ollama instance.

## Quick start

### 1. Clone the repository

```bash
git clone https://github.com/3bdallah2004/AlphaSystem.git
cd AlphaSystem
```

### 2. Configure the environment

```bash
cp .env.example .env
```

On Windows, use `copy .env.example .env`. Set `LLM_API_KEY` and choose a private value for `POSTGRES_PASSWORD` in `.env`.

### 3. Start the application

| Platform | Command |
|---|---|
| Windows | Run `run_alpha.bat` |
| macOS / Linux | `bash run_alpha.sh` |
| Any platform | `docker compose up -d --build --wait --remove-orphans` |

The startup scripts check Docker, create `.env` from `.env.example` if needed, wait for the services to become healthy, and open the website.

Open **http://localhost:8601**.

### Stop the application

```bash
docker compose down       # Stop containers and preserve data
docker compose down -v    # WARNING: also delete case and n8n data volumes
```

## Public deployment on a VPS

The production Compose overlay adds Caddy in front of the existing web container. Caddy
automatically obtains and renews an HTTPS certificate for your domain. The API, n8n, and
PostgreSQL are not exposed directly to the internet.

1. Point your domain's DNS `A` record to the VPS public IPv4 address. If using IPv6, configure
   an `AAAA` record only when the VPS is reachable over IPv6.
2. Install Docker Engine and the Docker Compose plugin on the VPS. Allow inbound TCP ports
   `80` and `443` in the VPS firewall and hosting-provider firewall. UDP `443` is optional
   (for HTTP/3).
3. Clone this repository on the VPS, then create `.env` from `.env.example`.
4. In `.env`, set `DOMAIN` to the DNS name and `ALPHA_PUBLIC_URL` to `https://` followed by
   that domain (for example, `https://alpha.example.com`). Replace `POSTGRES_PASSWORD` with
   a strong unique password, set `LLM_API_KEY`, and set `ALPHA_WEBHOOK_TOKEN` to a long random
   secret. Keep `.env` private and do not commit it. For example, generate a token on the VPS
   with `openssl rand -hex 32`.
5. To enable social sign-in, set the Google and/or Facebook credentials as described in
   [Google and Facebook sign-in](#google-and-facebook-sign-in) and register the matching
   HTTPS callback URI with that provider.
6. Start the production stack:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait
   ```

7. Open `https://your-domain.example`. Check service logs with:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f caddy web api n8n
   ```

The named Docker volumes preserve app data, attachments, n8n data, PostgreSQL data, and TLS
certificates across container rebuilds. Back them up regularly; do not use `docker compose
down -v` on a live deployment. To deploy updates, pull the repository changes and rerun the
production `up -d --build --wait` command.

The n8n editor remains bound to the VPS itself, not exposed publicly. If you need to open it
from your computer, create an SSH tunnel with
`ssh -L 5678:127.0.0.1:5678 user@your-vps` and visit `http://localhost:5678`.

### On a server that already runs Coolify (Hostinger)

Coolify's Traefik proxy owns ports `80` and `443`, so use `docker-compose.hostinger.yml` instead
of the Caddy overlay. It attaches the web container to the `coolify` network and lets Traefik
route `DOMAIN` to it and obtain the certificate:

```bash
docker compose -f docker-compose.yml -f docker-compose.hostinger.yml up -d --build --wait
```

## Google and Facebook sign-in

Sign-in is enabled independently for each provider. If credentials are missing, that
provider's button stays disabled and the login page explains that it is not configured.
Create a web OAuth client/app and register the exact callback URL for your public origin:

| Provider | Callback URI |
|---|---|
| Google | `https://your-domain.example/api/auth/google/callback` |
| Facebook | `https://your-domain.example/api/auth/facebook/callback` |

Set the matching client ID and secret in `.env`:

```dotenv
ALPHA_PUBLIC_URL=https://your-domain.example
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
FACEBOOK_APP_ID=
FACEBOOK_APP_SECRET=
```

`ALPHA_PUBLIC_URL` is the public origin only (scheme and hostname, with no trailing slash).
It is important behind the production HTTPS proxy so the OAuth redirect URI uses `https`.
For local development, use `http://localhost:8601` and register its callback URI with the
provider if local OAuth testing is allowed. Restart the API after changing credentials.

### Username and password sign-in

Set `ALPHA_SIGNUP_ENABLED=1` to let visitors create an account on the login page. Anyone who
registers can use the AI features at your cost; set it back to `0` to close registration without
affecting existing accounts.

No email address is collected, so signing up shows a one-time recovery code. "Forgot password?"
accepts it to set a new password. Changing the password (account menu) or recovering it signs out
other devices and issues a new code. Passwords and codes are stored only as hashes.

Accounts can also be managed on the server. `add` and `reset` print a generated password once:

```bash
docker compose exec api python app/accounts.py add <username>
docker compose exec api python app/accounts.py reset <username>    # new password, signs the user out
docker compose exec api python app/accounts.py remove <username>   # blocks sign-in, keeps the cases
docker compose exec api python app/accounts.py list
```

Each account has its own private workspace, separate from any Google or Facebook sign-in.
`ALPHA_ALLOWED_EMAILS` does not apply to these accounts. Repeated wrong passwords are blocked
for 15 minutes.

### Public access and workspace privacy

Users must sign in with a configured Google or Facebook identity. Each identity has its own
workspace; this is not a shared team workspace. Provider identities are not auto-linked by
email, so signing in with Google and Facebook creates separate workspaces. Signing out or
clearing browser cookies ends the local session but does not delete the account workspace.
Anyone who can sign in to the configured provider app may use the AI-powered features, which
can consume your provider quota and incur charges. Configure the OAuth app's audience and
availability appropriately, and do not enter sensitive case data unless this access model is
appropriate for your use.

## AI provider configuration

The workflow supports any OpenAI-compatible Chat Completions API. Configure providers in `.env`, then restart the services with `docker compose up -d`.

| Provider | `LLM_BASE_URL` | Example `LLM_MODEL` |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-4.1-mini` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash` |
| Anthropic | `https://api.anthropic.com/v1` | `claude-sonnet-5-5` |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
| OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4.1-mini` |
| Ollama | `http://host.docker.internal:11434/v1` | `llama3.1` |

For Ollama, `LLM_API_KEY` can contain any value; Ollama does not use it.

## Environment variables

| Variable | Description | Default |
|---|---|---|
| `LLM_API_KEY` | Provider API key; required for AI analysis | — |
| `LLM_BASE_URL` | Provider API base URL | `https://api.openai.com/v1` |
| `LLM_MODEL` | Text analysis model | `gpt-4.1-mini` |
| `LLM_PROVIDERS` and `LLM_<n>_URL` / `_KEY` / `_MODEL` / `_VISION_MODEL` | Configure multiple providers in priority order | — |
| `BACKUP_LLM_BASE_URL` / `BACKUP_LLM_API_KEY` / `BACKUP_LLM_MODEL` | Configure a second provider using the legacy variable names | — |
| `ALPHA_WEBHOOK_TOKEN` | Shared secret required by the app and n8n; startup scripts generate one if missing | Empty means no webhook authentication |
| `ALPHA_COOKIE_SECURE` | Require HTTPS for session and OAuth state cookies | `true` in Docker Compose; `false` for local development |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Enable Google sign-in | Empty (disabled) |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` | Enable Facebook sign-in | Empty (disabled) |
| `ALPHA_SIGNUP_ENABLED` | Let visitors create username and password accounts | `0` |
| `ALPHA_ALLOWED_EMAILS` | Comma-separated emails allowed to sign in; removing one also ends its open sessions | Empty (anyone the provider app accepts) |
| `ALPHA_PUBLIC_URL` | Public origin used to construct OAuth callback URLs | Request origin; set explicitly behind HTTPS proxies |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | n8n database credentials | `n8n` / required / `n8n` |
| `TIMEZONE` | Time zone used by n8n | `UTC` |
| `WEB_PORT` / `N8N_PORT` | Host ports for the website and n8n | `8601` / `5678` |
| `ALPHA_REQUEST_TIMEOUT` | Analysis request timeout in seconds | `120` |
| `VISION_MODEL` | Model used to inspect image and video attachments | `nvidia/nemotron-3.5-super-vl:free` |
| `VISION_BASE_URL` / `VISION_API_KEY` | Vision provider; defaults to the text provider | — |
| `ALPHA_VISION_ENABLED` | Set to `0` to disable attachment vision analysis | `1` |
| `ALPHA_VISION_MAX_TOKENS` | Initial vision response token budget | `1200` |
| `ALPHA_VISION_RETRY_MAX_TOKENS` | Token budget for a vision retry | `3000` |
| `ALPHA_GEOCODE_ENABLED` | Set to `0` to disable automatic location lookup | `1` |
| `ALPHA_GEOCODE_URL` | Place-name geocoding service | OpenStreetMap Nominatim |
| `ALPHA_GEOCODE_BOUNDS` | Preferred bounds in `north,west;south,east` format | `33.4,34.2;31.2,35.9` |
| `ALPHA_MAX_ATTACHMENT_MB` | Maximum size of each attachment | `200` |
| `ALPHA_ATTACHMENTS_DIR` | Attachment storage directory (without Docker) | Next to the database |
| `ALPHA_WEBHOOK_URL` | n8n workflow URL (without Docker) | `http://localhost:5678/webhook/alpha-analyze` |
| `ALPHA_DB_PATH` | SQLite database path (without Docker) | `data/alpha_database.db` |

By default, the website and n8n ports are bound to `127.0.0.1` and are not exposed to the local network.

## Local development

For live-reload development, start n8n first:

```powershell
docker compose up -d --wait n8n
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
$env:ALPHA_WORKER = "api"
uvicorn api.main:app --reload --port 8000
```

In a second terminal:

```bash
cd web
npm ci
npm run dev
```

The Vite development server runs at `http://localhost:5173` and proxies `/api` requests to FastAPI on port `8000`.

## Assistant

A single assistant is available from the chat button on every page. It is one conversation across all cases: users can ask about any case, compare cases, look for patterns, and attach files to messages. Each reply uses an overview of every registered case (number, title, type, status, severity, location, date and a summary of its analysis), the full report and analysis of the case open on screen when the question was asked, and up to the last 20 conversation messages.

- The conversation stays open while moving between pages and cases.
- Replies are generated in the background so users can continue working.
- Failed replies can be retried without losing the original question.
- Clearing the conversation removes its messages and message attachments without deleting case attachments.
- Pending replies are marked as failed after a service restart and can be retried.

## Attachments and multimodal analysis

Cases support images, video, audio, PDF, Word documents, and text files, subject to `ALPHA_MAX_ATTACHMENT_MB` (200 MB by default per file). Attachments are stored under `data/attachments/<case-id>/` in the same Docker volume as the case database and are removed when the case is deleted.

| File type | Processing |
|---|---|
| Text, CSV, JSON, HTML, SVG | Read as text |
| PDF | Text extracted with `pypdf` |
| Word (`.docx`) | Text extracted with `python-docx` |
| Images | Described by the configured vision model |
| Video | Up to four frames are extracted with `ffmpeg` and analyzed by the vision model |
| Audio | Transcribed through a provider that supports `/audio/transcriptions` |

Vision descriptions and audio transcriptions are cached to avoid repeating work during re-analysis. Unreadable or unsupported attachments are reported rather than silently ignored. Set `ALPHA_VISION_ENABLED=0` to exclude attachments from vision analysis.

## Maps and locations

- Case locations can be geocoded automatically from a place name using OpenStreetMap Nominatim, or selected manually on the map.
- The map displays case locations in case details and in the filtered case register.
- A click on the map replaces the automatically selected pin; users can also remove the pin.
- By default, geocoding prefers the West Bank region using `ALPHA_GEOCODE_BOUNDS`.
- Only the place name is sent to Nominatim; case report text and other case details are not sent.
- Map tiles are loaded from public OpenStreetMap servers. For sensitive deployments, consider hosting your own tile server.

## Editing the n8n workflow

1. Open **http://localhost:5678** and create the owner account on first launch.
2. Edit the **Alpha - Case Analysis** workflow and publish your changes.
3. Download the updated workflow and replace `n8n/workflows/alpha-analysis.json` in the repository.

The repository workflow is imported at startup, so save workflow changes in the repository to keep them across restarts.

## Project structure

```text
AlphaSystem/
├── app/                       # Shared analysis, database, chat, and attachment modules
├── api/                       # FastAPI backend used by React
├── web/                       # React website
├── n8n/workflows/             # Analysis and conversation workflow
├── Dockerfile.api             # FastAPI container image
├── docker-compose.yml         # PostgreSQL, n8n, API, and website services
├── requirements.txt           # Python dependencies
├── .env.example               # Environment template
├── run_alpha.bat              # Windows startup script
└── run_alpha.sh               # macOS / Linux startup script
```

## Troubleshooting

| Problem | Suggested action |
|---|---|
| Workflow is missing or inactive | Run `docker compose up -d` and check `docker compose logs n8n-import`. |
| No AI provider is configured | Set `LLM_API_KEY` or `LLM_1_KEY` in `.env`, then restart the services. |
| Invalid provider credentials (`401`) | Check that the API key matches the configured `LLM_BASE_URL`. |
| Model not found (`404`) | Check that `LLM_MODEL` is available from the selected provider. |
| Webhook token is rejected | Ensure `ALPHA_WEBHOOK_TOKEN` matches for the API and n8n, then run `docker compose up -d`. |
| PostgreSQL password is missing | Create `.env` from `.env.example` and set `POSTGRES_PASSWORD`. |
| Port `8601` or `5678` is in use | Change `WEB_PORT` or `N8N_PORT` in `.env`. |
| Environment changes are not applied | Recreate services with `docker compose up -d`. |

View service logs with `docker compose logs -f web api n8n`.

## Developer

Abdullah Haj Ali — [@3bdallah2004](https://github.com/3bdallah2004)
