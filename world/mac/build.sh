#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="dist/CodePal World.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
swiftc -O -target arm64-apple-macos14.0 -module-cache-path "$PWD/out/swift" mac/History.swift mac/main.swift -o "$app/Contents/MacOS/Foundry"
cp dist/index.html "$app/Contents/Resources/index.html"
cp mac/Info.plist "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$PWD/$app"
