# LAN native authentication deployment

The staged release is assembled from this working tree after tests. Run its `deploy.sh` as a legitimately authorized Docker user. It preserves the Compose project, PostgreSQL volume and ingress configuration, takes a private database backup, builds before replacing containers, and applies transactional migrations. No database or API ports are published. A dedicated external bridge supplies API outbound connectivity; PostgreSQL stays solely on the internal backend network. This is service-level outbound isolation, not a domain-filtering firewall.

Set these values in the existing private Ubuntu `.env` before enabling Google; do not copy credentials from another environment:

```dotenv
GOOGLE_OAUTH_CLIENT_ID=<Web OAuth client ID from the existing approved Google project>
ARENA_GOOGLE_ANDROID_CLIENT_ID=<Android OAuth client ID for the LAN package and signing SHA-1>
```

The staged Compose enables `ARENA_NATIVE_SOCIAL=1` and explicitly allows only `https://192.168.0.105:8446`. `NODE_ENV` stays `production`. The Web client secret is unnecessary for native ID-token authentication. Missing client IDs leave Google unavailable. Facebook remains disabled on LAN. The USB client's settings and Android OAuth registration must stay intact.

Register or verify Android package `com.royalarena.chess.debug.lan` and signing SHA-1 `4B:9D:8E:66:31:4A:22:24:73:B2:1A:58:74:B1:1C:69:90:E5:52:B5` in the same Google project as the Web client. The SHA-1 is from the actual debug signing report and must also match the produced APK verification. A real chooser/account test is still necessary; local synthetic-token tests cannot verify Google Cloud registration.

Rollback: retain the private backup path printed by deployment. Restore its `compose.yaml`, `Dockerfile.api`, `api/` and `web/` into the existing deployment, then `docker compose build api gateway` and `docker compose up -d --no-deps api gateway`. Do not run `down -v`. This authentication change adds no migration, so do not restore the database merely to roll back application code. Restore a database backup only through an explicitly authorized recovery process. Android rollback requires rebuilding the prior source/assets with a higher versionCode and the same signing key, then installing with `adb install -r`; do not uninstall or clear data.

Google implementation references: [Credential Manager](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation), [server verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).
