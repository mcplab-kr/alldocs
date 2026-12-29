# 다열어

폰에 깔아 둔 문서 뷰어를 다 지우고 이것 하나만 쓰려고 만든 안드로이드 앱입니다. ([In English](#in-english))

한글(hwp, hwpx), 워드(docx), 엑셀(xlsx), 파워포인트(pptx), PDF는 고쳐서 저장하고 메모와 답글도 달 수 있습니다. PDF는 원래 있던 글을 고치는 것이 아니라 그 위에 글과 형광펜, 그림을 더하고 쪽을 돌리거나 합칩니다. 도면, 전자책, 만화는 보기만 되고, 압축 파일은 열거나 풀 수 있습니다.

광고도 결제도 없고 팔 생각도 없습니다. 소스는 이 저장소에 전부 있습니다.

인터넷 권한을 아예 넣지 않아서 이 앱이 직접 문서를 인터넷으로 보낼 수 없습니다. '보내기'를 누르면 고른 앱으로 넘어갑니다. 앱이 쓰는 권한은 [AndroidManifest.xml](android/app/src/main/AndroidManifest.xml)에 적혀 있고, 여기에 인터넷이 없습니다. 배포한 설치 파일의 권한 목록에도 없습니다.

| 첫 화면 | 한글 문서에 메모와 답글 | 도면 |
|---|---|---|
| <img src="docs/1-home.png" width="250" alt="폰에 있는 문서가 최근 순서로 나온 첫 화면"> | <img src="docs/2-memo.png" width="250" alt="한글 문서의 문단에 메모와 답글을 단 화면"> | <img src="docs/3-cad.png" width="250" alt="집 평면도 도면을 연 화면"> |

그림 속 문서는 전부 설명용으로 지어낸 것입니다.

## 설치

안드로이드 12 이상, 64비트 폰(arm64)에서 돌아갑니다. 플레이스토어에는 없습니다.

1. [Releases](../../releases)에서 `alldocs-0.1.6.apk`(36.5MB)를 받습니다.
2. 받은 파일을 누르면 '출처를 알 수 없는 앱' 안내가 나옵니다. 받은 브라우저에 설치를 허용해 주세요.
3. 앱을 처음 켜면 '모든 파일 접근' 권한을 묻습니다. 폰 안의 문서를 찾아 목록으로 보여 주고, 문서 속 글을 찾고, 고친 문서를 저장하는 데 씁니다.

이 권한을 어디에 쓰는지는 공개된 소스에서 확인하실 수 있습니다. 직접 빌드하는 방법은 맨 아래에 있습니다. 직접 빌드해도 권한은 똑같이 묻습니다.

## 어디까지 되나

| 파일 | 보기 | 고쳐서 저장 | 메모와 답글 |
|---|---|---|---|
| 한글 hwp, hwpx | O | O | O |
| 워드 docx | O | O | O |
| 엑셀 xlsx | O | O | O |
| 파워포인트 pptx | O | O | O |
| PDF | O | 덧쓰기, 쪽 돌리기·합치기 | O |
| csv, 마크다운, 글자 파일 | O | O | X |
| 옛 엑셀 xls | O | xlsx로 바꿔 저장 | X |
| 옛 워드 doc, 옛 파워포인트 ppt, rtf, odt, odp | 글자만 | X | X |
| 도면 dwg, dxf | O | X | X |
| 전자책 epub, mobi, azw3 | O | X | X |
| 만화 (zip, rar, 7z 묶음) | O | X | X |

- 한글과 오피스 문서에 단 메모는 PC에서도 메모로 보입니다. 폰에서 메모와 답글을 달아 저장한 파일을 PC의 한글, 워드, 엑셀, 파워포인트로 다시 열어 확인했습니다. PDF에 단 메모와 답글은 파일 안에 제대로 저장됐는지 PDF를 읽는 프로그램 두 개(MuPDF, pypdf)로 확인했습니다.
- 고쳐서 저장할 때마다 바로 전 판을 앱 안에 남겨 둡니다. 문서마다 맨 처음 판 하나와 최근 다섯 판, 모두 여섯 판까지 되돌릴 수 있습니다.
- 압축은 안을 들여다보고 하나만 열 수도 있고 통째로 풀 수도 있습니다. 암호 걸린 zip도 풀립니다.
- 첫 화면에서 옆으로 밀면 다음 탭으로 넘어갑니다.

나온 지 4년 넘은 폰에서 재 보니 PDF는 0.2초, 한글은 1초에서 2초, 표가 많은 워드는 3초쯤 걸려 열렸습니다.

## 안 되는 것

- 암호 걸린 7z와 rar
- 전자서명이 든 문서에 메모 달기. 달면 서명이 깨지기 때문에 막아 뒀습니다.
- 복사 방지(DRM)가 걸린 전자책
- 한셀(.cell), 한쇼(.show)
- 영상과 음악. 압축 안에 들어 있으면 폰에 있는 다른 앱으로 넘깁니다.

PC에서 보는 것과 모양이 조금 다를 수 있습니다. 제출할 서류라면 보내기 전에 PC에서 한 번 더 보세요.

## 만든 방법

코드는 AI(클로드 코드)로 만들었고, 넣고 뺄 것은 사람이 정했습니다. 밑바탕은 공개 프로젝트 [OpenDocs](https://github.com/mindsurf0176/opendocs)입니다. 거기에 폰 화면과 메모, 도면, 만화, 압축 부분을 보탰습니다.

안 열리는 파일이 있으면 [Issues](../../issues)에 파일 종류와 증상을 남겨 주세요. 답이 늦을 수 있습니다.

## 쓴 부품과 라이선스

이 앱은 GPL-3.0으로 공개합니다. 도면을 읽는 부품이 GPL-3.0이라 앱 전체를 거기에 맞췄습니다. OpenDocs에서 온 부분에는 원래의 MIT 저작권 표시를 그대로 남겨 뒀습니다.

| 하는 일 | 부품 | 라이선스 |
|---|---|---|
| 밑바탕 | OpenDocs | MIT |
| 한글 hwp, hwpx | @rhwp/core | MIT |
| 워드, 엑셀, 파워포인트 화면 | @silurus/ooxml | MIT |
| 엑셀 저장 | exceljs, SheetJS(xlsx) | MIT, Apache-2.0 |
| PDF 보기 | PDF.js | Apache-2.0 |
| PDF 저장 | pdf-lib | MIT |
| 도면 읽기 | @mlightcad/libredwg-converter (GNU LibreDWG) | GPL-3.0 |
| 도면 화면 | @mlightcad/cad-simple-viewer, three.js | MIT |
| 전자책 | foliate-js | MIT |
| 압축 | libarchive-android, libarchive | Apache-2.0, BSD |
| 글꼴 | Pretendard | OFL-1.1 |

여기 없는 부품까지 전체 목록은 `web/THIRD-PARTY-LICENSES.md`와 앱의 '쓰인 공개 부품'에 있습니다. 앞의 문서에는 밑바탕인 OpenDocs의 PC판에만 쓰이는 부품도 섞여 있습니다.

본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다. 한글과컴퓨터와는 관계가 없습니다.

## 직접 빌드

Node.js 20 이상, pnpm 10, JDK 17, 안드로이드 SDK가 필요합니다. `JAVA_HOME`과 `ANDROID_HOME`을 먼저 잡아 주세요.

```bash
cd web && pnpm install && cd ..
bash build.sh
```

`android/app/build/outputs/apk/debug/`에 설치 파일이 생깁니다. 윈도우에서는 Git Bash로 돌리면 됩니다.

## In English

One Android app that opens the files people send you: Korean HWP/HWPX, Word, Excel, PowerPoint, PDF, DWG/DXF drawings, e-books, comics and archives. You can edit, save and comment on HWP/HWPX, DOCX, XLSX, PPTX and PDF. In PDF you add text, highlights and drawings on top, and rotate or merge pages; the existing text itself is not editable. Digitally signed files cannot be commented on, because that would break the signature. Older DOC and PPT files open as plain text only. No ads, no payments, and no internet permission. The interface is in Korean only.

It needs Android 12 or later on a 64-bit (arm64) phone. It is not on the Play Store, so get the APK from [Releases](../../releases). On first launch it asks for All files access. It uses that to list your documents, search inside them and save your edits. The code was written with Claude Code; a person decided what went in. It is built on top of OpenDocs (MIT) and licensed under GPL-3.0.
