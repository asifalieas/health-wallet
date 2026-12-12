# Asna - Health Wallet

## Current milestone

Express backend, email and wallet authentication, JWT sessions, roles, and a
protected profile with MongoDB in Docker Compose. See [the project plan](docs/project-plan.md)
for alignment with the final report. React, IPFS, Solidity/Polygon,
and the Python AI service are planned; their integration is not implemented yet.

## Start (PowerShell)

From `D:\Asna\health-wallet`:

```powershell
npm install --prefix backend
npm run setup --prefix backend
npm test --prefix backend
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
| POST | `/api/auth/wallet/challenge` | Generate a five-minute wallet login message |
| POST | `/api/auth/wallet/verify` | Verify its signature, create/find a patient account, and return a JWT |
| POST | `/api/auth/wallet/link/challenge` | Generate a wallet-link message for the authenticated account |
| POST | `/api/auth/wallet/link/verify` | Verify wallet ownership and link it to that account |
| GET | `/api/auth/access/patient` | Test patient role permission |
| GET | `/api/auth/access/doctor` | Test doctor role permission |
| GET | `/api/auth/access/emergency_provider` | Test emergency-provider role permission |

Names must contain 1-100 characters after trimming. Emails are trimmed and
lowercased, with a unique MongoDB index preventing duplicates. Passwords must
contain 12-128 characters; they are not trimmed. Passwords use salted scrypt
hashes. Login tokens are signed HS256 JWTs, expire after seven days, and are
stored only as SHA-256 hashes for revocation. Verification pins the algorithm,
issuer, audience and token type. JWT payloads include a user ID and session ID,
but no password or medical data. Expiration is enforced on every request even
before MongoDB's TTL index deletes expired sessions. Logout revokes only the
current session; other devices remain logged in.

The single backend process allows 10 registration/login/wallet requests combined per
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

## JWT key and upgrading existing accounts

`npm run setup --prefix backend` creates `backend/.secrets/jwt-secret` using
32 cryptographically random bytes. It never prints or overwrites an existing
key. `.secrets/` is excluded from Git and Docker build context; Compose mounts
the key as a secret file at runtime. No wallet private key or seed phrase is
requested or stored. Native development reads this local key by default, or
the file selected by `JWT_SECRET_FILE`. Keep the key stable across restarts;
replacing it invalidates issued JWTs. Generate a separate key on each deployment.

Existing email accounts and passwords are preserved and receive the patient
role if no role exists. The email uniqueness index is migrated to allow multiple
wallet-only accounts without email addresses. Previous opaque session tokens
are no longer accepted: log in again to get a JWT. Their old hashed session
records expire through the existing TTL index.

## Wallet authentication (MetaMask-compatible backend)

1. POST `{ "address": "0x..." }` to `/api/auth/wallet/challenge`.
2. Ask MetaMask to sign the exact returned `message` using a personal message
   signature (for example `signer.signMessage(message)` in Ethers.js).
3. POST `{ "nonce": "...", "signature": "0x..." }` to `/api/auth/wallet/verify`.
4. Use the returned JWT as `Authorization: Bearer <token>`.

The server generates and stores the complete message, including the application
origin, chain ID, random nonce, purpose and expiry. It verifies the signature
against that stored message and atomically consumes the challenge. Wrong signers,
expired challenges and replayed signatures are rejected. This milestone supports
standard externally owned wallets; contract-wallet/EIP-1271 verification is not
implemented. Signing does not send a blockchain transaction or require gas.

To keep an existing email account, log in with email first and use the two
`/wallet/link/...` endpoints with its bearer token. Link challenges are bound to
that account and cannot be used for login or for another account. One wallet can
belong to only one account; existing wallets cannot be silently replaced. Linking
a wallet that already has a separate account returns 409; account merging and
wallet recovery are not implemented.

`APP_ORIGIN` defaults to `http://localhost:3000`, and `WALLET_CHAIN_ID` defaults
to `31337` for local Hardhat development. Set these to the frontend origin and
chosen chain when integrating the frontend/blockchain. They are configured by
Compose environment interpolation (root `.env` or shell variables); the native
backend reads `backend/.env`. No chain connection or smart contract is deployed
by the authentication milestone. The MetaMask connect button comes with the UI.

## Roles

Public email and wallet registration create only `patient` accounts. Doctor and
emergency-provider roles require an operator to verify the user outside the
application and assign the role locally:

```powershell
docker compose exec backend node src/admin/set-role.js USER_ID doctor
docker compose exec backend node src/admin/set-role.js USER_ID emergency_provider
# To remove privileged access:
docker compose exec backend node src/admin/set-role.js USER_ID patient
```

Replace `USER_ID` with the account's ID from `/api/auth/me`. Roles are loaded from
MongoDB on every authenticated request, so changes apply to existing sessions.
The `/access/...` routes are permission probes for now, not working dashboards.
Being a doctor does not itself grant access to any patient's medical records;
record-specific consent is a separate upcoming module.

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
validation, rate limiting, wallet signatures/linking/replay, roles, and errors).
They use an in-memory auth store and an injected database ping. The default test
run skips the optional real MongoDB integration test unless `MONGODB_TEST_URI`
is set. JWT, wallet-proof and role tests run without HTTP connections once
dependencies are installed.

To run those tests in Docker without installing Node on the host:

```powershell
docker compose run --rm --no-deps -v "${PWD}/backend/test:/app/test:ro" backend npm test
```

To also verify the real MongoDB index migration, wallet uniqueness and atomic
challenge consumption after rebuilding (MongoDB must be running):

```powershell
docker compose run --rm --no-deps -e MONGODB_TEST_URI=mongodb://mongodb:27017 -v "${PWD}/backend/test:/app/test:ro" backend npm test
```

That integration test creates and removes its own randomly named test database;
it does not modify the application's `health_wallet` database.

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

The earlier email authentication checkpoint was confirmed working by the user
and committed as `353e08d`. For this JWT/wallet/roles milestone, dependency
installation is blocked by npm DNS/network access (`ENOTFOUND`), and the previous
lockfile does not yet include `jose` and `ethers`. Run `npm install --prefix backend`
before tests/builds to update it. JavaScript syntax, Compose configuration and
the standalone role-guard test were checked locally. Full authentication tests,
the MongoDB migration, and Docker runtime verification remain pending in the
working user terminal. This session previously denied localhost connections and
access to Docker's engine. The signing key was generated and confirmed ignored
by Git.
