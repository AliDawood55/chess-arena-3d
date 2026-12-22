# Disposable native device HTTPS harness

This is a local integration harness, not staging or production. It allows
the real device client to test the existing native protocol through TLS
without a public service, origin exceptions, database reuse or a generic
bridge. The normal server entry point remains unchanged.

## Isolation

- Explicit NODE_ENV=test and ARENA_NATIVE_DEVICE_TEST=1, exact APP_ORIGIN
  http://127.0.0.1:5173, no trusted proxy or metrics exposure.
- Dedicated PostgreSQL database and role arena_native_device_test,
  exact 127.0.0.1:55432 connection and no URL options. The separate compose
  file uses tmpfs storage. Do not point at another service or real database.
- Native TLS API on 127.0.0.1:8443; ordinary web API on 127.0.0.1:3000,
  with native routes disabled on the latter. Both use the disposable DB.
- No trust-all certificate setting. The operator creates a temporary
  certificate with an IP SAN for 127.0.0.1 and retains the private key
  outside the repository. The harness checks its validity and key pair.
  Do not disable Node, Android or Apple TLS verification.
- The existing Vite dev proxy may be used for the web replica (confirm
  its target is http://127.0.0.1:3000 and bind it only to loopback).
  These are not public HTTPS web-cookie settings.

## Operator setup (PowerShell, from the reviewed combined worktree)

Use a fresh worktree and a disposable Android emulator. Do not reuse
production or personal accounts. Stop any service occupying ports
3000, 5173, 8443 or 55432. Requires Node, npm, Docker and OpenSSL.

```powershell
$env:NODE_ENV = 'test'
$env:ARENA_NATIVE_DEVICE_TEST = '1'
$env:APP_ORIGIN = 'http://127.0.0.1:5173'
$env:ARENA_NATIVE_DEVICE_DB_PASSWORD = [guid]::NewGuid().ToString('N')
$env:DATABASE_URL = "postgresql://arena_native_device_test:$($env:ARENA_NATIVE_DEVICE_DB_PASSWORD)@127.0.0.1:55432/arena_native_device_test"
docker compose -p arena-native-device-test -f deploy/native-device-test.compose.yaml up -d --wait
npm ci
npm run build --workspace=@arena/api
node apps/api/scripts/migrate.mjs

$tlsDir = Join-Path ([System.IO.Path]::GetTempPath()) ("arena-native-tls-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tlsDir | Out-Null
$env:ARENA_DEVICE_TLS_KEY = Join-Path $tlsDir 'key.pem'
$env:ARENA_DEVICE_TLS_CERT = Join-Path $tlsDir 'cert.pem'
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=arena-device-test" -addext "subjectAltName=IP:127.0.0.1" -keyout $env:ARENA_DEVICE_TLS_KEY -out $env:ARENA_DEVICE_TLS_CERT
node apps/api/scripts/native-device-test.mjs
```

Windows: verify the temporary folder ACL is owner-only before key
creation. POSIX: use an owner-only directory and private-key mode 0600.
The certificate is public; never copy the private key into the APK.

Use a separate terminal with the reviewed combined web source to run
Vite bound to 127.0.0.1:5173. In the emulator test session, an explicitly
selected disposable serial can use `adb -s SERIAL reverse tcp:8443 tcp:8443`.
A native debug transport must independently allow the **exact**
https://127.0.0.1:8443 fixture and trust only the temporary certificate
for that test connection, with normal certificate/hostname verification.
The current mobile StagingOrigin and NativeHttps deliberately reject
this origin; the native owner must implement a separately gated,
reviewed test configuration. Do not broaden the staging origin parser,
add runtime origin overrides, trust all certificates or modify release
network security. No provider is registered by this harness.

After testing, stop the harness/Vite, remove the adb reverse mapping
(`adb -s SERIAL reverse --remove tcp:8443`), remove the disposable
container and tmpfs DB with `docker compose -p arena-native-device-test -f deploy/native-device-test.compose.yaml down`,
delete temporary key/cert and unset the test environment. No live email
delivery is configured; local mailbox tests remain separate.

## Evidence

The new API regression uses an ephemeral actual TLS certificate and
normal Node TLS validation, tests rejection of untrusted certificates,
guarded startup, native registration/game creation, ordinary web
visibility and revoked access. It uses CI's disposable PostgreSQL DB
instead of launching the operator harness. A passing test does not
establish emulator connectivity, Android/iOS trust configuration or
bridge caller isolation. No production listener or deployed domain.
