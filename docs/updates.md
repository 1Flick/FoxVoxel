# Desktop updates

The custom Windows x64 installer remains the entry point. Install fox.8 once (fox.5–7 may offer the installer on exit). Standard fox.8 installs check the public 1Flick/FoxVoxel stable release 8 seconds after startup and every 6 hours. Use System → Updates to opt out or check manually. Portable builds never activate updates.

For compatible hosts, the desktop app consumes only FoxVoxel-Web-VERSION.json.gz and its detached signature. The download is size-limited, SHA-256 checked and verified against the release key before activation and at boot. Renderer files are read in memory by the local HTTP server; no archive is extracted or run as a Windows installer. Preload, Electron, dependencies, the local server, native trackers, model versions and the updater itself are pinned to the installed host. A change to the host fingerprint requires the full installer. Windows security protections remain enabled. The release signature is not Authenticode.

On exit, a verified new version is queued atomically. The first run must complete app initialization. An interrupted first startup falls back at next launch; a renderer crash or a 60-second timeout during that trial requests a restart on the known good version. The rejected release is not reactivated. This restores app resources, not profile changes. Roll forward with a higher version to fix a faulty release.

## Release
1. Bump package and lockfile, installer notices and artifact restrictions. Use build.ps1 and verify both payloads. Commit web-only changes without editing the native runtime inputs when compatibility is intended.
2. On the maintainer workstation use tools/sign-update.ps1 -Installer PATH for the final reviewed EXE and the same command with -Web for the web package. Keep the private key outside the project. Do not initialize a new key. If using Authenticode, sign the EXE before creating the detached signature.
3. Draft vVERSION with both assets and both .sig files plus SHA256SUMS.txt. Compare the local and remote digests, test migration from fox.7 and web activation/recovery before publishing. Publish as stable. Verify public assets before updating itch.io. Only the installer is a manual Windows download.
