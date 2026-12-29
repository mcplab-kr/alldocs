#!/bin/bash
# 화면(web)을 묶어 앱 자산에 넣고 시험용 설치 파일을 만든다.
# 먼저: Node.js 20+, pnpm 10, JDK 17, 안드로이드 SDK(ANDROID_HOME) · web 폴더에서 pnpm install
set -e; cd "$(dirname "$0")"
( cd web && npx tsc --noEmit && npx vite build )
A=android/app/src/main/assets/web
rm -rf "$A"; mkdir -p "$A"
cp -R web/dist/. "$A"/
rm -rf "$A/licenses" "$A/manifest.webmanifest"
cd android && bash gradlew "${1:-:app:assembleDebug}"
