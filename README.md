# CareVault

Your Health. Your Control.

CareVault is the current product name. The existing workspace path
`D:\Asna\health-wallet`, Compose project name `health-wallet`, database
`health_wallet`, encryption format identifier and JWT identifiers are retained
for compatibility. This keeps existing Docker volumes, encrypted records and
sessions usable after the rename. Historical source-document filenames are
unchanged. No data migration is needed for this branding update.

## Current milestone

React account interface, Express backend, email and wallet authentication, JWT
sessions, roles, and a protected profile with MongoDB in Docker Compose.
Patient records support uploads, listing and authorised downloads with server-side
encryption. Compose now sends new encrypted files to a local offline IPFS node;
existing local-volume records stay readable. The production frontend build and
automated tests pass; the new IPFS flow still needs Docker/browser verification.
See [the project plan](docs/project-plan.md) for alignment with the final report.
Solidity/Polygon sharing and the Python AI service are not implemented yet.

## React interface

The interface supports registration, email login, MetaMask login, profile refresh,
wallet linking and logout. It displays the current patient, doctor or emergency
provider role, with clearly marked upcoming features. Patients can manage their
own uploaded documents. Doctor/emergency-provider record access is not available.

```powershell
npm install --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
npm run setup --prefix backend
docker compose up -d --build --wait
```

Open **http://localhost:8080**. Nginx serves the frontend and proxies `/api` to the
backend on the same origin. The existing direct API remains at port 3000.
Compose defaults `APP_ORIGIN` to `http://localhost:8080` for wallet messages.
If you already override this in a root `.env` or shell variable, update that override.
Commit the generated frontend lockfile after installation; Docker uses `npm ci`
when it exists and `npm install` for the first bootstrap build.

For UI development with the Compose backend running, use
`npm run dev --prefix frontend` and open **http://localhost:5173**. The Vite proxy
forwards API calls to port 3000. Set `APP_ORIGIN=http://localhost:5173` in the root
`.env` and recreate the backend when testing wallet login on that development URL.

Tokens are kept only in React memory, not browser storage. Reloading or closing
the tab clears the local login; explicit Sign out also revokes the server session.
If logout cannot reach the server, the UI retains the session so you can retry.
Expired/revoked sessions are cleared when an authenticated request returns 401.
Wallet login creates a separate account if that wallet is not already linked:
sign in with email first and use **Link MetaMask wallet** to retain your email account.

Manual verification after startup:

1. Register a test account, sign in, and confirm its name, email and patient role.
2. Refresh the profile; reload the page and confirm that login is required again.
3. Sign in, link a test wallet, sign out, then use wallet login. The account ID should match.
4. Cancel a wallet prompt and confirm a useful error appears and buttons become available again.
5. Sign out and confirm the dashboard closes. Check the layout on a narrow/mobile viewport.
6. Assign a doctor role using the operator command below, refresh the profile, and confirm the role changes.

## Medical records

After rebuilding, sign in as a patient and use **My medical records**. Choose a
PDF, JPG/JPEG or PNG up to **5 MiB**, select a record type, optionally add a
description, then upload. Download retrieves the original bytes. There is no
inline preview, sharing, deletion or AI processing in this milestone.

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/records` | Upload `{fileName, recordType, description, contentBase64}` |
| GET | `/api/records?before=<cursor>` | List the current patient's records, 20 per page |
| GET | `/api/records/:id/download` | Download an owned record as an attachment |

All three routes require a live bearer session and the patient role. Ownership
comes from the authenticated account ID, never a request field or wallet supplied
by the client. A different patient's record returns 404. Doctor and emergency
roles return 403 until consent workflows are implemented. Email-only patients
can upload records; linking a wallet later keeps the same ownership.

The API uses bounded JSON/base64 uploads (7 MiB request limit, 5 MiB decoded file
limit); base64 adds about one-third to transfer size. Two concurrent uploads per
backend process are allowed. The backend checks filename, category, description,
file size, base64 encoding, file signature and matching extension. Signature checks
are not a complete file parser or malware scanner. Use sample documents while
developing. Downloads are attachments with `no-store` and `nosniff` headers.

### Encryption and persistence

The user selected **server-side encryption**. The server sees plaintext while
uploading/downloading, encrypts bytes with AES-256-GCM, then sends only encrypted
blobs to IPFS (or local storage in native development without IPFS configured).
It uses random 12-byte IVs and binds
each blob to its account/record ID. Authenticated decryption completes before
any plaintext is returned. Nginx request/response disk buffering is disabled for
the API. MongoDB stores metadata, including filenames and descriptions, in
plaintext; file bytes are not stored in MongoDB. This is not end-to-end encryption.
HTTPS is required outside localhost.

`npm run setup --prefix backend` now also creates the independent
`backend/.secrets/record-key`, without replacing existing keys. Compose mounts
it at `/run/secrets/record_key`. The file is excluded from Git and Docker build
context. **Retain a secure backup of this key, MongoDB and the record volume.**
Back up the `ipfs_data` volume too for records stored in IPFS.
Losing or replacing the key makes existing records unreadable; a new key does not
recover them. Key rotation and external key management are not implemented.
Never commit the key or records. `docker compose down` preserves data;
`docker compose down -v` deletes the database and record volumes.

MongoDB stores the storage type and CID for IPFS records. Existing local files
have no CID until migrated. There is no blockchain integration yet.
Future sharing/AI must check authorisation before server decryption.
Uploads interrupted between blob creation and metadata acknowledgement can leave
encrypted orphan files. They are not listed or accessible through the API. Do not
automatically delete them after a database timeout, because the insert might have
committed. Reconciliation, storage quotas, malware scanning and automatic upload
deduplication remain future work. After a network error, refresh the list before
retrying an upload to avoid duplicates.

### Record smoke check

1. Upload a small sample document; confirm its category, description and size.
2. Download it and confirm the content matches the original.
3. Sign out and into another patient account; the first patient's records must not appear.
4. Restart Compose, sign back into the owner account and download the same record.
5. Try an unsupported file and a file over 5 MiB; both should be rejected.

## IPFS storage milestone

Compose runs **ipfs/kubo:v0.43.1** with `--offline`, a persistent `ipfs_data`
volume, and no published RPC/gateway/swarm ports. Backend-only calls use
`IPFS_API_URL=http://ipfs:5001`. This is a local IPFS development node, **not
multi-node replication or public decentralised availability**. Pinning protects
files from local IPFS garbage collection, but is not a backup. Don't expose the
Kubo administrative RPC endpoint to the internet.

New uploads are encrypted first, added with pinning and CIDv1 enabled, then read
back and compared before metadata is saved. Original filenames, descriptions and
patient details are not sent to IPFS. MongoDB stores the CID and storage version;
the public record API exposes only a storage label. The dashboard shows
**Encrypted in IPFS** or **Encrypted in local storage**. Download still passes
through the authenticated owner check and server decryption. Merely knowing a
CID does not provide the decryption key.

No fallback occurs if configured IPFS is down: new uploads and IPFS downloads
return 503. Existing local downloads still work while the backend is running.
The general `/api/health` endpoint still checks MongoDB only; IPFS has a separate
Compose healthcheck. Restarting the stack with `--wait` requires IPFS to be healthy.
Each IPFS RPC request has a 10-second timeout, bounded response size and no
redirect following. Uploads allow time for both add and verification calls.

### Rebuild and verify

```powershell
docker compose up -d --build --wait
docker compose ps
```

Upload the sample PDF again. The new record should show **Encrypted in IPFS** and
download with identical contents. Old records should still show local storage and
download correctly. Restart using `docker compose restart ipfs`, wait for it to
be healthy, then verify the IPFS download again. For an outage check, stop only
IPFS, try a new upload and expect a useful storage error, then start IPFS again.

Run the optional real Kubo and MongoDB integration checks inside Docker:

```powershell
docker compose run --rm --no-deps -e IPFS_TEST_URL=http://ipfs:5001 -e MONGODB_TEST_URI=mongodb://mongodb:27017 -v "${PWD}/backend/test:/app/test:ro" backend npm test
```

The Kubo test uses random synthetic data, checks a multi-block round trip and
pin presence, then removes only its test pin. Unpinned test blocks can remain
until normal garbage collection. It does not touch patient pins.

### Migrate existing local records

After the new-upload smoke check succeeds, run:

```powershell
docker compose exec backend node src/admin/migrate-records-to-ipfs.js
```

The operator command validates each original using the current key, pins the
unchanged ciphertext, reads it back and verifies it, then conditionally updates
that record's MongoDB storage/CID fields. It **keeps all local encrypted originals**.
Rerunning skips completed records and resumes after a failure. No owner, filename
or document content is printed. A failed operation may leave an extra encrypted
pin; don't automatically unpin after an ambiguous database failure.

Do not delete `record_data` or the record key after migration. Local copies are
retained for recovery, while migrated records use IPFS for downloads. Backup and
restore must keep the database, encryption key and required storage volumes
together. `docker compose down -v` deletes all three data volumes.

Implementation references: [Kubo RPC](https://docs.ipfs.tech/reference/kubo/rpc/),
[Kubo Docker](https://docs.ipfs.tech/install/run-ipfs-inside-docker/) and
[Kubo CLI](https://docs.ipfs.tech/reference/kubo/cli/).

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
  "service": "carevault-backend",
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
There is no email verification or password reset yet.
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
the browser client keeps them in memory. HTTPS is required for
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
by the authentication milestone. The React UI includes MetaMask login and linking.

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

## Earlier authentication verification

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

## Current authoring verification

33 backend checks and 8 frontend API tests pass, including the record HTTP tests.
The production frontend build and `docker compose config --quiet` pass. The user
confirmed wallet linking and local record upload/download in the running app.
Two optional live tests are skipped without `MONGODB_TEST_URI` and `IPFS_TEST_URL`;
record tests use an in-memory metadata store, fake IPFS responses and real temporary
encrypted files. Docker is installed but its
engine pipe returns permission denied to this session. Rebuild from the user's
terminal and run the record smoke check above to validate the new running stack.
