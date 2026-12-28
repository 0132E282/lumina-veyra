# Messenger personal: review of the unofficial MQTT/GraphQL approach (2026-12-24)

Question: can Lumina read personal Messenger through Facebook's unofficial MQTT/GraphQL protocol (cookie session)
instead of the hidden Lumina browser window?

Result: **not adopted**. Reasons, with what was checked:

1. `@dongdev/fca-unofficial` on npm is only a `0.0.1-security` placeholder (the real package was taken down by npm).
   Never depend on it.
2. `fca-unofficial` 1.3.10 / `facebook-chat-api` 1.8.0: last release 2022 / 2024, protocol drifted; known broken.
3. `ws3-fca` 3.5.2 (MIT, last release 2025-08): unrelated runtime dependencies for a chat client (`express`, `node-cron`,
   `freeport`, `gradient-string`), three maintainers, no audit trail. It would receive the full Facebook session cookie,
   so it would need a line-by-line source audit before use. Likely stale against a 2026 protocol.
4. End-to-end encrypted threads (the default for personal 1:1 chats, e.g. the "Web WL" thread, "Được mã hóa đầu cuối"):
   their content is not delivered over the classic MQTT/GraphQL sync that these libraries speak. Only the real web client
   holds the keys. So the approach cannot cover the chats that matter most.
5. Using it violates Facebook's terms and risks verification prompts or restrictions on the account.

Decision: keep the browser-session reader (it runs Facebook's own web client, so E2EE works) and make it reliable:
background window is never throttled, the page reports itself visible, an idle watchdog reloads the inbox after
10 minutes without changes, and an empty scan is logged as `[messenger] ...`.
