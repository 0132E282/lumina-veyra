# Messenger personal connector — gated, NOT implemented

Status: pending. No spike has been run and no connector exists. The adapter stub reports every
capability as `unverified` with reason "spike not run" and every operation as unsupported; it
never fabricates conversations, messages or send results.

Gates before any implementation (all unmet):

1. Dependency/license/support review of the chosen approach, recorded in this folder.
2. A test account explicitly permitted for this spike, with a separate profile/session store per account.
3. Verified capabilities (auth, read, send, history coverage, reconnect, expiry/logout) on that account.

If a gate fails, the requirement stays pending and the UI keeps the honest "unsupported/pending" state;
official/business APIs are never presented as a substitute for the personal connector.
Acceptance evidence goes to tests/native/messenger-acceptance.md (all rows currently Not Run).
