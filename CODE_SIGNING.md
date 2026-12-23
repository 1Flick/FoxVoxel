# Code signing policy

**Windows Authenticode status: unsigned.** FoxVoxel is preparing an application to the SignPath Foundation. No certificate or endorsement has been granted. The current itch.io installer is not digitally signed.

* The updater uses a separate detached signature for release integrity. It is not an Authenticode certificate and cannot establish Windows publisher reputation. See [update policy](docs/updates.md).
* Project maintainer, committer, reviewer and designated release approver: [1Flick](https://github.com/1Flick). Outside changes require maintainer review. Repository and signing accounts must use MFA before participation.
* Only builds from reviewed source in the maintained GitHub repository are eligible. The default workflow builds an unsigned package. It never publishes a release or sends a signing request.
* If approved, signing will require manual review of the commit, workflow run, pinned dependencies, component notices, test results, version and installer metadata. The proposed signing target is the FoxVoxel NSIS installer only, not Electron or third-party binaries.
* Verify the returned Authenticode signature and timestamp before distribution. Reject unexpected publishers or modified artifacts. Publish a SHA-256 for each release. If an issue arises, suspend distribution, notify the signing service and investigate.
* [Privacy policy](PRIVACY.md) · [Downloads](https://1flick.itch.io/foxvoxel) · [Foundation terms](https://signpath.org/terms)
