# Security Summary

**Reviewed Files**: 14 (`server.ts`, `src/context/BroadcastContext.tsx`, `src/lib/firebase.ts`, `src/services/storageProvider.ts`, `src/data/freeChannelsCatalog.ts`, `src/data/broadcastData.ts`, `firestore.rules`, `firebase-blueprint.json`, `eslint.config.mjs`, `package.json`, `index.html`, `metadata.json`, `vite.config.ts`, `.env.example`)
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Chunk Upload File Path Confinement | `server.ts` | 561–617 | `uploadId` and uploaded chunk output filenames could contain traversal sequences or non-media extensions. | High | Fixed | Added strict regex validation (`^[a-zA-Z0-9_-]{1,80}$`), integer bounds checking (`0 <= idx < total`, `total <= 5000`), whitelisted media extensions, and `CHUNKS_DIR` / `UPLOADS_DIR` prefix confinement checks. |
| Media Route Path Confinement | `server.ts` | 14–24, 800, 827, 940, 1035, 1286, 2216, 4254 | Dynamic filename parameters on media, thumbnail, ad, transcode, and loopback routes needed uniform base-directory containment. | Medium | Fixed | Added `resolveConfinedPath(baseDir, unsafeFilename)` using `path.basename` + prefix check (`resolved.startsWith(baseDir + path.sep)`) across all media-serving routes. |
| Internal Network Proxy Guard (including IPv6-Mapped Forms) | `server.ts` | 4102–4255, 4370–4410 | Outbound HLS proxy requests needed protection against targeting internal/loopback/metadata endpoints, redirect chains into private networks, and hex-canonicalized IPv6-mapped addresses (e.g. `[::ffff:7f00:1]`). | High | Fixed | Implemented `isBlockedIpv4Octets`, `expandIpv6Groups` (8-hextet IPv6 expansion blocking IPv4-mapped/compatible, NAT64, unique-local, link-local, loopback), `assertSafeProxyTarget` (DNS + IP validation), and `fetchSafeWithRedirects` (validating every redirect hop before connecting). |
| Broadcast Ingest URL Validation | `server.ts` | 1938–1965 | RTMP server URLs and stream keys lacked strict protocol prefix enforcement and control-character stripping. | Medium | Fixed | Updated `normalizeYouTubeRtmpUrl` to enforce `rtmp://` / `rtmps://` protocols and strip whitespace and control characters (`\r`, `\n`, `\0`). |
| Public Record Email Removal & Database Rules Hardening | `src/context/BroadcastContext.tsx`, `firebase-blueprint.json`, `firestore.rules` | `BroadcastContext.tsx:3242`, `firestore.rules:17–221` | Public `custom_vods` records included `uploaderEmail`; `poll_votes` allowed broad signed-in reads; standard writes and profile updates lacked email verification and immutable field checks. | Medium | Fixed | Removed `uploaderEmail` from `custom_vods` writes, schema blueprint, and rules; enforced `isVerifiedUser()` on standard writes/admin access; restricted `poll_votes` reads to the voter or admin; locked immutable owner/email fields and validated all rules with `@firebase/eslint-plugin-security-rules` (0 errors) before deploying. |
| File Upload Dependency Vulnerability | `package.json` | 33 | `multer@2.4.0` carried a high-severity denial-of-service advisory. | High | Fixed | Upgraded `multer` to `^2.5.0` cleanly. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Environment Handling | `.env.example`, `server.ts`, `src/lib/firebase.ts` | Private keys (`GEMINI_API_KEY`, stream credentials) remain server-side in `process.env` and are redacted in logs via `redactRtmpSecret`. Only standard public Firebase client config lives in `firebase-applet-config.json`. |
| Subprocess Execution | `server.ts` | Media probing and FFmpeg pipelines use `spawn`/`execFile` with explicit argument arrays (no shell interpolation) and track child processes in `activeChildProcesses` for graceful `SIGTERM`/`SIGINT` cleanup. |
| Probe Input Guard | `server.ts:1446` | `/api/probe` rejects local filesystem paths and non-HTTP/HTTPS URLs with HTTP `403`. |
| HTML & Script Rendering | `src/` | Zero instances of `dangerouslySetInnerHTML`, `eval`, or `new Function` in React components; all UI text renders through standard React bindings. |
| Database Access Control & Rules Deployment | `firestore.rules` | Default-deny fallback rule, per-collection schema validators, owner/admin checks, and email verification checks verified with ESLint (`0 errors`) and deployed to Firebase. |
| Upstream Transitive Dependencies | `package.json` | Direct dependency audit is clean; 5 upstream transitive advisories remain inside `firebase` (`@grpc/grpc-js`, `re2js`) and `express` (`body-parser`, `qs`) upstream packages. |

---

## PoC Verification

### 1. Chunked Video Upload Directory Confinement

#### Summary
| Field | Value |
|---|---|
| Issue Type | File Path Traversal Guard |
| Impact | High |
| Affected File | `server.ts:561–617` |
| Test Scenario | `POST /api/upload-chunk` multipart form submission with `uploadId="../../tmp_evil"`, `chunkIndex="0"`, `totalChunks="1"`, `fileName="test.mp4"` |

#### How It Was Fixed
`POST /api/upload-chunk` enforces an alphanumeric/hyphen/underscore allowlist on `uploadId`, validates integer chunk boundaries, restricts assembled extensions to approved video formats, and verifies directory/file containment inside `CHUNKS_DIR` and `UPLOADS_DIR`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Multipart request arrives at `POST /api/upload-chunk` (`server.ts:561`) with `uploadId="../../tmp_evil"` | Request enters handler |
| 2 | `cleanUploadId` is tested against `/^[a-zA-Z0-9_-]{1,80}$/` at `server.ts:569` | Regex rejects `..` and `/` characters |
| 3 | Temporary multer file is unlinked (`server.ts:570`) and HTTP `400` (`Invalid uploadId format`) is returned (`server.ts:571`) | **Handled Safely** |

#### Conclusion
**Fix Verified** - Live test confirmed `POST /api/upload-chunk` with `uploadId="../../tmp_evil"` immediately returns HTTP `400` without creating directories or writing chunks outside `CHUNKS_DIR`.

---

### 2. HLS Proxy Internal Network & IPv6-Mapped Address Blocking

#### Summary
| Field | Value |
|---|---|
| Issue Type | Internal Network Proxy Guard |
| Impact | High |
| Affected File | `server.ts:4102–4200, 4370–4410` |
| Test Scenario | `GET /api/proxy/hls` targeting `http://169.254.169.254/latest/meta-data/`, `http://127.0.0.1:3000/api/health`, `http://[::ffff:127.0.0.1]:3000/api/health`, `http://[::ffff:a9fe:a9fe]/latest/meta-data/`, `http://[0:0:0:0:0:ffff:7f00:1]:3000/api/health`, and `http://2130706433:3000/api/health` |

#### How It Was Fixed
`isBlockedIpAddress` expands IPv6 addresses into 8 16-bit groups via `expandIpv6Groups` before checking embedded IPv4 octets, catching WHATWG URL hex canonicalizations (`::ffff:7f00:1`, `::ffff:a9fe:a9fe`), loopback, link-local, unique-local, and NAT64 prefixes, while `fetchSafeWithRedirects` validates DNS lookups and every HTTP redirect hop before connecting.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `GET /api/proxy/hls?url=http%3A%2F%2F%5B%3A%3Affff%3A127.0.0.1%5D%3A3000%2Fapi%2Fhealth` enters `server.ts:4370` | URL passes to `assertSafeProxyTarget` |
| 2 | `new URL(rawUrl)` canonicalizes hostname to `[::ffff:7f00:1]`; `isBlockedProxyHost` delegates to `isBlockedIpAddress` (`server.ts:4144–4145`) | Host recognized as IPv6 |
| 3 | `expandIpv6Groups` produces `[0, 0, 0, 0, 0, 0xffff, 0x7f00, 0x0001]`; IPv4-mapped check (`server.ts:4168–4170`) extracts `127.0.0.1` and returns `true` | Target rejected |
| 4 | Error caught and HTTP `403` returned before any outbound `fetch` executes | **Handled Safely** |

#### Conclusion
**Fix Verified** - All six live proxy requests (metadata IPv4, loopback IPv4, IPv6-mapped loopback, IPv6-mapped metadata, expanded IPv6-mapped loopback, and decimal IPv4) returned HTTP `403`.

---

### 3. Public Custom VOD Record Cleanup & Database Rules Hardening

#### Summary
| Field | Value |
|---|---|
| Issue Type | Public PII Isolation & Write Authorization |
| Impact | Medium |
| Affected File | `src/context/BroadcastContext.tsx:3242`, `firebase-blueprint.json:61`, `firestore.rules:17–221` |
| Test Scenario | Creating a public `custom_vods` item as a viewer or reading another user's `poll_votes` document |

#### How It Was Fixed
Removed `uploaderEmail` from `custom_vods` creation and schema definitions, added `isVerifiedUser()` (`request.auth.token.email_verified == true`) to standard write rules, pinned immutable identity fields on updates, and restricted `poll_votes` reads (`get` and `list`) to the vote owner or verified admins.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client saves custom VOD metadata in `BroadcastContext.tsx:3242` | Payload omits `uploaderEmail` |
| 2 | Firestore write reaches `/custom_vods/{vodId}` rule (`firestore.rules:207–209`) | Enforces `isVerifiedUser()`, `isValidId(vodId)`, and `isValidCustomVod` key allowlist |
| 3 | Signed-in read on `/poll_votes/{voteId}` hits `firestore.rules:193–194` | Evaluates `resource.data.userId == request.auth.uid \|\| isAdmin()` |

#### Conclusion
**Fix Verified** - ESLint security rules check passed with `0 errors` and updated rules deployed cleanly via Firebase RPC.
