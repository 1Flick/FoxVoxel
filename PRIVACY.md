# FoxVoxel desktop privacy

This describes the Windows desktop build. FoxVoxel does not require a cloud account. Webcam frames, microphone input and tracking are processed on the device. Your selected local skins, CPM models, images, recordings, bindings and settings can contain personal information. Do not include them in bug reports unless you intend to share them.

* Use the webcam and microphone controls to start or stop capture. Review automatic capture preferences before opening the app live. Global shortcuts may remain active while the app runs in the background.
* The local OBS overlay and controls use HTTP/WebSocket on the computer’s loopback interface (default: localhost:8417). Other local clients may access that service. Broadcasting, saving or publishing from OBS or sharing exports is controlled by you.
* The desktop server does not configure the hosted Supabase relay. Tracking models ship with the installer. Official cape listings and textures use MineSkin (api.mineskin.org) and Mojang (textures.minecraft.net); requested capes may be cached. These services receive ordinary web request data such as your IP and requested resource. Local uploads do not need that feature. See [MineSkin](https://mineskin.org/), [Microsoft privacy](https://privacy.microsoft.com/privacystatement) and [MediaPipe privacy](https://goo.gle/mediapipe-privacy).
* Your profile normally lives under %APPDATA%\FoxVoxel. Upgrades can reuse an earlier FlickVoxel or VTuber CPM profile or migrate data from the browser version. Local settings, recordings and exports can remain after uninstall. Back up anything you want to keep before clearing a profile or deleting exports.
* Download hosts have independent privacy policies. Use the [project page](https://1flick.itch.io/foxvoxel) for support. Do not post recordings or private data publicly.

