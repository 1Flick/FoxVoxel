# FoxVoxel

[Download for Windows x64](https://1flick.itch.io/foxvoxel) · [Privacy](PRIVACY.md) · [Code signing policy](CODE_SIGNING.md) · [Build from source](#build-on-windows-x64)

FoxVoxel turns a Minecraft skin or Custom Player Models avatar into a webcam-driven VTuber for OBS. It tracks your face, gaze and pose locally. Tune each avatar separately, paint expressions, trigger CPM gestures with hotkeys and capture a transparent overlay without putting the raw camera feed on stream.

![FoxVoxel](src/FoxVoxel.png)

### Quick start

1. Install FoxVoxel, or build from source. Use the starter fox or load a PNG, `.cpmproject` or `.cpmmodel`. Some native CPM effects may differ from Minecraft.
2. Start the camera, face forward and calibrate. Choose the body parts to track. Audio input is optional.
3. In OBS add a Browser Source at `http://localhost:8417/overlay`. Keep FoxVoxel open. Review global shortcuts before streaming.
4. Uninstall from Windows Settings → Apps. Your profile and recordings are separate.

**Português:** [Baixe o instalador](https://1flick.itch.io/foxvoxel), abra a raposinha ou carregue a sua skin, ligue a câmera e calibre. No OBS, crie uma fonte Navegador com o endereço acima.

### Tracking and updates

**Profundidade** is on by default and stored per avatar. Turn it off to use the original arm solver. **Completo** toggles body parts without overriding this preference.

Standard Windows installations from 1.2.1-fox.5 check for [verified updates](docs/updates.md) and install on exit. Update from older versions manually once. Windows SmartScreen can still appear: Windows code signing is not yet approved.

### Build on Windows x64

Use a clean checkout, PowerShell 7, Node.js 24 or 26 with npm, Visual Studio 2022 C++ build tools (x86/x64 + Windows SDK) and 7-Zip installed in Program Files. Run:

```powershell
pwsh -NoProfile -File build.ps1
```

The script restores locked dependencies, runs the tests, verifies four Google MediaPipe models and two tool archives against pinned hashes, builds the native installer controls, stages the Electron app and compiles and tests the NSIS package. The unsigned installer is written to `dist/`. Use a fresh checkout for every build. Do not use development builds as signed releases. Release 1.2.1-fox.4 on itch.io predates this source packaging revision: the new build aligns PE metadata, adds notices and does not reproduce the old binary hash.

For a browser-only local test: `npm ci --ignore-scripts`, `npm run check`, `npm run models`, then `npm start`. Do not run the desktop app on the same port at the same time. Development profiles, local recordings, private models, signing keys and generated binaries are not source inputs.

### Credits

Developed by 1Flick using Niam’s [Minecraft VTuber](https://github.com/niam-n/minecraft-vtuber) and MC Skin VTuber Studio collaboration. Thanks to tom5454 for [Custom Player Models](https://github.com/tom5454/CustomPlayerModels). See [MIT license](LICENSE) and [notices](NOTICES.md). Contributions from outside the maintainer team require review. Please use synthetic examples, not private recordings, for test cases.
