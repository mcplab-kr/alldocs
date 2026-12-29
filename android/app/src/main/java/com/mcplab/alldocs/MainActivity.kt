package com.mcplab.alldocs

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream

class MainActivity : ComponentActivity() {
    private lateinit var box: FrameLayout
    private var web: WebView? = null
    private lateinit var docs: Docs
    private lateinit var bridge: Bridge
    private var full = false; private var keys = false
    private var tts: TextToSpeech? = null
    private var pickTok: Any? = null
    private var chooser: ValueCallback<Array<Uri>>? = null

    private companion object { const val HOST = "appassets.androidplatform.net"; const val BASE = "https://$HOST/web/"
        // 문서 속에 숨은 프로그램이 돌지 못하게, 앱 안 것만 쓰게 묶는다
        const val CSP = "default-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' blob: data:; img-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'self' blob: data:; object-src 'none'; form-action 'none'"
    }

    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val i = r.data; val uris = ArrayList<Uri>(); i?.clipData?.let { c -> for (k in 0 until c.itemCount) uris.add(c.getItemAt(k).uri) } ?: i?.data?.let { uris.add(it) }
        chooser?.let { it.onReceiveValue(uris.toTypedArray()); chooser = null; return@registerForActivityResult }
        val tok = pickTok
        Thread { val out = JSONArray(); var err: String? = null
            uris.forEach { u -> try { out.put(docs.need(docs.fromUri(u, i!!.flags)).json()) } catch (t: Throwable) { err = t.message } }
            emit("pick", JSONObject().put("tok", tok).also { if (err != null && out.length() == 0) it.put("err", err) else it.put("ok", out) }) }.start()
    }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        docs = App.docs(this); bridge = Bridge(this, docs)
        box = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.bg)) }; setContentView(box)
        window.setDecorFitsSystemWindows(false)
        window.isNavigationBarContrastEnforced = false   // 폰은 밝게·앱은 어둡게일 때 단추 줄만 희뿌옇게 뜨던 것
        box.setOnApplyWindowInsetsListener { v, w ->
            val s = w.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()); val k = w.getInsets(WindowInsets.Type.ime())
            if (full) { v.setPadding(0, 0, 0, k.bottom); emit("inset", edges(w, k.bottom)) } else v.setPadding(s.left, s.top, s.right, maxOf(s.bottom, k.bottom))
            WindowInsets.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { web?.evaluateJavascript("(window.__adBack?window.__adBack():false)") { if (it != "true") moveTaskToBack(true) } ?: finish() }
        })
        makeWeb(); if (!take(intent, true)) load("index.html")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun makeWeb() {
        val w = WebView(this); web = w
        w.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false; textZoom = 100; setSupportZoom(false); mediaPlaybackRequiresUserGesture = false }
        w.setBackgroundColor(getColor(R.color.bg)); w.overScrollMode = View.OVER_SCROLL_NEVER; w.isVerticalScrollBarEnabled = true
        w.addJavascriptInterface(bridge, "ADNative")
        w.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? = if (r.url.host == HOST) serve(r.url) else null
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean { if (r.url.host == HOST || (!r.isForMainFrame && r.url.scheme == "blob")) return false; if (r.hasGesture()) link(r.url.toString()); return true }
            override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
                box.removeView(v); v.destroy(); web = null; makeWeb(); load("index.html?gone=1"); return true          // 너무 큰 문서로 화면이 죽어도 앱은 산다
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                chooser?.onReceiveValue(null); chooser = cb
                return try { picker.launch(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.mode == FileChooserParams.MODE_OPEN_MULTIPLE)); true } catch (_: ActivityNotFoundException) { chooser = null; false }
            }
            override fun onConsoleMessage(m: android.webkit.ConsoleMessage): Boolean { android.util.Log.i("alldocs-web", "${m.message()} @${m.sourceId()}:${m.lineNumber()}"); return true }
        }
        if (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        box.addView(w, FrameLayout.LayoutParams(-1, -1))
    }
    /** 시험판에서만: 화면만 고칠 때 앱을 다시 안 만들고 이 폴더 것을 먼저 쓴다 */
    private val dev: File? by lazy { if (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) File("/data/local/tmp/alldocs").takeIf { it.isDirectory } else null }
    private fun asset(p: String): InputStream { dev?.let { val f = File(it, p); if (f.exists()) return f.inputStream() }; return assets.open(p) }
    private fun load(p: String) { web?.loadUrl(BASE + p) }

    // ── 화면이 달라는 것 내주기 ─────────────────────────────
    private fun ok(mime: String, s: InputStream, vararg h: Pair<String, String>) = WebResourceResponse(mime, if (mime.startsWith("text/") || mime.endsWith("javascript")) "utf-8" else null, 200, "OK", hashMapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff").apply { h.forEach { put(it.first, it.second) } }, s)
    private fun no(code: Int, why: String) = WebResourceResponse("text/plain", "utf-8", code, "No", hashMapOf("Cache-Control" to "no-store"), ByteArrayInputStream(why.toByteArray()))
    private fun mime(n: String) = when (Docs.extOf(n)) { "html" -> "text/html"; "js", "mjs" -> "text/javascript"; "css" -> "text/css"; "wasm" -> "application/wasm"; "svg" -> "image/svg+xml"; "png" -> "image/png"; "jpg", "jpeg" -> "image/jpeg"; "webp" -> "image/webp"; "gif" -> "image/gif"; "bmp" -> "image/bmp"; "avif" -> "image/avif"; "heic" -> "image/heic"; "woff2" -> "font/woff2"; "ttf" -> "font/ttf"; "json", "webmanifest" -> "application/json"; "txt" -> "text/plain"; else -> "application/octet-stream" }

    private fun serve(u: Uri): WebResourceResponse = try {
        val s = u.pathSegments
        when (s.firstOrNull()) {
            "web" -> { val p = s.joinToString("/"); val m = mime(p); val keep = "Cache-Control" to (if (p.startsWith("web/assets/")) "max-age=31536000, immutable" else "no-cache")
                if (m == "text/html") ok(m, asset(p), "Content-Security-Policy" to CSP) else ok(m, asset(p), keep) }
            "f" -> { val d = docs.need(s[1].toLong()); ok("application/octet-stream", d.file.inputStream(), "Content-Length" to "${d.file.length()}", "X-Mtime" to "${d.file.lastModified()}") }
            "z" -> if (u.getQueryParameter("w") != null) ok("image/jpeg", ByteArrayInputStream(bridge.thumb(s[1].toLong(), s[2].toInt(), 240)), "Cache-Control" to "max-age=3600") else { val ar = bridge.archiveOf(s[1].toLong(), true); val i = s[2].toInt(); ok(mime(ar.items[i].name), ar.open(i), "Cache-Control" to "max-age=3600") }
            "p" -> ok("image/jpeg", ByteArrayInputStream(bridge.pdfOf(s[1].toLong()).page(s[2].toInt(), u.getQueryParameter("w")?.toInt() ?: 1080)), "Cache-Control" to "max-age=600")
            "c" -> Covers.make(docs.need(s[1].toLong()), File(cacheDir, "cover"))?.let { ok("image/jpeg", it.inputStream(), "Cache-Control" to "max-age=86400") } ?: no(404, "")
            "t" -> { val d = docs.need(s[1].toLong()); ok("text/plain", ByteArrayInputStream(Extract.text(d.file, d.ext, 3_000_000).toByteArray())) }
            else -> no(404, "")
        }
    } catch (t: Throwable) {
        if (u.pathSegments.firstOrNull() != "web") android.util.Log.w("alldocs", "내주기 실패 ${u.path}", t)
        no(if (t is java.io.FileNotFoundException) 404 else 500, if (t is Extract.Unsupported || t is IllegalStateException) t.message ?: "" else L("파일을 읽지 못했습니다", "Couldn't read the file"))
    }

    fun emit(ev: String, o: JSONObject) { val js = "window.__ad&&window.__ad(${JSONObject.quote(ev)},${o.toString().replace("\u2028", " ").replace("\u2029", " ")})"; runOnUiThread { web?.evaluateJavascript(js, null) } }

    // ── 다른 앱에서 '이 앱으로 열기' ────────────────────────
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); setIntent(i)
        web?.evaluateJavascript("(window.__adDirty?window.__adDirty():false)") { dirty ->
            if (dirty == "true" && uris(i).isNotEmpty()) AlertDialog.Builder(this).setMessage(L("지금 고치던 문서를 아직 저장하지 않았습니다. 새 문서를 열까요?", "The document you were editing isn't saved. Open the new one anyway?")).setPositiveButton(L("새 문서 열기", "Open new")) { _, _ -> take(i, false) }.setNegativeButton(L("계속 고치기", "Keep editing"), null).show()
            else take(i, false) }
    }
    @Suppress("DEPRECATION")
    private fun uris(i: Intent?): List<Uri> = when (i?.action) {
        Intent.ACTION_VIEW, Intent.ACTION_EDIT -> listOfNotNull(i.data)
        Intent.ACTION_SEND -> listOfNotNull(i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
        Intent.ACTION_SEND_MULTIPLE -> i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: emptyList()
        else -> emptyList()
    }.filter { it.scheme == "content" && it.authority != "com.mcplab.alldocs.share" }
    private fun take(i: Intent?, first: Boolean): Boolean {
        val u = uris(i); if (u.isEmpty()) return false
        if (first && i!!.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
        Thread { try { val ids = u.map { docs.fromUri(it, i!!.flags) }; var d = docs.need(ids[0])
                if (d.kind == "zip" && d.ext == "zip" && runCatching { Archive.looksComic(d.file) }.getOrDefault(false)) { docs.setKind(d.id, "comic"); d = docs.need(d.id) }
                runOnUiThread { load(if (ids.size == 1) "${Docs.pageOf(d.kind, d.ext)}?id=${d.id}" else "index.html") } }
            catch (t: Throwable) { android.util.Log.w("alldocs", "받기 실패", t); runOnUiThread { load("index.html?bad=1") } } }.start()
        return true
    }

    // ── 부탁 들어주기 ───────────────────────────────────────
    fun info(): JSONObject = JSONObject().put("version", packageManager.getPackageInfo(packageName, 0).versionName).put("all", Environment.isExternalStorageManager())
        .put("dark", resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES).put("font", resources.configuration.fontScale.toDouble())
        .put("phone", "${Build.MANUFACTURER} ${Build.MODEL} · ${L("안드로이드", "Android")} ${Build.VERSION.RELEASE}").put("inset", edges(windowManager.currentWindowMetrics.windowInsets, 0))
    /** 폰 막대·카메라 구멍이 차지하는 네 변(화면 단위). 전체화면에서는 껍데기가 여백을 안 주니 화면이 이 값으로 비켜야 한다. ime = 이미 올려 둔 자판 높이 */
    private fun edges(w: WindowInsets, ime: Int): JSONObject { val i = w.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()); val k = resources.displayMetrics.density.toDouble()
        return JSONObject().put("top", i.top / k).put("bottom", maxOf(0, i.bottom - ime) / k).put("left", i.left / k).put("right", i.right / k) }
    fun askAll() = runOnUiThread { try { startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName"))) } catch (_: ActivityNotFoundException) { startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) } }
    fun pick(tok: Any?, many: Boolean) = runOnUiThread { pickTok = tok; picker.launch(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)) }
    fun link(url: String) = runOnUiThread { val u = Uri.parse(url); if (u.scheme in setOf("https", "http", "mailto")) try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: ActivityNotFoundException) { } }
    /** 만든 이에게 메일 — 메일 앱에 글만 채워 넘긴다(보내는 건 사람이). 메일 앱이 없으면 주소를 복사해 준다 */
    fun mail(to: String, title: String, text: String) = runOnUiThread {
        try { startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$to?subject=${Uri.encode(title)}&body=${Uri.encode(text)}")).putExtra(Intent.EXTRA_EMAIL, arrayOf(to)).putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, text)) }
        catch (_: ActivityNotFoundException) { getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText(L("메일 주소", "Email address"), to)); emit("nomail", JSONObject().put("to", to)) } }
    fun share(d: Docs.Doc) = runOnUiThread { val u = ShareProvider.uri(d.id); val i = Intent(Intent.ACTION_SEND).setType(contentResolver.getType(u)).putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); i.clipData = android.content.ClipData.newRawUri(d.name, u); startActivity(Intent.createChooser(i, L("보내기", "Share"))) }

    /** 이 앱이 못 여는 파일(소리·영상 따위)을 다른 앱에 건넨다 */
    fun other(d: Docs.Doc) { val u = ShareProvider.uri(d.id); val i = Intent(Intent.ACTION_VIEW).setDataAndType(u, contentResolver.getType(u)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); i.clipData = android.content.ClipData.newRawUri(d.name, u)
        runOnUiThread { try { startActivity(Intent.createChooser(i, L("다른 앱으로 열기", "Open with")).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(componentName))) } catch (_: ActivityNotFoundException) { } } }
    /** 화면 방식: full 전체화면 · bars 위아래 막대 보이기 · awake 안 꺼짐 · bright 밝기(-1 원래대로) · rotate · keys 볼륨키 넘김 */
    fun view(o: JSONObject) = runOnUiThread {
        val c = window.insetsController
        if (o.has("full")) { full = o.getBoolean("full"); box.requestApplyInsets(); if (!full) c?.show(WindowInsets.Type.systemBars()) }
        if (o.has("bars")) { c?.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE; if (o.getBoolean("bars")) c?.show(WindowInsets.Type.systemBars()) else c?.hide(WindowInsets.Type.systemBars()) }
        if (o.has("awake")) { if (o.getBoolean("awake")) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        if (o.has("bright")) window.attributes = window.attributes.apply { screenBrightness = o.getDouble("bright").toFloat() }
        if (o.has("keys")) keys = o.getBoolean("keys")
        if (o.has("rotate")) requestedOrientation = when (o.getString("rotate")) { "land" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE; "port" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT; else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
        if (o.has("theme")) getSystemService(android.app.UiModeManager::class.java).setApplicationNightMode(when (o.getString("theme")) { "light" -> android.app.UiModeManager.MODE_NIGHT_NO; "dark" -> android.app.UiModeManager.MODE_NIGHT_YES; else -> android.app.UiModeManager.MODE_NIGHT_AUTO })   // 폰이 기억한다
        if (o.has("darkbg")) { val dark = o.getBoolean("darkbg"); box.setBackgroundColor(if (dark) 0xFF000000.toInt() else getColor(R.color.bg)); web?.setBackgroundColor(if (dark) 0xFF000000.toInt() else getColor(R.color.bg)) }
    }
    override fun dispatchKeyEvent(e: KeyEvent): Boolean {
        if (keys && tts?.isSpeaking != true && (e.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN || e.keyCode == KeyEvent.KEYCODE_VOLUME_UP)) { if (e.action == KeyEvent.ACTION_DOWN && e.repeatCount == 0) emit("key", JSONObject().put("d", if (e.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) 1 else -1)); return true }
        return super.dispatchKeyEvent(e)
    }

    /** 소리로 읽기 — 문장 묶음을 차례로 읽고 지금 읽는 번호를 화면에 알린다. */
    fun speak(o: JSONObject) {
        val list = o.getJSONArray("list"); val from = o.optInt("from"); val rate = o.optDouble("rate", 1.0).toFloat()
        val ko = Regex("[가-힣]").containsMatchIn(list.toString()) || korean()          // 글이 한글이면 한국어 목소리, 아니면 폰 언어 목소리
        val go = { t: TextToSpeech -> t.setLanguage(if (ko) java.util.Locale.KOREAN else java.util.Locale.getDefault()); t.setSpeechRate(rate); t.stop(); for (i in 0 until list.length()) t.speak(list.getString(i), TextToSpeech.QUEUE_ADD, null, "${from + i}") }
        runOnUiThread { val t = tts; if (t != null) go(t) else { var made: TextToSpeech? = null
            made = TextToSpeech(this) { st -> runOnUiThread { if (st != TextToSpeech.SUCCESS) { emit("speak", JSONObject().put("err", L("이 폰에서는 소리로 읽기를 쓸 수 없어요", "Read aloud isn't available on this phone"))); return@runOnUiThread }
                made!!.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String) = emit("speak", JSONObject().put("at", id.toInt())); override fun onDone(id: String) = emit("speak", JSONObject().put("done", id.toInt()))
                    @Deprecated("") override fun onError(id: String) = emit("speak", JSONObject().put("err", L("소리를 내지 못했어요. 폰 설정에서 한국어 음성을 내려받아 주세요", "Couldn't read aloud. Download a voice for this language in your phone's settings"))) })
                tts = made; go(made!!) } } } }
    }
    fun quiet() = runOnUiThread { tts?.stop() }

    fun printPdf(name: String, f: File) = runOnUiThread {
        getSystemService(PrintManager::class.java).print(name, object : PrintDocumentAdapter() {
            override fun onLayout(o: PrintAttributes?, n: PrintAttributes?, c: CancellationSignal?, cb: LayoutResultCallback, x: Bundle?) { if (c?.isCanceled == true) cb.onLayoutCancelled() else cb.onLayoutFinished(PrintDocumentInfo.Builder(name.substringBeforeLast('.') + ".pdf").setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), o != n) }
            override fun onWrite(p: Array<out PageRange>?, d: ParcelFileDescriptor, c: CancellationSignal?, cb: WriteResultCallback) { Thread { try { ParcelFileDescriptor.AutoCloseOutputStream(d).use { o -> f.inputStream().use { it.copyTo(o) } }; cb.onWriteFinished(arrayOf(PageRange.ALL_PAGES)) } catch (t: Exception) { cb.onWriteFailed(L("인쇄 자료를 만들지 못했습니다", "Couldn't prepare the print data")) } }.start() }
        }, null)
    }

    private var paper: WebView? = null
    /** 화면 밖에 문서를 그려 인쇄 창으로 넘긴다(문서 속 프로그램은 못 돌게 끈다). */
    fun printHtml(name: String, f: File) { val html = f.readText(); f.delete(); runOnUiThread {
        paper?.destroy(); val w = WebView(this); paper = w; w.settings.javaScriptEnabled = false; w.settings.allowFileAccess = false; w.settings.blockNetworkLoads = true
        w.webViewClient = object : WebViewClient() { private var done = false
            override fun onPageFinished(v: WebView, u: String?) { if (done) return; done = true; getSystemService(PrintManager::class.java).print(name, v.createPrintDocumentAdapter(name.substringBeforeLast('.')), null) } }
        w.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    } }

    /** 폰 위아래 막대의 글자·단추 색을 앱 색에 맞춘다. 창이 처음에 들고 있던 옛 표시가 남으면 아래 단추만 안 바뀌어 그것도 지운다. */
    @Suppress("DEPRECATION")
    private fun barInk(c: Configuration) {
        val dark = c.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val f = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        val old = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        val v = window.decorView; v.systemUiVisibility = if (dark) v.systemUiVisibility and old.inv() else v.systemUiVisibility or old
        window.insetsController?.setSystemBarsAppearance(if (dark) 0 else f, f)
        v.post { window.insetsController?.setSystemBarsAppearance(if (dark) 0 else f, f) }
    }
    override fun onConfigurationChanged(c: Configuration) { super.onConfigurationChanged(c); box.setBackgroundColor(getColor(R.color.bg)); web?.setBackgroundColor(getColor(R.color.bg))
        barInk(c)   // 색을 바꾸면 폰 막대 글자색도
        box.requestApplyInsets(); emit("config", info()) }
    override fun onResume() { super.onResume(); bridge.stopIndex = false; emit("resume", info()) }
    override fun onStop() { super.onStop(); bridge.stopIndex = true; emit("hide", JSONObject()) }
    override fun onDestroy() { tts?.shutdown(); paper?.destroy(); web?.destroy(); web = null; super.onDestroy() }
}
