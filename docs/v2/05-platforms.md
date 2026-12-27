# V2-12 · Windows, web and mobile compatibility

[Roadmap](ROADMAP.md) · [Player experience](02-player.md) · [Current packages](../../README.md) · [Native test gates](../../mobile/README.md)

## Baseline and direction

The Windows preview is a portable offline ZIP with a loopback launcher and a browser. Keep this reference working during migration. The target is a standalone Windows app with local web assets and a trusted online client when configured. Preserve a shared game UI, Blender assets, 2D fallback and a web experience that needs no installation.

Evaluate a Tauri 2/Rust shell using WebView2 against the existing launcher. Measure start time, memory, GPU compatibility, installed size, upgrades, accessibility and input latency. Choose a per-user NSIS installer first if validated. Consider MSI or a store package only if needed. Scope desktop work under `desktop/` and negotiate any changes to shared web transport, build profiles or [preview workflow](../../.github/workflows/preview-downloads.yml) separately.

## Installation and lifecycle

- Target supported Windows 10/11 x64 test environments, including a limited user, Arabic profile path and clean machine. Document tested OS builds and runtime prerequisites. Detect missing WebView2 and provide a trusted installation or repair path. Do not require a developer toolchain, manual local server or open console.
- Offer a clear install location, publisher, version, license review, required agreement, cancellation and optional shortcut. Support Start menu launch, repair where available, the Windows installed apps list and a real uninstaller. No administrator requirement for normal per-user use, automatic startup or unrelated permissions.
- Restrict native commands, filesystem scope, allowed destinations and external navigation. Never let arbitrary remote content call privileged shell functions. Validate deep links and invite IDs. Keep local training available without a network. Disable unsupported online controls with a recovery route.
- Verify code signing, timestamping, release provenance and separate signed update validation before distribution. Keep signing keys outside the repository. Stage compatible assets atomically. Reject tampering and unauthorized downgrades. Support recovery from an interrupted update without interrupting an active game.
- Remove managed files, shortcuts, private cache and credentials on uninstall. Document whether user-created games are kept and offer a deliberate deletion choice. Uninstalling must not delete the cloud account. Support logout, remote revocation and independent account deletion.

## Identity and platform boundary

Use the [V2-03 identity rules](02-player.md). For desktop use the system browser, an approved return URI, state and a one-time, short-lived exchange bound to the requesting app instance. Use authorization code and PKCE where supported. Verify provider responses on the server. Reject replay, altered redirect targets and callbacks for another instance. Never embed a provider secret or transfer durable credentials in URLs. Use an OS-protected credential store for native secrets. Rotate and revoke sessions without exposing raw tokens to UI scripts.

Preserve browser same-origin credentials and protections. Keep native client contracts separate. Avoid globally weakening Origin, Fetch Metadata, cookie or CORS checks to make an app work. Retain Android/iOS offline builds, native transport tests, verified-link behavior, portrait/landscape and account lifecycle. Keep existing release restrictions in place until separately reviewed.

## Distribution checklist

- Prepare Arabic/English terms, privacy and retention information, account deletion process, third-party notices and versioned consent evidence where needed. Separate optional choices from necessary terms. Review applicable markets, age rules and data handling with qualified counsel before release. Installer consent alone does not establish compliance.
- Inventory rights for models, textures, fonts, sounds, dependencies and bundled engines. Keep the initial offline Windows package engine-free as today. Before bundling Stockfish, review GPL obligations, distribution channel compatibility, exact corresponding source, build information and license delivery.
- Record tests of clean install, cancellation, protected user, offline startup, first launch, provider denial/return, two accounts, untrusted deep link, revoked session, interrupted upgrade, invalid signature, rollback, uninstall and reinstall. Include both Arabic and English. Distinguish emulator, simulator and physical-device results.
- Test the web client and existing Android/iOS profiles for regressions. Use each workspace's documented toolchain. Do not call an unsigned preview, simulator archive or local-only package a store-ready distribution.
