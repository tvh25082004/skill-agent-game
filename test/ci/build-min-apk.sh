#!/usr/bin/env bash
# CI 用：用 Android build-tools 从零构建一个「真实可安装、可启动」的最小 APK。
# 纯自建，不下载任何第三方受版权的 APK。产物带一个 MAIN/LAUNCHER Activity，
# 签名后可被 `pm install` 接受、可被启动。
#
#   build-min-apk.sh <out.apk>
set -euo pipefail

OUT="${1:?usage: build-min-apk.sh <out.apk>}"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?ANDROID_SDK_ROOT/ANDROID_HOME not set}}"

BT="$(ls -d "$SDK"/build-tools/*/ 2>/dev/null | sort -V | tail -1)"
PLAT="$(ls -d "$SDK"/platforms/android-*/ 2>/dev/null | sort -V | tail -1)"
AJAR="${PLAT}android.jar"
[ -x "${BT}aapt2" ] || { echo "aapt2 not found under $BT"; exit 1; }
[ -f "$AJAR" ] || { echo "android.jar not found at $AJAR"; exit 1; }
echo "build-tools: $BT"
echo "platform:    $PLAT"

WORK="$(mktemp -d)"
PKG_DIR="$WORK/src/com/apkstart/citest"
mkdir -p "$PKG_DIR" "$WORK/res/values"

cat > "$WORK/AndroidManifest.xml" <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.apkstart.citest"
    android:versionCode="1" android:versionName="1.0">
  <uses-sdk android:minSdkVersion="21" android:targetSdkVersion="30"/>
  <application android:label="ApkStart CI Test" android:hasCode="true" android:debuggable="true">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
    </activity>
  </application>
</manifest>
EOF

cat > "$WORK/res/values/strings.xml" <<'EOF'
<resources><string name="app_name">ApkStart CI Test</string></resources>
EOF

cat > "$PKG_DIR/MainActivity.java" <<'EOF'
package com.apkstart.citest;
import android.app.Activity;
import android.os.Bundle;
import android.util.Log;
public class MainActivity extends Activity {
  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    Log.i("ApkStartCITest", "onCreate ok");
  }
}
EOF

echo "== aapt2 compile+link =="
"${BT}aapt2" compile --dir "$WORK/res" -o "$WORK/res.zip"
"${BT}aapt2" link -o "$WORK/base.apk" -I "$AJAR" \
  --manifest "$WORK/AndroidManifest.xml" -R "$WORK/res.zip" --auto-add-overlay

echo "== javac + d8 =="
mkdir -p "$WORK/classes"
javac -source 8 -target 8 -bootclasspath "$AJAR" -d "$WORK/classes" "$PKG_DIR/MainActivity.java"
mapfile -t CLASSES < <(find "$WORK/classes" -name '*.class')
"${BT}d8" --min-api 21 --output "$WORK" "${CLASSES[@]}"
( cd "$WORK" && zip -q base.apk classes.dex )

echo "== align + sign =="
keytool -genkeypair -keystore "$WORK/debug.ks" -storepass android -keypass android \
  -alias ci -dname "CN=ApkStart CI" -keyalg RSA -keysize 2048 -validity 3650 >/dev/null 2>&1
"${BT}zipalign" -f 4 "$WORK/base.apk" "$WORK/aligned.apk"
"${BT}apksigner" sign --ks "$WORK/debug.ks" --ks-pass pass:android --key-pass pass:android \
  --out "$OUT" "$WORK/aligned.apk"
"${BT}apksigner" verify "$OUT"
echo "built: $OUT ($(stat -c%s "$OUT" 2>/dev/null || wc -c < "$OUT") bytes)"
