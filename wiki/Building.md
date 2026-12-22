# Building

Every push to `main` runs GitHub Actions (`.github/workflows/build.yml`), which builds, tests and publishes release `v1.0.N`,
where N is the workflow's run number. Every release is kept.

| Job | Runs on | What it does |
|---|---|---|
| HFS plugin | Ubuntu | Checks every script, installs the current HFS, runs the plugin in it with the stock theme and checks the pages, the sign-in, the catalog and the edit rights (`plugin/tests/stock-hfs.sh`) |
| Windows helper | Windows | Builds `MediaSuiteHelper.exe` and the tests with the C# compiler that ships with Windows, then runs the tests (a fake HFS and a fake MPC-HC on the same machine) |
| Android app | Ubuntu | Builds the APKs with Gradle, signed with the release key from the repository's secrets |
| Release | Ubuntu | Packs the plugin zip with the helper inside it, and publishes the release |

## Building yourself

**Plugin**: nothing to build. Copy `plugin/media-suite` into HFS's `plugins` folder. To let the pages offer the helper, put
`MediaSuiteHelper.exe` and a `version.txt` (like `1.0.5`) in `plugin/media-suite/public/pc/`.

**Helper**: on Windows, `helper\build.bat 1.0.0` makes `helper\out\MediaSuiteHelper.exe` and `helper\out\Tests.exe`. No SDK needed.

**Android app**: in `android/`, `gradle assembleRelease` with JDK 17 or newer and the Android SDK. Without the signing key it's signed with the debug key.

## Signing key for your own fork

Set two repository secrets: `ANDROID_KEYSTORE_BASE64` (a keystore with a key named `hfsmediasuite`, base64-encoded) and
`ANDROID_KEYSTORE_PASSWORD` (the password of both the keystore and the key).
