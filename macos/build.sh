#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="T3 Token HUD.app"
APP_DIR="${ROOT_DIR}/dist/${APP_NAME}"
BIN_DIR="${APP_DIR}/Contents/MacOS"
RES_DIR="${APP_DIR}/Contents/Resources"
PLIST_PATH="${APP_DIR}/Contents/Info.plist"
SRC_PATH="${ROOT_DIR}/macos/T3TokenHUD.swift"
BIN_PATH="${BIN_DIR}/T3TokenHUD"

mkdir -p "${BIN_DIR}" "${RES_DIR}"

echo "Compiling ${SRC_PATH} -> ${BIN_PATH} ..."
swiftc -O -framework AppKit -framework Foundation -framework SwiftUI -lsqlite3 -o "${BIN_PATH}" "${SRC_PATH}"

cat > "${PLIST_PATH}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>T3 Token HUD</string>
  <key>CFBundleDisplayName</key>
  <string>T3 Token HUD</string>
  <key>CFBundleIdentifier</key>
  <string>io.github.carlos0902.t3code-token-stats-hud</string>
  <key>CFBundleExecutable</key>
  <string>T3TokenHUD</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>T3TokenStatsRepoRoot</key>
  <string>${ROOT_DIR}</string>
</dict>
</plist>
EOF

codesign --force --deep --sign - "${APP_DIR}"
echo "Built ${APP_DIR}"

if [[ "${1:-}" == "--install" ]]; then
  DEST="/Applications/${APP_NAME}"
  rm -rf "${DEST}"
  cp -R "${APP_DIR}" "${DEST}"
  echo "Installed to ${DEST}"
fi
