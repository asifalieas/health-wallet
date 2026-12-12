# Asna - Health Wallet

## Current milestone

Express backend, registration, login, logout, and a protected profile with MongoDB
in Docker Compose. React, IPFS, Solidity/Polygon,
and the Python AI service are planned; their integration is not implemented yet.

## Start (PowerShell)

From `D:\Asna\health-wallet`:

```powershell
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
Invoke-RestMethod http://localhost:3000/api/health
```

Expected HTTP 200 response when MongoDB is reachable:

```json
{
  "status": "ok",
  "service": "health-wallet-backend",
  "database": "connected"
}
```

The backend waits for MongoDB's health check before starting. It connects and
pings the database before accepting requests. Every health request performs a
fresh ping; a failed ping returns HTTP 503 with `status: unhealthy` and
`database: unavailable`. Unknown routes return JSON with HTTP 404.

Compose supplies `PORT=3000` and
`MONGODB_URI=mongodb://mongodb:27017/health_wallet`. The `mongodb` hostname is
resolved inside Docker's network. MongoDB is not published to the host, and
the API is bound to the host loopback interface. This is a local development
setup, without database authentication or TLS; it is not a production deployment.
Startup creates indexes for users and sessions in the `health_wallet` database.

## Authentication

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register` | Create an account with name, email, password |
| POST | `/api/auth/login` | Return a bearer token and public user profile |
| GET | `/api/auth/me` | Read the profile belonging to the supplied token |
| POST | `/api/auth/logout` | Revoke the supplied token |

Names must contain 1-100 characters after trimming. Emails are trimmed and
lowercased, with a unique MongoDB index preventing duplicates. Passwords must
contain 12-128 characters; they are not trimmed. Passwords use salted scrypt
hashes. Login tokens contain 32 random bytes, expire after seven days, and are
stored only as SHA-256 hashes. Expiration is enforced on every request even
before MongoDB's TTL index deletes expired sessions. Logout revokes only the
current session; other devices remain logged in.

The single backend process allows 10 registration/login attempts combined per
IP per 15 minutes, including successful attempts. Restarting resets this local
limiter; shared rate limiting is needed before running multiple backend instances.
There is no email verification, password reset, or frontend login screen yet.
Registration returns 409 for a duplicate email, which reveals that the address
is registered. Revisit this behavior before a public health-data deployment.

After rebuilding the backend, try this in PowerShell with a test account:

```powershell
$account = @{
    name = 'Test User'
    email = 'test@example.com'
    password = 'Local-demo-password-123!'
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/auth/register -ContentType 'application/json' -Body $account
$login = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/auth/login -ContentType 'application/json' -Body $account
$headers = @{ Authorization = "Bearer $($login.token)" }
Invoke-RestMethod -Uri http://localhost:3000/api/auth/me -Headers $headers
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/auth/logout -Headers $headers
# After logout this request should fail with HTTP 401:
Invoke-RestMethod -Uri http://localhost:3000/api/auth/me -Headers $headers
```

Use the sample credentials only for local testing. Treat tokens as passwords;
the future browser client should keep them in memory. HTTPS is required for
deployment beyond localhost. The example creates an account that remains in
your local database; on subsequent runs skip registration or use another email.

## Tests and dependency lockfile

With npm registry access, install dependencies and generate `backend/package-lock.json`:

```powershell
Set-Location backend
npm install
npm test
Set-Location ..
docker compose up -d --build --wait
```

Commit the generated lockfile for reproducible installs. The Dockerfile uses
`npm ci` when a lockfile exists, or `npm install` for the initial bootstrap.
The route tests cover database health, failure, recovery, unknown routes, and
authentication (registration, login, profile, logout, expiry, user isolation,
validation, rate limiting, and error responses). They use an in-memory auth store
and an injected database ping; they do not verify MongoDB indexes or persistence.
Password hashing and limiter tests also run without network access.

To run those tests in Docker without installing Node on the host:

```powershell
docker compose run --rm --no-deps -v "${PWD}/backend/test:/app/test:ro" backend npm test
```

Optional live outage test (temporarily stops this project's database):

```powershell
docker compose stop mongodb
try {
    curl.exe -i http://localhost:3000/api/health
} finally {
    docker compose start mongodb
}
docker compose up -d --wait
curl.exe -i http://localhost:3000/api/health
```

Expect HTTP 503 during the outage, then HTTP 200 after recovery.

## Logs and stopping

```powershell
docker compose logs --tail=100 backend mongodb
docker compose down
```

The existing `mongodb_data` volume is preserved. `docker compose down -v`
deletes that volume and its database contents.

## Native backend development

Requires Node.js 24+ and a reachable MongoDB instance. Copy `backend/.env.example`
to `backend/.env`, set `MONGODB_URI` to that instance, then run `npm run dev`
inside `backend`. The default Compose database cannot be reached from a native
Node process because its port is not published. Prefer Compose for this milestone.

## Verification in the authoring session

The initial health endpoint was confirmed working by the user. Dependencies and
a lockfile are now present. During the authentication milestone, HTTP route tests
were blocked by the authoring session's localhost network permissions (`EACCES`),
and the Docker engine pipe still returned permission denied. Run `npm test` and
the live examples above from the terminal where Docker works to verify this
milestone. A passing route suite does not replace the live MongoDB smoke test.
