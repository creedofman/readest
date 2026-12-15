#!/usr/bin/env python3
"""Apply the self-host Apple identity to the Readest tree (iOS + macOS only).

Idempotent. Run after every upstream merge, then commit the
result as the last commit on `selfhost`:

    python3 selfhost/rename.py           # apply
    python3 selfhost/rename.py --check   # exit 1 if anything is left to change

Android, Linux, IAP product IDs and tests are left alone on purpose.
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

OLD_ID, NEW_ID = "com.bilingify.readest", "com.hobbithomeschool.readest"
OLD_TEAM, NEW_TEAM = "J5W48D69VR", "52D9QF648D"
OLD_HOST, NEW_HOST = "web.readest.com", "readest.mndlr.com"
GOOGLE_SCHEME = "com.googleusercontent.apps.209390247301-ctpmep68ppfa56r1b8tr35e4qi4p60kq"

APP = Path("apps/readest-app")
TAURI = APP / "src-tauri"
APPLE = TAURI / "gen/apple"

# Every occurrence of OLD_ID / OLD_TEAM in these files is replaced.
# group.<id> and iCloud.<id> are covered by the OLD_ID replacement.
ID_FILES = [
    TAURI / "tauri.conf.json",
    TAURI / "Info-ios.plist",
    TAURI / "Info.plist",
    TAURI / "profiles/direct-entitlements.plist",
    APPLE / "project.yml",
    APPLE / "Readest.xcodeproj/project.pbxproj",
    APPLE / "Readest_iOS/Readest_iOS.entitlements",
    APPLE / "ReadestWidget/ReadestWidget.entitlements",
    APPLE / "ReadestWidget/WidgetSnapshot.swift",
    APPLE / "ShareExtension/ShareExtension.entitlements",
    APPLE / "ShareExtension/AppGroupBridge.swift",
    APPLE / "ShareExtension/ShareViewController.swift",
    TAURI / "plugins/tauri-plugin-native-bridge/ios/Sources/AppGroupBridge.swift",
    TAURI / "plugins/tauri-plugin-native-bridge/ios/Sources/ReadingWidgetWriter.swift",
    TAURI / "plugins/tauri-plugin-native-bridge/ios/Sources/NativeBridgePlugin.swift",
    TAURI / "plugins/tauri-plugin-native-bridge/src/platform/macos.rs",
    TAURI / "plugins/tauri-plugin-native-tts/ios/Sources/ColdReadAloud.swift",
    TAURI / "plugins/tauri-plugin-native-tts/ios/Sources/NativeTTSPlugin.swift",
    APP / "public/.well-known/apple-app-site-association",
    APP / "scripts/fix-ios-appstore-appgroup.sh",
    APP / "scripts/verify-ios-appstore-entitlements.sh",
]

# (file, regex, replacement): structural edits. Each pattern must match at most
# once; zero matches is fine (already applied).
BLOCK_EDITS = [
    # Associated domain and the https app link host.
    (APPLE / "Readest_iOS/Readest_iOS.entitlements", re.escape(f"applinks:{OLD_HOST}"), f"applinks:{NEW_HOST}"),
    (TAURI / "tauri.conf.json", re.escape(f'"host": "{OLD_HOST}"'), f'"host": "{NEW_HOST}"'),
    # CarPlay: entitlement needs Apple approval; drop it and the CarPlay scene.
    (APPLE / "Readest_iOS/Readest_iOS.entitlements",
     r"\s*<key>com\.apple\.developer\.carplay-audio</key>\s*<true/>", ""),
    (TAURI / "Info-ios.plist",
     r"\s*<key>CPTemplateApplicationSceneSessionRoleApplication</key>\s*<array>.*?</array>", ""),
    (TAURI / "Info-ios.plist", r"; retain the separate CarPlay role below\.", "."),
    # Native Sign in with Apple removed: drop the entitlement.
    (APPLE / "Readest_iOS/Readest_iOS.entitlements",
     r"\s*<key>com\.apple\.developer\.applesignin</key>\s*<array>.*?</array>", ""),
    # Google Drive OAuth scheme (no Google).
    (TAURI / "Info-ios.plist",
     r"\s*<!-- Google Drive OAuth.*?-->\s*<dict>\s*<key>CFBundleURLName</key>\s*"
     r"<string>com\.googleusercontent\.apps\.gdrive-oauth</string>.*?</dict>", ""),
    (TAURI / "tauri.conf.json",
     r',\s*\{\s*"scheme": \["' + re.escape(GOOGLE_SCHEME) + r'"\],\s*"appLink": false\s*\}', ""),
    (TAURI / "tauri.conf.json", r',\s*"' + re.escape(GOOGLE_SCHEME) + '"', ""),
]

# Leftover scan: anything in these Apple paths still carrying an old value fails.
SCAN_PATHS = [str(APPLE), ":(glob)" + str(TAURI / "plugins/*/ios/**"), str(TAURI / "*.plist"),
              str(TAURI / "profiles/*.plist"), str(TAURI / "tauri.conf.json"),
              str(APP / "public/.well-known/apple-app-site-association"),
              str(APP / "scripts/*ios*")]
SCAN_PATTERN = "|".join(re.escape(s) for s in
                        (OLD_ID, OLD_TEAM, f"applinks:{OLD_HOST}", GOOGLE_SCHEME, "carplay-audio"))


def transform(path: Path, text: str) -> str:
    if path in ID_FILES:
        text = text.replace(OLD_ID, NEW_ID).replace(OLD_TEAM, NEW_TEAM)
    for file, pattern, repl in BLOCK_EDITS:
        if file == path:
            text, n = re.subn(pattern, repl, text, flags=re.S)
            if n > 1:
                sys.exit(f"{path}: pattern matched {n} times, expected at most 1: {pattern}")
    return text


def main() -> None:
    os.chdir(Path(__file__).resolve().parent.parent)
    check = "--check" in sys.argv
    files = sorted(set(ID_FILES) | {f for f, _, _ in BLOCK_EDITS})
    pending = []
    for path in files:
        if not path.exists():
            sys.exit(f"missing file (upstream moved it?): {path}")
        old = path.read_text(encoding="utf-8")
        new = transform(path, old)
        if new != old:
            pending.append(path)
            if not check:
                path.write_text(new, encoding="utf-8")
    json.loads((TAURI / "tauri.conf.json").read_text(encoding="utf-8"))
    for path in pending:
        print(("would change " if check else "changed ") + str(path))

    scan = subprocess.run(["git", "grep", "-n", "-I", "-E", SCAN_PATTERN, "--", *SCAN_PATHS],
                          capture_output=True, text=True)
    if scan.returncode not in (0, 1):  # 1 = no match
        sys.exit(f"git grep failed ({scan.returncode}): {scan.stderr.strip()}")
    if scan.stdout:
        print("Old identity values remain in Apple files (new upstream file?):\n" + scan.stdout)
        sys.exit(1)
    if check and pending:
        sys.exit(1)


if __name__ == "__main__":
    main()
