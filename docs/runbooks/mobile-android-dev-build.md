# Runbook: build the Android app and install it on a phone

How to go from a clean checkout to the Lifting Logbook app installed on an Android phone or
emulator, as a [development build](https://docs.expo.dev/develop/development-builds/introduction/).
A development build is the app's own native binary with
[`expo-dev-client`](https://docs.expo.dev/versions/latest/sdk/dev-client/) in it. Unlike Expo Go, it
can run native modules the app adds, such as Health Connect
([#2042](https://github.com/merickvaughn/lifting-logbook/issues/2042)). It loads its JavaScript from
the Metro dev server on the build machine, so the phone needs that machine running while you use it.
For daily use, a [release build](#release-build-runs-without-the-computer) has the JavaScript bundled
in and runs with no computer nearby (#3053).

The app's Android package name is `com.merickvaughn.liftinglogbook` (`android.package` in
[`apps/mobile/app.json`](../../apps/mobile/app.json)). It identifies the app on the phone and in any
store, and can't change once the app is published.

## How it is built, and why

| # | Choice | What it means |
|---|---|---|
| 1 | Built locally with [`npx expo run:android`](https://docs.expo.dev/more/expo-cli/#compiling) | Gradle runs on your machine. No account, no build minutes, no cost |
| 2 | Not [EAS Build](https://docs.expo.dev/build/introduction/) | EAS builds in Expo's cloud and can hold the signing keys there. It would need an Expo account and, past the free tier, a paid plan. The release build is local too (#3053). Revisit EAS for a second user, a store listing, or updates that don't need a USB cable |
| 3 | `android/` is generated, not committed | `expo run:android` runs [prebuild](https://docs.expo.dev/workflow/prebuild/), which writes `apps/mobile/android/` from `app.json`. The folder is gitignored, so `app.json` stays the one source of native settings |
| 4 | Development builds signed with the debug key | Prebuild puts Android's standard debug keystore at `apps/mobile/android/app/debug.keystore`. It is public, can only sign debug builds, and stays on the build machine: `*.keystore` and `*.jks` are gitignored in `apps/mobile/.gitignore` |
| 5 | Release builds signed with the app's own key, kept outside the repo | The config plugin [`apps/mobile/plugins/with-release-signing.js`](../../apps/mobile/plugins/with-release-signing.js) points the release build at a key named by four properties in `~/.gradle/gradle.properties`. See [Release build](#release-build-runs-without-the-computer) (#3053) |

## Prerequisites (once per machine)

1. **Node** 20.11.1 (`nvm use $(cat .nvmrc)` from the repo root).
2. **JDK 17**, with `JAVA_HOME` set. Check: `java -version` prints `17`.
3. **Android SDK** (install [Android Studio](https://developer.android.com/studio), or only its
   command-line tools), with `ANDROID_HOME` set and `platform-tools` on `PATH`. Check: `adb version`.
   On Windows, `ANDROID_HOME` is usually `C:\Users\<you>\AppData\Local\Android\Sdk`.
4. **On Windows only: CMake 3.31.6 from the SDK, and long paths on.** The native build compiles C++
   through CMake and ninja, and the object files it writes have paths of about 330 characters from
   `C:\Users\<you>\Git\lifting-logbook`, and still over 260 from a root as short as `C:\ll`. The
   CMake the build uses by default, 3.22.1, ships ninja 1.10.2, which fails on any path over 260
   characters (`Filename longer than 260 characters`); CMake 3.31.6 ships ninja 1.12.1, which
   handles long paths when Windows allows them. Install it (the `.bat` wrapper splits a package
   name on `;`, so pass it in a file):

   ```bash
   echo 'cmake;3.31.6' > cmake-package.txt
   "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager.bat" --package_file=cmake-package.txt
   rm cmake-package.txt
   ```

   Long paths must be on in Windows: `reg query HKLM\SYSTEM\CurrentControlSet\Control\FileSystem /v LongPathsEnabled`
   prints `0x1`. If not, turn them on as Microsoft describes in
   [Maximum path length limitation](https://learn.microsoft.com/en-us/windows/win32/fileio/maximum-file-path-limitation#enable-long-paths-in-windows-10-version-1607-and-later).
   Mapping a short drive letter with `subst` doesn't help: Gradle then sees the same files under
   two roots and stops with `this and base files have different roots`.

## Prepare the phone (once per phone)

1. On the phone, open **Settings → About phone** and tap **Build number** seven times to turn on
   Developer options ([Android's guide](https://developer.android.com/studio/debug/dev-options)).
2. In **Settings → System → Developer options**, turn on **USB debugging**.
3. Connect the phone to the build machine with a USB cable. On the phone, accept **Allow USB
   debugging?** for this computer.
4. Check that the machine sees it:

   ```bash
   adb devices -l
   ```

   The phone is listed as `device`. If it says `unauthorized`, accept the prompt on the phone.

## Build and install

From the repo root of a clean checkout:

```bash
npm ci
npx turbo run build --filter=@lifting-logbook/mobile^...
cd apps/mobile
npx expo prebuild --platform android
```

On Windows, point the build at CMake 3.31.6 before the first Gradle run. Create
`apps/mobile/android/local.properties`, which is per machine and stays out of git with the rest of
`android/`, holding this one line (with your user name):

```properties
cmake.dir=C\:/Users/<you>/AppData/Local/Android/Sdk/cmake/3.31.6
```

Then build and install:

```bash
npx expo run:android --device
```

The library build matters: the app loads `@lifting-logbook/api-client`, `types`, `view-models`,
`core` and `design-tokens` from their built `dist`. `--device` lists the connected phones and emulators to pick from. To skip the
menu, pass the device's name as that menu shows it, such as the phone's model or an emulator's
AVD name (`npx expo run:android --device pixel_8_api_36`), not its `adb devices` serial.
`npm run android -w @lifting-logbook/mobile` runs the same `expo run:android`.

The first Gradle build takes several minutes (about 4 on ANGSTROM-B); later ones are incremental.
When it finishes, the app is installed and opens with the development menu over it; tap **Continue**,
then close the menu. Metro keeps running in that terminal.

The app opens Metro at the build machine's network address, so it loads the JavaScript when the
phone is on the same Wi-Fi. If it isn't, or the app shows "Unable to load script", forward the port
over USB and reopen the app:

```bash
adb reverse tcp:8081 tcp:8081
```

The build talks to staging unless `EXPO_PUBLIC_APP_ENV` names another environment
([`apps/mobile/config.ts`](../../apps/mobile/config.ts)). To sign in, use the test account in
[`apps/mobile/README.md`](../../apps/mobile/README.md#environments).

## Day to day

- **JavaScript changes** reload on the phone while Metro runs. No rebuild is needed.
- **Open the app later** without rebuilding: start Metro with `npx expo start` in `apps/mobile`,
  connect the phone, run `adb reverse tcp:8081 tcp:8081`, and open the app on the phone.
- **Skip the native build in a new checkout when the device already has a current app.** It is
  current when `adb -s <serial> shell dumpsys package com.merickvaughn.liftinglogbook | grep lastUpdateTime`
  prints a time, and neither your branch nor anything merged since that time changes a native
  input. A native input is `apps/mobile/app.json`, `apps/mobile/plugins/`, `apps/mobile/patches/`
  or `apps/mobile/package.json`. Check with `git diff --name-only origin/main...HEAD` and
  `git log --since="<that time>" --name-only origin/main -- apps/mobile/app.json apps/mobile/plugins apps/mobile/patches apps/mobile/package.json`.
  If the app is current, the installed development build loads your checkout's JavaScript:
  ```bash
  npx turbo run build --filter=@lifting-logbook/mobile^...
  cd apps/mobile && npx expo start --dev-client --port <port>   # in the background
  adb -s <serial> reverse tcp:8081 tcp:<port>
  adb -s <serial> reverse tcp:<port> tcp:<port>   # only when <port> isn't 8081
  curl -s -o /dev/null --max-time 300 --retry 30 --retry-delay 2 --retry-connrefused "http://127.0.0.1:<port>/node_modules/expo-router/entry.bundle?platform=android&dev=true"
  adb -s <serial> shell monkey -p com.merickvaughn.liftinglogbook -c android.intent.category.LAUNCHER 1
  ```
  When `<port>` isn't 8081, the first forward only lets the build reach Metro's manifest. The bundle
  links in that manifest name Metro's own port, so the device must reach that port too, or the app
  shows "isn't responding" and then "Unable to load script". The second forward does that. Instead
  of it, you can open `http://10.0.2.2:<port>` from the development launcher's server list: on an
  emulator, `10.0.2.2` is the build machine, so it needs no forward. The `curl` line has Metro build
  the bundle before the app asks for it, which keeps the first load from timing out when memory is
  tight; `/index.bundle` returns 404 in this app, so use the `expo-router/entry.bundle` path
  ([#3455](https://github.com/merickvaughn/lifting-logbook/issues/3455)).
  Use a port no other checkout's Metro holds, or the app loads that checkout's code; on a shared
  machine, use the emulator lane's port. A native build on ANGSTROM-B leaves a Gradle daemon (2.7 GB) and a Kotlin compile daemon (1.1 GB)
  running after it ends; the Kotlin one exits only after two idle hours
  ([#3217](https://github.com/merickvaughn/lifting-logbook/issues/3217)).
- **Rebuild** after a change to `app.json`, a new native dependency, or an Expo upgrade: run
  `npx expo run:android --device` again. If native settings seem stale, regenerate the folder with
  `npx expo prebuild --clean --platform android`. That deletes `android/local.properties`, so on
  Windows write its `cmake.dir` line again before building.

## Release build (runs without the computer)

A development build needs Metro on the build machine. A release build has the JavaScript bundled in,
so the phone runs it anywhere, and it talks to production unless built for staging (#3053). It is
built locally, like the development build: no Expo account, no EAS, no store.

### The release key (once per build machine)

The key identifies the app to Android: a later build installs over the earlier one, keeping the
sign-in, only when the same key signed both. Keep it outside the repository and back it up.

1. Back up `~/.gradle/gradle.properties` if it exists (`cp ~/.gradle/gradle.properties ~/.gradle/gradle.properties.bak`).
2. Make the key, choosing a password (a password manager is a good place for it):

   ```bash
   keytool -genkeypair -v -storetype PKCS12 -keyalg RSA -keysize 2048 -validity 10000 \
     -alias lifting-logbook -keystore ~/.android/lifting-logbook-release.jks
   ```

3. Add four lines to `~/.gradle/gradle.properties` (on Windows, `C:\Users\<you>\.gradle\gradle.properties`),
   with forward slashes in the path:

   ```properties
   LIFTING_LOGBOOK_RELEASE_STORE_FILE=C:/Users/<you>/.android/lifting-logbook-release.jks
   LIFTING_LOGBOOK_RELEASE_STORE_PASSWORD=<password>
   LIFTING_LOGBOOK_RELEASE_KEY_ALIAS=lifting-logbook
   LIFTING_LOGBOOK_RELEASE_KEY_PASSWORD=<password>
   ```

4. Back up the `.jks` file and the password together, somewhere off this machine. Without them, the
   next build can't install over the one on the phone: uninstall it first (`adb uninstall
   com.merickvaughn.liftinglogbook`), which signs the app out but loses no logbook data, since that
   lives on the server.

A release build run without these properties stops with a message naming the missing ones, rather
than signing with the debug key.

### Build and install

With the Prerequisites above in place, from `apps/mobile`:

```bash
npm run android:release
```

This runs [`scripts/build-android-release.mjs`](../../apps/mobile/scripts/build-android-release.mjs):
prebuild, then `gradlew assembleRelease` with `EXPO_PUBLIC_APP_ENV=production`, and it prints the
APK's path, `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`. To build one for
staging, to try it with the test account, run `node scripts/build-android-release.mjs staging`.

Every build bundles the JavaScript again, because Gradle doesn't count `EXPO_PUBLIC_APP_ENV` as an
input and would otherwise package the bundle from a build for the other environment (#3102). The
script then reads the environment back from the APK's bundle and fails if it isn't the one asked
for. To check any APK yourself, from `apps/mobile`:

```bash
node scripts/apk-bundle-env.js android/app/build/outputs/apk/release/app-release.apk
```

It prints the environment and its API URL, such as `built for production (API https://lifting-logbook-prod-api-…)`.
Add `production` or `staging` after the path to make it fail on any other. Both API URLs are in every
bundle, so searching the APK for a URL proves nothing; the script reads the
`lifting-logbook-app-env=<environment>;` marker that the build puts in through `config.ts`. An APK
built before #3102 has no marker.

**Build from a short checkout path on Windows.** The release build compiles native code with CMake,
and in a deep checkout its object paths grow too long: CMake warns that they exceed
`CMAKE_OBJECT_PATH_MAX`, then ninja fails with `manifest 'build.ninja' still dirty after 100 tries`.
Clearing the `.cxx` folders doesn't help. On 2026-12-26 a checkout whose root path was 72
characters long built, and one at 79 characters failed (the root is the folder holding `apps/`, as
in `C:/Users/<you>/Git/lifting-logbook`). Build from the main checkout or a worktree with a short
name.

Install it on the phone over USB (see [Prepare the phone](#prepare-the-phone-once-per-phone)):

```bash
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

`-r` installs over the copy already there and keeps its sign-in. **The first release install on a
phone that has a development build fails** with `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, because the
development build is signed with the debug key. Uninstall it once, then install again:

```bash
adb uninstall com.merickvaughn.liftinglogbook
```

That signs the app out, so sign in again after the install; the logbook data is on the server and
isn't lost. Later release builds signed with the same key install over it with `-r`.

Open **Lifting Logbook** on the phone and sign in with the email code. Production sends a real
code to the account's email.

## Troubleshooting

| # | Symptom | Fix |
|---|---|---|
| 1 | `adb devices` lists nothing | Use a data cable, not a charge-only one; on the phone, set the USB mode to **File transfer**; re-accept USB debugging |
| 2 | The app opens to a red "Unable to load script" screen | Metro isn't reachable: start it (`npx expo start` in `apps/mobile`) and run `adb reverse tcp:8081 tcp:8081`. For Metro on another port, run both `adb -s <serial> reverse tcp:8081 tcp:<port>` and `adb -s <serial> reverse tcp:<port> tcp:<port>`, since the bundle links name Metro's own port ([Day to day](#day-to-day)) |
| 3 | `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | A build signed with another machine's debug key is installed. Uninstall it: `adb uninstall com.merickvaughn.liftinglogbook` |
| 4 | Gradle fails with `SDK location not found` | Set `ANDROID_HOME` in the environment Gradle runs in, or add `sdk.dir=` with the SDK path to `apps/mobile/android/local.properties` |
| 5 | A missing-module error for `@lifting-logbook/*` | Build the workspace libraries first (the turbo command above) |
| 6 | `ninja: error: Stat(...): Filename longer than 260 characters` in `buildCMakeDebug` (Windows) | The build used CMake 3.22.1's ninja. Install CMake 3.31.6 and add the `cmake.dir` line to `android/local.properties` (Prerequisites, step 4) |
| 7 | The build succeeds but the install fails with `cmd: Can't find service: package` | The emulator's system services have stopped, typically after it has run a long time. Restart the emulator, wait for `adb shell getprop sys.boot_completed` to print `1`, and run `npx expo run:android --device` again |
| 8 | A release build fails in CMake with `ninja: error: manifest 'build.ninja' still dirty after 100 tries` (Windows) | The checkout path is too long. Build from a shorter one ([Build and install](#build-and-install-1)) |
| 9 | A release build stops with `built for staging …, but production was asked for` | The bundle wasn't rebuilt. Delete `apps/mobile/android/app/build` and build again; if it repeats, file an issue against #3102 |
