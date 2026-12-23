# Zalo dependency preliminary review

- Candidate: `zca-js` 2.4.0, https://github.com/RFS-ADRENO/zca-js
- Installed package metadata declares MIT and Node.js >= 18.
- Eight direct dependencies; npm reports `crypto-js` 4.2.0 is no longer maintained.
- The upstream package describes itself as unofficial and warns that use may lead to account restrictions. Compatibility, ongoing maintenance, dependency security, and release suitability remain unverified.
- An isolated QR login test has been prepared using a test account. No authentication, messaging, reconnection, expiry, logout, or multi-account capability has been verified yet. This preliminary review does not clear the connector gates in README.md.
