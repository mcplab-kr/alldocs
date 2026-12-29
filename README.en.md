# Dayeoreo (다열어)

An Android app I made so I could delete every document viewer on my phone and keep one. ([한국어](README.md))

It opens, edits and saves Korean HWP/HWPX files, Word (docx), Excel (xlsx) and PowerPoint (pptx), and you can leave comments and replies in them. In PDFs you add text, highlights and drawings on top, and rotate or merge pages; the text already on the page can't be changed. CAD drawings, e-books and comics are view only. Archives can be browsed or extracted.

No ads, no payments, nothing to sell. All the source is in this repository.

The app doesn't have the internet permission, so it can't upload your documents by itself. When you tap Share, the file goes to the app you pick. The permissions are listed in [AndroidManifest.xml](android/app/src/main/AndroidManifest.xml), and the internet isn't there. It isn't in the released APK either.

The name means "opens everything" in Korean. The app shows Korean on phones set to Korean and English on all others.

| Home | Comments in a Korean HWP file | Floor plan |
|---|---|---|
| <img src="docs/en-1-home.png" width="250" alt="Home screen listing documents on the phone, newest first"> | <img src="docs/en-2-memo.png" width="250" alt="A comment and a reply on a line of a Korean HWP document"> | <img src="docs/en-3-cad.png" width="250" alt="A house floor plan open in the app"> |

Every document in the pictures was made up for the screenshots.

## Install

It runs on Android 12 or later, on 64-bit (arm64) phones. It isn't on Google Play yet.

1. Get `alldocs-0.1.7.apk` (36.5MB) from [Releases](../../releases).
2. Tap the file. Android will warn you about apps from unknown sources; allow the browser you downloaded it with.
3. On first launch the app asks for All files access. It uses that to list your documents, search inside them and save your edits.

## What works

| File | View | Edit and save | Comments and replies |
|---|---|---|---|
| HWP, HWPX | Yes | Yes | Yes |
| DOCX | Yes | Yes | Yes |
| XLSX | Yes | Yes | Yes |
| PPTX | Yes | Yes | Yes |
| PDF | Yes | Add on top, rotate, merge | Yes |
| CSV, Markdown, text | Yes | Yes | No |
| Old Excel (xls) | Yes | Saves as xlsx | No |
| Old Word and PowerPoint (doc, ppt), rtf, odt, odp | Text only | No | No |
| DWG, DXF | Yes | No | No |
| EPUB, MOBI, AZW3 | Yes | No | No |
| Comics (zip, rar, 7z) | Yes | No | No |

- Comments you add on the phone show up as comments on a PC. I saved files from the phone and reopened them in desktop Hangul, Word, Excel and PowerPoint to check.
- Every time you save, the app keeps the previous version: the very first one and the last five.
- You can look inside zip, rar and 7z archives, open a single file or extract everything. Password-protected zip files open too.
- The home screen lists the documents on your phone, newest first. Swipe sideways to change tabs.

## What doesn't

- Password-protected 7z and rar
- Comments on digitally signed files. A comment would break the signature, so the app won't add one.
- E-books with DRM
- Hancom spreadsheet and slide files (.cell, .show)
- Video and music. If they are inside an archive, the app hands them to another app on your phone.

Pages can look a little different from a PC. If it's something you have to hand in, check it on a PC first.

## Tell me what breaks

If a file won't open or looks wrong, that's what I most want to hear about. Open an [issue](../../issues) or email mcplab.studio@gmail.com with the file type and what happened. Please don't send private documents. If something in the English sounds odd, tell me that too.

## How it was made

The code was written with AI (Claude Code). I decided what went in and what stayed out. It starts from the open-source project [OpenDocs](https://github.com/mindsurf0176/opendocs); I added the phone screens, comments, CAD, comics and archives.

The app is GPL-3.0 because the DWG reader is. Parts that came from OpenDocs keep their MIT notice. The full list of components is in the [Korean README](README.md) and in `web/THIRD-PARTY-LICENSES.md`.

This product was developed with reference to the published Hancom HWP file format documentation. It is not affiliated with Hancom.

To build it you need Node.js 20+, pnpm 10, JDK 17 and the Android SDK. Set `JAVA_HOME` and `ANDROID_HOME`, then:

```bash
cd web && pnpm install && cd ..
bash build.sh
```

The APK ends up in `android/app/build/outputs/apk/debug/`. On Windows, run it from Git Bash.
