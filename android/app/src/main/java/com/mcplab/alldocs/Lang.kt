package com.mcplab.alldocs

/** 폰 언어가 한국어면 앞, 아니면 뒤 — 화면(web/src/i18n.ts)과 같은 규칙 */
fun korean() = java.util.Locale.getDefault().language == "ko"
fun L(ko: String, en: String) = if (korean()) ko else en
