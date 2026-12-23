# Windows updates

The installed desktop app checks the public 1Flick/FoxVoxel GitHub Releases feed 8 seconds after launch and every six hours. It ignores drafts, pre-releases, same or older builds and unofficial URLs. No releases means there is nothing to install. Use **Sistema → Atualizações** to disable automatic updates or check manually. The preference is local to the installation, not a skin or imported profile.

The updater checks the detached RSA/SHA-256 signature binding the release version, filename, length and SHA-256. It stages the verified Windows installer in the current user's local app data and checks it again before opening it through the Windows shell on exit. The NSIS wizard only skips the welcome/finish pages for this update location and an existing default installation. It waits for the app to release its files. No forced restart during a live session. Windows may still require confirmation. This signature is not Windows Authenticode. Developers and portable users can install manually.

## Publishing a reviewed update

1. Bump package and lockfile versions, the desktop notices and installer artifact restrictions. Use the verified Windows workflow; review the source and installer before distribution. If using Authenticode, complete that step first.
2. On the designated release workstation run PowerShell 7: `pwsh -File tools/sign-update.ps1 -Installer "dist/FoxVoxel-Setup-VERSION-x64.exe"`. This requires the maintainer's local non-exportable Windows CNG key. Never store private keys or credentials in Git. The public key in electron/update-key.pem is the trust anchor. A new key requires a manual migration if the previous key is lost. Do not initialize a new key for each build.
3. Publish exactly the final EXE and its .exe.sig to a stable GitHub Release tagged vVERSION (example v1.2.1-fox.5), not a source-only tag. Verify the GitHub asset digest against the local EXE and test the release before updating itch.io. Rebuilding or modifying the EXE invalidates the signature.
4. Users on fox.4 or earlier install fox.5 manually once. To withdraw a bad update, remove it from distribution and publish a fixed version with a higher build number.
