package com.mcplab.alldocs

import android.util.Base64
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** 화면(웹) ↔ 폰. 화면은 call(이름, 인자) 하나만 부르고, 오래 걸리는 일은 끝나면 __ad(사건, 값) 으로 돌려준다. */
class Bridge(private val a: MainActivity, private val docs: Docs) {
    private val io = Executors.newFixedThreadPool(2)
    private val writes = ConcurrentHashMap<String, File>()
    private var archive: Pair<String, Archive>? = null
    private var pdf: Pair<String, Pdf>? = null
    private val passes = ConcurrentHashMap<Long, String>()
    @Volatile var stopIndex = false
    @Volatile private var indexing = false
    init { io.execute { a.cacheDir.listFiles { f -> f.isFile && f.name.matches(Regex("w\\d+")) && f.lastModified() < System.currentTimeMillis() - 86_400_000 }?.forEach { it.delete() } } }   // 쓰다 만 것·인쇄 자료

    @JavascriptInterface fun call(name: String, args: String): String = try {
        val o = if (args.isEmpty()) JSONObject() else JSONObject(args)
        JSONObject().put("ok", run(name, o) ?: JSONObject.NULL).toString()
    } catch (t: Throwable) { android.util.Log.w("alldocs", name, t); JSONObject().put("err", say(t)).toString() }

    private fun say(t: Throwable): String = when (t) {
        is Extract.Unsupported, is IllegalStateException -> t.message ?: L("처리하지 못했습니다", "Couldn't do that")
        is OutOfMemoryError -> L("문서가 너무 커서 열지 못했습니다", "This document is too big to open")
        is java.io.FileNotFoundException -> L("파일을 찾을 수 없습니다. 옮겼거나 지웠을 수 있습니다", "File not found. It may have been moved or deleted")
        is java.util.zip.ZipException -> L("파일이 손상됐거나 형식이 다릅니다", "The file is damaged or in a different format")
        else -> L("처리하지 못했습니다", "Couldn't do that")
    }
    private fun bg(ev: String, o: JSONObject, work: () -> Any?) { val tok = o.opt("tok"); io.execute {
        val r = JSONObject().put("tok", tok); try { r.put("ok", work() ?: JSONObject.NULL) } catch (t: Throwable) { android.util.Log.w("alldocs", ev, t); r.put("err", say(t)) }; a.emit(ev, r) } }

    private fun run(name: String, o: JSONObject): Any? {
        val id = o.optLong("id")
        when (name) {
            "info" -> return a.info()
            "list" -> return docs.list(o)
            "counts" -> return docs.counts()
            "doc" -> return docs.need(id).json()
            "opened" -> { docs.opened(id); return docs.need(id).json() }
            "progress" -> docs.progress(id, o.optString("pos"), o.optDouble("frac", 0.0))
            "fav" -> docs.fav(id, o.getBoolean("on"))
            "forget" -> docs.forget(id)
            "sibling" -> return docs.sibling(id, o.getInt("step"))?.json()
            "pref" -> return docs.pref(o.getString("k"))
            "setPref" -> docs.setPref(o.getString("k"), o.getString("v"))
            "scan" -> bg("scan", o) { val n = docs.scan(o.optBoolean("deep")); index(); n }
            "search" -> bg("search", o) { docs.search(o.getString("q")) }
            "pick" -> a.pick(o.opt("tok"), o.optBoolean("many"))
            "askAll" -> a.askAll()
            // 저장
            "writeBegin" -> { val k = "w${System.nanoTime()}"; val f = File(a.cacheDir, k); f.createNewFile(); writes[k] = f; return k }
            "writeChunk" -> writes[o.getString("k")]!!.let { f -> java.io.FileOutputStream(f, true).use { it.write(Base64.decode(o.getString("b"), Base64.NO_WRAP)) } }
            "writeCommit" -> { val f = writes.remove(o.getString("k")) ?: throw IllegalStateException(L("저장이 끊겼습니다. 다시 눌러 주세요", "Saving was interrupted. Please try again"))
                if (f.length() != o.getLong("size")) { f.delete(); throw IllegalStateException(L("저장이 끊겼습니다. 다시 눌러 주세요", "Saving was interrupted. Please try again")) }
                val d = try { if (id > 0) docs.over(id, f, was = o.optLong("mtime")) else docs.create(o.getString("name"), f) } finally { f.delete() }; index(); return d.json() }
            "backups" -> return docs.backups(id)
            "restore" -> return docs.restore(id, o.getLong("at")).json()
            // 쪽 보기
            "comic" -> bg("comic", o) { JSONArray().apply { archiveOf(id, true).items.forEach { put(it.name) } } }
            "zip" -> bg("zip", o) { val ar = archiveOf(id, false); val to = docs.unpackedAt(docs.need(id))
                JSONObject().put("lock", ar.locked && passes[id] == null).put("dir", to?.let { docs.folderName(File(it, "x")) } ?: JSONObject.NULL).put("list", JSONArray().apply { ar.items.forEach { put(JSONObject().put("name", it.name).put("size", it.size).put("kind", Docs.kindOf(it.name))) } }) }
            "zipAll" -> bg("zipAll", o) { val d = docs.need(id); withPass(id, o) { p -> Archive(d.file, File(a.cacheDir, "unpack/all"), false, p).use { ar -> var at = 0L
                val to = docs.unpackAll(d, ar) { n -> val t = System.currentTimeMillis(); if (t - at > 120) { at = t; a.emit("unzip", JSONObject().put("n", n).put("of", ar.items.size)) } }
                index(); JSONObject().put("dir", docs.folderName(File(to, "x"))) } } }
            "zipOpen" -> bg("zipOpen", o) { withPass(id, o) { val ar = archiveOf(id, false); val i = o.getInt("i"); docs.unpackedDoc(docs.need(id), ar, i)?.let { return@withPass it.json() }; val f = docs.unzipped("z$id-${docs.need(id).mtime}-$i", ar.items[i].name) { ar.open(i) }; docs.need(docs.put(f, Docs.READONLY, f.name, docs.need(id).name)).json() } }
            "pdf" -> bg("pdf", o) { o.optString("pass").takeIf { it.isNotEmpty() }?.let { passes[id] = it }
                try { val p = pdfOf(id); JSONObject().put("count", p.count).put("sizes", JSONArray().apply { p.sizes(0, 60).forEach { put(JSONArray().put(it[0]).put(it[1])) } }) }
                catch (_: SecurityException) { passes.remove(id); JSONObject().put("pass", android.os.Build.VERSION.SDK_INT >= 35) } }
            "pdfSizes" -> bg("pdfSizes", o) { JSONArray().apply { pdfOf(id).sizes(o.getInt("from"), 300).forEach { put(JSONArray().put(it[0]).put(it[1])) } } }
            // 만화 쪽 크기 — 두쪽 보기·펼침면 나누기·이어 보기가 처음부터 흔들리지 않게 미리 잰다
            "comicSizes" -> bg("comicSizes", o) { val ar = archiveOf(id, true); JSONArray().apply { for (i in ar.items.indices) { val b = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
                runCatching { ar.open(i).buffered(65536).use { android.graphics.BitmapFactory.decodeStream(it, null, b) } }; put(JSONArray().put(maxOf(0, b.outWidth)).put(maxOf(0, b.outHeight))) } } }
            "pdfFind" -> bg("pdfFind", o) { pdfOf(id).find(o.getString("q")) }
            // 폰
            "share" -> a.share(docs.need(id))
            "other" -> a.other(docs.need(id))
            "print" -> a.printPdf(docs.need(id).name, docs.need(id).file)
            "printData" -> a.printPdf(o.optString("name", L("문서", "Document")), writes.remove(o.getString("k")) ?: throw IllegalStateException(L("인쇄 준비가 끊겼습니다", "Print preparation was interrupted")))
            "printHtml" -> a.printHtml(o.optString("name", L("문서", "Document")), writes.remove(o.getString("k")) ?: throw IllegalStateException(L("인쇄 준비가 끊겼습니다", "Print preparation was interrupted")))
            "link" -> a.link(o.getString("url"))
            "mail" -> a.mail(o.getString("to"), o.getString("title"), o.getString("text"))
            "view" -> a.view(o)
            "speak" -> a.speak(o)
            "quiet" -> a.quiet()
            "home" -> a.runOnUiThread { a.moveTaskToBack(true) }
            else -> throw IllegalStateException(L("모르는 부탁입니다", "Unknown request"))
        }
        return null
    }

    /** 암호 걸린 묶음이면 {pass, again} 을 돌려줘 화면이 암호를 묻게 한다. 넣은 암호는 앱이 떠 있는 동안만 기억한다. */
    private fun withPass(id: Long, o: JSONObject, work: (String?) -> Any?): Any? {
        o.optString("pass").takeIf { it.isNotEmpty() }?.let { passes[id] = it; forgetArchive() }
        return try { work(passes[id]) } catch (e: Archive.NeedPass) { passes.remove(id); forgetArchive(); JSONObject().put("pass", true).put("again", e.again) }
    }
    @Synchronized private fun forgetArchive() { archive?.second?.close(); archive = null }
    @Synchronized fun archiveOf(id: Long, images: Boolean): Archive {
        val d = docs.need(id); val k = "$id-${d.mtime}-$images"; archive?.let { if (it.first == k) return it.second; it.second.close() }; archive = null
        val root = File(a.cacheDir, "unpack"); val work = File(root, k)
        root.listFiles()?.filter { it != work }?.sortedByDescending { it.lastModified() }?.drop(2)?.forEach { it.deleteRecursively() }     // 풀어 둔 권은 셋까지만
        return Archive(d.file, work, images, passes[id]).also { archive = k to it }
    }
    /** 만화 쪽 작은 그림 */
    fun thumb(id: Long, i: Int, w: Int): ByteArray {
        val ar = archiveOf(id, true); val o = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        ar.open(i).buffered(65536).use { android.graphics.BitmapFactory.decodeStream(it, null, o) }
        val b = ar.open(i).use { android.graphics.BitmapFactory.decodeStream(it, null, android.graphics.BitmapFactory.Options().apply { inSampleSize = Integer.highestOneBit(maxOf(1, o.outWidth / w)); inPreferredConfig = android.graphics.Bitmap.Config.RGB_565 }) } ?: throw IllegalStateException(L("이 쪽은 읽지 못했습니다", "Couldn't read this page"))
        return java.io.ByteArrayOutputStream().also { b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, it); b.recycle() }.toByteArray()
    }
    @Synchronized fun pdfOf(id: Long): Pdf {
        val d = docs.need(id); val k = "$id-${d.mtime}"; pdf?.let { if (it.first == k) return it.second; it.second.close() }; pdf = null
        return Pdf(d.file, passes[id]).also { pdf = k to it }
    }

    /** 본문 글자를 뒤에서 조금씩 뽑아 둔다 — 앱을 보고 있을 때만 돈다(배터리). */
    fun index() {
        if (indexing) return; indexing = true
        Thread({
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND)
            var n = 0
            try { while (!stopIndex) {
                val d = docs.nextToIndex() ?: break
                var t: String? = null
                try {
                    if (d.kind == "zip") { if (d.ext == "zip" && Archive.looksComic(d.file)) { docs.setKind(d.id, "comic"); a.emit("scan", JSONObject().put("ok", 1)) } }
                    else if (d.size < 60_000_000 && docs.mayIndex(d)) t = Extract.text(d.file, d.ext, 200_000)
                } catch (x: Throwable) { android.util.Log.i("alldocs", "본문 건너뜀 ${d.ext}: ${x.message}") }
                docs.indexed(d, t)
                if (++n % 25 == 0) a.emit("index", JSONObject().put("left", docs.leftToIndex()))
            } } finally { indexing = false; if (n > 0) a.emit("index", JSONObject().put("left", docs.leftToIndex())) }
        }, "index").start()
    }
}
