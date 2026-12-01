#!/usr/bin/env bash
# Builds dist-android/Progress-Logs.apk without Gradle or Android Studio.
# Needs (Ubuntu/Debian): apt install aapt dalvik-exchange zipalign apksigner android-sdk-platform-23 openjdk-17-jdk
# Run from anywhere:  bash android-shell/build-apk.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="$HERE/out"
ANDROID_JAR="${ANDROID_JAR:-$(ls /usr/lib/android-sdk/platforms/*/android.jar | sort | tail -1)}"
VERSION="$(node -p "require('$ROOT/package.json').version")"
# versionCode: 1.2.3 -> 10203 (must go up for every update you install over the old one)
CODE="$(node -p "v='$VERSION'.split('.').map(Number); v[0]*10000+(v[1]||0)*100+(v[2]||0)")"

echo "== Progress Logs $VERSION (versionCode $CODE)"

if [ "${SKIP_WEB:-0}" != "1" ]; then
  echo "== Building the web app"
  (cd "$ROOT" && npm run build >/dev/null)
fi

rm -rf "$OUT" && mkdir -p "$OUT/assets/public" "$OUT/classes"
cp -r "$ROOT/dist/." "$OUT/assets/public/"

sed -e "s/android:versionCode=\"[0-9]*\"/android:versionCode=\"$CODE\"/" \
    -e "s/android:versionName=\"[^\"]*\"/android:versionName=\"$VERSION\"/" \
    "$HERE/AndroidManifest.xml" > "$OUT/AndroidManifest.xml"

echo "== Packaging resources"
aapt package -f -M "$OUT/AndroidManifest.xml" -S "$HERE/res" -A "$OUT/assets" -I "$ANDROID_JAR" \
  -F "$OUT/base.apk" -0 arsc

echo "== Compiling Java"
# stubs/ holds compile-time stand-ins for newer Android classes; they're on the classpath only, not in the APK.
mkdir -p "$OUT/stubs"
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$ANDROID_JAR" \
  -d "$OUT/stubs" $(find "$HERE/stubs" -name '*.java')
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$ANDROID_JAR" -classpath "$OUT/stubs" \
  -d "$OUT/classes" $(find "$HERE/src" -name '*.java')
dalvik-exchange --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"
(cd "$OUT" && aapt add -f base.apk classes.dex >/dev/null)

echo "== Aligning and signing"
zipalign -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"
KS="$HERE/progresslogs-release.keystore"
PASS_FILE="$HERE/keystore-password.txt"
if [ ! -f "$KS" ]; then
  echo "   (creating a new signing key — keep $KS and its password safe)"
  head -c 18 /dev/urandom | base64 | tr -d '/+=' > "$PASS_FILE"
  keytool -genkeypair -keystore "$KS" -storetype PKCS12 -alias progresslogs -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$(cat "$PASS_FILE")" -keypass "$(cat "$PASS_FILE")" \
    -dname "CN=Progress Logs, O=Progress Logs" >/dev/null 2>&1
fi
mkdir -p "$ROOT/dist-android"
APK="$ROOT/dist-android/Progress-Logs.apk"
apksigner sign --ks "$KS" --ks-key-alias progresslogs --ks-pass "file:$PASS_FILE" \
  --min-sdk-version 24 --out "$APK" "$OUT/aligned.apk"
apksigner verify --min-sdk-version 24 "$APK"
rm -f "$APK.idsig"
echo "== Done: $APK ($(du -h "$APK" | cut -f1))"
