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
| Authentication | Email or MetaMask, nonce signature verification, JWT, patient/doctor/emergency-provider roles | Code added; dependency install and full runtime validation pending |
| Frontend | React, Tailwind/Material UI, patient and doctor interfaces, MetaMask through Ethers.js | Pending |
| Medical records | PDF/JPG/PNG uploads, type/description, listing, download, metadata in MongoDB | Pending |
| Storage | Encrypt files; store encrypted originals in IPFS, reference CIDs | Pending |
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

1. **Encryption boundary:** the report's introduction describes encryption in the
   browser, whereas section 3.2 describes encryption on the application server.
   Choose one explicitly before building uploads, including key recovery,
   authorized sharing, and how the AI service receives readable content.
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
