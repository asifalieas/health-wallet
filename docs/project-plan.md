# MedChain AI implementation plan

## Governing sources

Use `project report final.pdf`, especially sections 3-5, as the main specification.
Cross-check `ABSTRACT Main Project.pdf` and `Medchain AI Final Evaluation.pptx`.
`health wallet ieee paper.pdf` is supporting blockchain/XAI research, not a
requirement to implement its entire framework. Docker portability is an
additional explicit project requirement from the user.

## Milestones

| Module | Required behavior | Status |
| --- | --- | --- |
| Foundation | Node/Express, MongoDB, Docker, health checks | User confirmed working; checkpoint 353e08d |
| Authentication | Email or MetaMask, nonce signature verification, JWT, patient/doctor/emergency-provider roles | Automated auth tests pass; user confirmed wallet linking; real Mongo integration test still pending |
| Frontend | React, Tailwind/Material UI, patient and doctor interfaces, MetaMask through Ethers.js | React account and record UI implemented with plain CSS; production build passes; full doctor workflows pending |
| Medical records | PDF/JPG/PNG uploads, type/description, listing, download, metadata in MongoDB | Owner-only uploads/downloads user-tested; validation, isolation and pagination tests pass |
| Storage | Encrypt files; store encrypted originals in IPFS, reference CIDs | Offline Kubo service, pinned encrypted uploads/CIDs, backward-compatible downloads and non-destructive migration implemented; real Kubo/Docker verification pending |
| Blockchain consent | Solidity/Hardhat/Polygon, wallet ownership, grant/revoke/expiry, access events | Pending |
| AI | Python/FastAPI, OCR, BioBERT extraction, BART summaries, evaluated risk indication | Pending |
| Emergency access | Signed 24-hour QR token, minimal profile, rotation invalidates old QR, access logs | Pending |
| Doctor workflow | Access requests, patient approval, authorized records and summaries, expiry/revocation | Pending |
| Integration | End-to-end tests, privacy/access checks, deployment and documentation | Pending |

## Authentication decisions

- Existing email/password accounts remain usable. Wallet linking proves ownership
  through a signed, expiring, single-use message bound to the authenticated user.
- JWT signatures are verified and sessions remain in MongoDB for immediate logout
  revocation. Role checks use the database value, not client-supplied role claims.
- Public registration grants only patient status. A trusted local operator assigns
  doctor/emergency-provider roles after verification; public role elevation is forbidden.
- Existing opaque tokens require a fresh login after upgrading. Existing accounts
  missing roles become patients. Wallet private keys never reach the server.
- Account-level roles are not medical-record consent. That authorization must be
  added with the record and blockchain modules.

## Decisions required before later milestones

1. **Encryption boundary decided:** user chose server-side encryption, consistent
   with report section 3.2. The backend receives plaintext and encrypts file bytes
   using Node AES-256-GCM with random IVs and owner/record binding. The dedicated
   record key is stored outside Git and MongoDB. Recovery requires that key,
   encrypted blobs and MongoDB metadata. Metadata remains readable by the server.
   Future sharing/AI must authorise access before server decryption; neither is
   implemented yet. This is not end-to-end encryption. Key rotation and managed
   key storage remain deployment work.
2. **Emergency consent:** define which minimal fields the patient opts into sharing
   and how emergency-provider identity is verified/logged. Role checks alone do
   not implement emergency access or patient consent.
3. **Risk indication:** define its inputs, method, evaluation data and limitations.
   Do not present an unvalidated model output as a diagnosis or claim accuracy
   that has not been measured.

## Git checkpoints

Remind the user to commit after each verified milestone and before major changes.
Do not describe a pending/unverified implementation as a tested checkpoint.
For the authentication alignment, after dependency install, tests and Docker
smoke checks pass, suggest:

`feat: align authentication with JWT wallet login and user roles`

Include the updated package-lock.json. Exclude `.env`, `.secrets`, installed
dependencies, caches, private wallet material and patient records.

## Frontend checkpoint

Account screens use responsive plain CSS for this initial slice; the planned UI
framework and full clinical workflows are still pending. No record/encryption
boundary decision was made by the frontend implementation.

After installing frontend dependencies, building, and completing the README's
manual checks, commit the frontend lockfile and changes as:

`feat: add React account dashboard and wallet sign-in`

The frontend now builds and the user confirmed wallet linking. Earlier environment
restrictions on local HTTP tests are resolved. Docker CLI is present, but this
session cannot access the engine pipe, so new container changes require a rebuild
from the user's terminal.

## Record milestone verification and next work

33 backend checks and 8 frontend API tests pass; optional MongoDB and Kubo live
tests are skipped. Production UI build and Compose configuration validation pass.
Tests cover encrypted round trips, restart persistence, owner isolation, role
denials, pagination, file limits and signatures, download headers, and revoked
sessions. File signature checks are not complete document validation or malware
scanning. Use sample documents during development.

The user confirmed local upload/download and subsequent checks, then saved a Git
checkpoint. New Compose uploads now use pinned IPFS ciphertext; existing local
records stay readable and have a verified-copy migration command. The offline
single-node setup is not public replication. Keep local recovery copies and the
record encryption key. IPFS runtime verification must precede the next checkpoint.
No medical records, secrets, or encrypted blobs should be committed to Git.
After the user verifies upload/download in Docker, checkpoint with:

`feat: add encrypted patient record uploads and downloads`

## IPFS checkpoint and next step

Follow the README IPFS smoke check, real Kubo test, and migration instructions.
Then commit as `feat: store encrypted records in local IPFS`.
Remaining work: blockchain consent and doctor access requests, AI processing,
emergency QR access, and deployment hardening/replication. Do not treat IPFS CIDs
as authorisation; owner checks remain enforced by the backend.
