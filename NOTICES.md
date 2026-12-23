# Attribution and component scope

The project MIT license covers the FoxVoxel application code, not every file inside a Windows installer. Keep upstream notices with distributed copies.

- [Minecraft VTuber by Niam](https://github.com/niam-n/minecraft-vtuber), public reference 9adc448c71b86eb8d1d8ce76568de31cf68f5e5e and MC Skin VTuber Studio 1.2.1 collaboration. See LICENSE.
- [Custom Player Models by tom5454](https://github.com/tom5454/CustomPlayerModels), file format reference 8cdeda452a431adf7936911dafc8efdba41ac2e9; see LICENSE-CPM.txt.
- Monocraft by Idrees Hassan, SIL OFL 1.1, see src/fonts/Monocraft-LICENSE.txt.
- Electron 45.8.2 and Chromium: see LICENSE and LICENSES.chromium.html at the root of the Windows installation. Electron is a third-party runtime, not an independently authored FoxVoxel executable.
- three, fflate, ws, lil-gui (MIT), mediabunny (MPL-2.0), @mediapipe/tasks-vision (Apache-2.0). Versions, source tarballs and integrity values in package-lock.json. Third-party licenses remain in force. [MediaBunny sources](https://github.com/Vanilagy/mediabunny).
- MediaPipe task assets are separate upstream downloads. See scripts/get-models.js for their pinned Google URLs and hashes. They are not re-licensed by the project MIT license.
- NSIS and the Visual C++ toolchain build the Windows installer. Third-party code remains under its own terms. No other project's DLLs or executable files are submitted as signing targets.
- FoxVoxel is an independent project, not an official Mojang or Microsoft product.


## Optional desktop trackers
OpenSeeFace CPU: https://github.com/emilianavt/OpenSeeFace (BSD-2-Clause).
See resources/fox-engines/osf/LICENSE and Licenses; the embedded Python runtime and installed packages retain their license files under resources/fox-engines/python.
The NVIDIA AR runtime is an external dependency, not included. NVIDIA and NVIDIA Broadcast are trademarks of NVIDIA Corporation.
