package com.mcplab.alldocs

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/** 문서 목록(작은 DB)과 파일 읽고쓰기. 문서 하나 = 폰 속 파일 하나(path), 남의 앱이 건넨 문서는 사본(path)+돌려쓸 주소(uri). */
class Docs(private val ctx: Context) {
    class Doc(val id: Long, val path: String, val uri: String?, val name: String, val kind: String, val size: Long, val mtime: Long,
              val opened: Long, val frac: Double, val pos: String?, val fav: Boolean, val folder: String) {
        val file get() = File(path)
        val ext get() = extOf(name)
        fun json() = JSONObject().put("id", id).put("name", name).put("ext", ext).put("kind", kind).put("size", size).put("mtime", mtime)
            .put("opened", opened).put("frac", frac).put("pos", pos ?: "").put("fav", fav).put("folder", folder).put("page", pageOf(kind, ext)).put("readonly", readonly)
        val readonly get() = uri == READONLY
    }

    companion object {
        private const val HALF = ".다열어_푸는중"
        const val READONLY = "readonly"                       // 남이 보낸 사본이라 원래 자리에 되돌려 쓸 수 없는 문서
        fun extOf(n: String) = n.substringAfterLast('.', "").lowercase()
        private val KIND = HashMap<String, String>().apply {
            fun k(kind: String, exts: String) = exts.split(' ').forEach { put(it, kind) }
            k("hwp", "hwp hwpx"); k("word", "docx docm doc odt rtf"); k("sheet", "xlsx xlsm xls ods csv tsv"); k("slide", "pptx pptm ppt odp")
            k("pdf", "pdf"); k("text", "md markdown txt html htm"); k("book", "epub mobi azw azw3 fb2 fbz"); k("comic", "cbz cbr cb7 cbt")
            k("cad", "dwg dxf"); k("zip", "zip rar 7z tar"); k("code", "json xml log yaml yml ini js ts py java kt c cpp h cs css sql sh bat tex rst srt smi")
        }
        /** 저절로 모으는 목록엔 앱들이 남긴 기록 파일(json·log 등)을 넣지 않는다. 직접 고르면 열린다. */
        private val SCAN = KIND.filterValues { it != "code" }.keys
        /** 폰은 이름을 255바이트까지만 받는다(한글 한 자 = 3바이트, 맥에서 온 풀린 한글은 더 길다) */
        fun fit(name0: String): String {
            val n = java.text.Normalizer.normalize(name0.replace(Regex("[\\\\/:*?\"<>|\\x00-\\x1f]"), "_"), java.text.Normalizer.Form.NFC).trim().ifEmpty { L("문서", "Document") }
            val dot = n.lastIndexOf('.').takeIf { it > 0 && n.length - it <= 12 } ?: n.length; var stem = n.substring(0, dot); val tail = n.substring(dot)
            while ((stem + tail).toByteArray().size > 230) { stem = stem.dropLast(1); if (stem.last().isHighSurrogate()) stem = stem.dropLast(1) }
            return stem + tail
        }
        fun kindOf(name: String) = KIND[extOf(name)] ?: "etc"
        /** 쪽이 있는 문서는 넘겨 보는 화면으로(고치기는 거기서 연필), 표는 편집기로, 읽기만 되는 옛 형식(doc·ppt·rtf…)과 글은 가벼운 읽기 화면으로 */
        fun pageOf(kind: String, ext: String) = if (ext in setOf("doc", "rtf", "odt", "ppt", "odp") || kind == "text" || kind == "code") "read.html" else when (kind) { "pdf", "comic", "hwp", "word", "slide" -> "pages.html"; "book" -> "book.html"; "cad" -> "cad.html"; "zip" -> "zip.html"; "etc" -> "read.html"; else -> "edit.html" }

        val natural = Comparator<String> { a, b ->
            var i = 0; var j = 0; var r = 0
            while (r == 0 && i < a.length && j < b.length) {
                if (a[i].isDigit() && b[j].isDigit()) {
                    var x = i; while (x < a.length && a[x].isDigit()) x++; var y = j; while (y < b.length && b[y].isDigit()) y++
                    val m = a.substring(i, x).trimStart('0'); val n = b.substring(j, y).trimStart('0')
                    r = if (m.length != n.length) m.length - n.length else m.compareTo(n); i = x; j = y
                } else { r = a[i].lowercaseChar().compareTo(b[j].lowercaseChar()); i++; j++ }
            }
            if (r != 0) r else (a.length - i) - (b.length - j)
        }
    }

    private val db: SQLiteDatabase = object : SQLiteOpenHelper(ctx, "docs.db", null, 1) {
        override fun onConfigure(d: SQLiteDatabase) { d.enableWriteAheadLogging() }
        override fun onCreate(d: SQLiteDatabase) {
            d.execSQL("CREATE TABLE docs(id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT UNIQUE, uri TEXT, name TEXT, kind TEXT, folder TEXT, size INTEGER, mtime INTEGER, opened INTEGER DEFAULT 0, frac REAL DEFAULT 0, pos TEXT, fav INTEGER DEFAULT 0, gone INTEGER DEFAULT 0, body_at INTEGER DEFAULT 0)")
            d.execSQL("CREATE INDEX docs_m ON docs(mtime)"); d.execSQL("CREATE TABLE body(id INTEGER PRIMARY KEY, t TEXT)"); d.execSQL("CREATE TABLE pref(k TEXT PRIMARY KEY, v TEXT)")
        }
        override fun onUpgrade(d: SQLiteDatabase, a: Int, b: Int) {}
    }.writableDatabase

    private val cols = "id,path,uri,name,kind,size,mtime,opened,frac,pos,fav,folder"
    private fun row(c: Cursor) = Doc(c.getLong(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getLong(5), c.getLong(6), c.getLong(7), c.getDouble(8), c.getString(9), c.getInt(10) == 1, c.getString(11) ?: "")
    private fun many(sql: String, vararg a: String): List<Doc> = db.rawQuery(sql, a).use { c -> ArrayList<Doc>(c.count).apply { while (c.moveToNext()) add(row(c)) } }
    fun get(id: Long): Doc? = many("SELECT $cols FROM docs WHERE id=?", "$id").firstOrNull()
    fun need(id: Long): Doc = get(id) ?: throw IllegalStateException(L("목록에 없는 문서입니다", "This document is no longer in the list"))
    private fun like(q: String) = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

    fun pref(k: String): String? = db.rawQuery("SELECT v FROM pref WHERE k=?", arrayOf(k)).use { if (it.moveToFirst()) it.getString(0) else null }
    fun setPref(k: String, v: String) { db.execSQL("INSERT OR REPLACE INTO pref VALUES(?,?)", arrayOf(k, v)) }

    fun list(o: JSONObject): JSONArray {
        val w = StringBuilder("gone=0"); val a = ArrayList<String>()
        val kind = o.optString("kind")
        when (kind) { "" -> {}; "shelf" -> w.append(" AND kind IN('comic','book')"); "recent" -> w.append(" AND opened>0"); "fav" -> w.append(" AND fav=1")
            "text" -> w.append(" AND kind IN('text','code')"); else -> { w.append(" AND kind=?"); a.add(kind) } }
        if (kind == "" && o.optString("q").isBlank()) w.append(" AND kind<>'zip'")
        if (kind == "" || kind == "recent") w.append(" AND kind<>'etc'")
        o.optString("q").trim().split(' ').filter { it.isNotEmpty() }.forEach { w.append(" AND (name LIKE ? ESCAPE '\\' OR folder LIKE ? ESCAPE '\\')"); a.add(like(it)); a.add(like(it)) }
        val order = when (o.optString("sort")) { "name" -> "name COLLATE LOCALIZED"; "size" -> "size DESC"; "opened" -> "opened DESC"; else -> if (kind == "recent") "opened DESC" else "mtime DESC" }
        val out = many("SELECT $cols FROM docs WHERE $w ORDER BY $order LIMIT ${o.optInt("limit", 200)} OFFSET ${o.optInt("from", 0)}", *a.toTypedArray())
        val sorted = if (o.optString("sort") == "name") out.sortedWith { x, y -> natural.compare(x.name, y.name) } else out
        return JSONArray().apply { sorted.forEach { put(it.json()) } }
    }
    fun counts(): JSONObject = JSONObject().apply { db.rawQuery("SELECT kind,COUNT(*) FROM docs WHERE gone=0 GROUP BY kind", null).use { while (it.moveToNext()) put(it.getString(0), it.getInt(1)) } }

    /** 문서 속 글로 찾기 — 앞뒤 글을 조금 붙여 준다. */
    fun search(q0: String): JSONArray {
        val q = q0.trim(); val out = JSONArray(); if (q.length < 2) return out
        db.rawQuery("SELECT d.id, substr(b.t, max(1, instr(lower(b.t),lower(?))-30), 110) FROM body b JOIN docs d ON d.id=b.id WHERE d.gone=0 AND b.t LIKE ? ESCAPE '\\' ORDER BY d.mtime DESC LIMIT 100", arrayOf(q, like(q))).use {
            while (it.moveToNext()) get(it.getLong(0))?.let { d -> out.put(d.json().put("hit", it.getString(1).replace('\n', ' '))) }
        }
        return out
    }

    fun opened(id: Long) = db.execSQL("UPDATE docs SET opened=? WHERE id=?", arrayOf<Any>(System.currentTimeMillis(), id))
    fun progress(id: Long, pos: String, frac: Double) = db.execSQL("UPDATE docs SET pos=?,frac=? WHERE id=?", arrayOf<Any>(pos, frac, id))
    fun fav(id: Long, on: Boolean) = db.execSQL("UPDATE docs SET fav=? WHERE id=?", arrayOf<Any>(if (on) 1 else 0, id))
    fun forget(id: Long) = db.execSQL("UPDATE docs SET opened=0,frac=0,pos=NULL WHERE id=?", arrayOf<Any>(id))
    fun setKind(id: Long, k: String) = db.execSQL("UPDATE docs SET kind=? WHERE id=?", arrayOf<Any>(k, id))

    /** 같은 폴더의 다음(또는 앞) 권 */
    fun sibling(id: Long, step: Int): Doc? {
        val d = need(id); val dir = d.file.parent ?: return null
        val all = many("SELECT $cols FROM docs WHERE gone=0 AND kind=? AND path LIKE ? ESCAPE '\\'", d.kind, like("$dir/").drop(1)).filter { it.file.parent == dir }.sortedWith { x, y -> natural.compare(x.name, y.name) }
        return all.getOrNull(all.indexOfFirst { it.id == id } + step)?.takeIf { it.id != id }
    }

    // ── 폰 훑기 ─────────────────────────────────────────────
    private val root = Environment.getExternalStorageDirectory()
    fun folderName(f: File): String { val p = (f.parent ?: "").removePrefix(root.path).trim('/'); return if (p.isEmpty()) L("내장 저장공간", "Internal storage") else p }

    fun put(f: File, uri: String? = null, shown: String = f.name, folder: String = folderName(f)): Long {
        val v = ContentValues().apply { put("path", f.path); put("uri", uri); put("name", shown); put("kind", kindOf(shown)); put("folder", folder); put("size", f.length()); put("mtime", f.lastModified()); put("gone", 0) }
        db.rawQuery("SELECT id,kind FROM docs WHERE path=?", arrayOf(f.path)).use { if (it.moveToFirst()) { val id = it.getLong(0); if (it.getString(1) == "comic") v.remove("kind"); db.update("docs", v, "id=?", arrayOf("$id")); return id } }
        return db.insert("docs", null, v)
    }

    /** deep = 폰 저장소를 폴더째 훑는다('문서 다시 찾기'). 평소엔 폰이 모아 둔 목록 + 내려받은·문서 폴더만 본다(빠르게). */
    @Synchronized fun scan(deep: Boolean = false): Int {
        if (pref("comicRule") != "2") { db.execSQL("UPDATE docs SET kind='zip',body_at=0 WHERE kind='comic' AND lower(path) LIKE '%.zip'"); setPref("comicRule", "2") }   // 만화 묶음 잣대가 바뀌면 이미 책장에 든 zip 도 다시 본다
        val seen = HashSet<String>(); val old = HashMap<String, Doc>(); val fresh = ArrayList<File>()
        many("SELECT $cols FROM docs").forEach { old[it.path] = it }
        val u = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
        val ends = SCAN.joinToString(" OR ") { "_data LIKE '%.$it'" }
        db.beginTransactionNonExclusive()
        try {
            ctx.contentResolver.query(u, arrayOf("_data", "_size", "date_modified"), ends, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val p = c.getString(0) ?: continue
                    if (p.contains("/.") || p.contains("/Android/data/") || p.contains("/Android/obb/") || c.getLong(1) <= 0) continue
                    seen.add(p); val o = old[p]
                    if (o == null) fresh.add(File(p))
                    else if (o.size != c.getLong(1) || o.mtime / 1000 != c.getLong(2)) { val f = File(p); if (f.exists() && (o.size != f.length() || o.mtime != f.lastModified())) put(f) else if (f.exists()) db.execSQL("UPDATE docs SET gone=0 WHERE id=?", arrayOf<Any>(o.id)) }
                }
            }
            val root = android.os.Environment.getExternalStorageDirectory(); val ext = SCAN.toHashSet()
            for (top in if (deep) listOf(root) else listOf(File(root, "Download"), File(root, "Documents"))) top.walkTopDown().maxDepth(if (deep) 12 else 4)
                .onEnter { !it.name.startsWith(".") && !(it.name == "Android" && it.parentFile == root) }
                .forEach { f -> if (extOf(f.name) in ext && f.isFile && f.length() > 0 && !f.name.startsWith(".") && seen.add(f.path) && old[f.path] == null) fresh.add(f) }
            val lost = old.values.filter { it.path !in seen && !it.file.exists() }
            lost.forEach { db.execSQL("UPDATE docs SET gone=1 WHERE id=?", arrayOf<Any>(it.id)) }
            old.values.filter { it.file.exists() }.forEach { db.execSQL("UPDATE docs SET gone=0 WHERE id=? AND gone=1", arrayOf<Any>(it.id)) }
            for (f in fresh) {
                if (!f.exists()) continue
                // 옮기거나 폴더만 바꾼 파일이면 읽던 자리를 이어 준다
                val moved = lost.firstOrNull { it.name == f.name && it.size == f.length() && it.opened > 0 }
                if (moved != null) db.execSQL("UPDATE OR IGNORE docs SET path=?,folder=?,mtime=?,gone=0 WHERE id=?", arrayOf<Any>(f.path, folderName(f), f.lastModified(), moved.id)) else put(f)
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        return fresh.size
    }

    /** 본문 글자를 아직 안 뽑은 문서 하나 */
    fun nextToIndex(): Doc? = many("SELECT $cols FROM docs WHERE gone=0 AND body_at<>mtime AND kind NOT IN('comic','cad','etc') ORDER BY (kind='zip') DESC, (kind='pdf'), opened DESC, mtime DESC LIMIT 1").firstOrNull()
    fun leftToIndex(): Int = db.rawQuery("SELECT COUNT(*) FROM docs WHERE gone=0 AND body_at<>mtime AND kind NOT IN('comic','cad','etc')", null).use { it.moveToFirst(); it.getInt(0) }
    /** 글자를 뽑다가 앱이 통째로 죽는 문서가 있으면 두 번만 해 보고 건너뛴다 */
    fun mayIndex(d: Doc): Boolean { val k = "${d.id}:${d.mtime}"; val p = pref("trying")?.split('|'); val n = if (p?.getOrNull(0) == k) p[1].toInt() else 0; setPref("trying", "$k|${n + 1}"); return n < 2 }
    fun indexed(d: Doc, text: String?) {
        if (text.isNullOrEmpty()) db.execSQL("DELETE FROM body WHERE id=?", arrayOf<Any>(d.id)) else db.execSQL("INSERT OR REPLACE INTO body VALUES(?,?)", arrayOf<Any>(d.id, text))
        db.execSQL("UPDATE docs SET body_at=mtime WHERE id=?", arrayOf<Any>(d.id))
    }

    // ── 남의 앱이 건넨 문서 ────────────────────────────────
    fun fromUri(u: Uri, flags: Int): Long {
        if (u.scheme == "file") { val f = File(u.path!!).canonicalFile; if (f.path.startsWith(root.path) && f.canRead()) return put(f); throw IllegalStateException(L("이 파일을 읽을 수 없습니다", "This file can't be read")) }
        var name = L("문서", "Document"); var size = -1L
        ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { if (it.moveToFirst()) { it.getString(0)?.let { n -> name = n }; if (!it.isNull(1)) size = it.getLong(1) } }
        if (extOf(name) == "") ctx.contentResolver.getType(u)?.let { t -> android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(t)?.let { name += ".$it" } }
        // 폰에 그 파일이 그대로 있으면 사본 대신 원본을 연다(고친 것이 제자리에 저장된다)
        if (Environment.isExternalStorageManager()) {
            real(u)?.let { if (size < 0 || it.length() == size) return put(it) }
            val seg = u.pathSegments.flatMap { it.split('/') }.filter { it.isNotEmpty() && it != ".." }
            for (i in seg.indices) for (base in listOf("", "/")) { val f = File(if (base == "/") "/" + seg.drop(i).joinToString("/") else root.path + "/" + seg.drop(i).joinToString("/"))
                if (f.path.startsWith(root.path) && f.isFile && f.name == name && (size < 0 || f.length() == size) && same(u, f)) return put(f) }
            ctx.contentResolver.runCatching { query(u, arrayOf("_data"), null, null, null)?.use { if (it.moveToFirst()) it.getString(0)?.let { p -> val f = File(p); if (f.isFile && f.canRead() && f.path.startsWith(root.path) && same(u, f)) return put(f) } } }
        }
        val write = ctx.checkCallingOrSelfUriPermission(u, Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == android.content.pm.PackageManager.PERMISSION_GRANTED
        if (flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION != 0) runCatching { ctx.contentResolver.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION or (if (write) Intent.FLAG_GRANT_WRITE_URI_PERMISSION else 0)) }
        val key = MessageDigest.getInstance("SHA-256").digest(u.toString().toByteArray()).take(8).joinToString("") { "%02x".format(it) }
        val dir = File(ctx.filesDir, "inbox/$key").apply { mkdirs() }; name = fit(name); val f = File(dir, name); val tmp = File(dir, "in.part")
        (ctx.contentResolver.openInputStream(u) ?: throw IllegalStateException(L("이 파일을 읽을 수 없습니다", "This file can't be read"))).use { pour(it, tmp) }
        if (!tmp.renameTo(f)) throw IllegalStateException(L("파일을 옮겨 담지 못했습니다", "Couldn't copy the file"))
        trimInbox()
        return put(f, if (write) u.toString() else READONLY, name, L("다른 앱에서 받은 문서", "From another app"))
    }
    /** 이름·크기만 같은 남의 파일일 수 있어 속까지 견준다 */
    private fun same(u: Uri, f: File) = runCatching { there(u) == hash(f.inputStream()) }.getOrDefault(false)
    /** '파일 골라 열기'가 준 주소(primary:Download/a.pdf · raw:/… · msf:12)를 폰 속 진짜 파일로 바꾼다. 못 바꾸면 null */
    private fun real(u: Uri): File? = runCatching {
        if (!DocumentsContract.isDocumentUri(ctx, u)) return null
        val id = DocumentsContract.getDocumentId(u); val rest = id.substringAfter(':')
        val p = when {
            id.startsWith("raw:") -> rest
            u.authority == "com.android.externalstorage.documents" -> if (id.startsWith("primary:")) "${root.path}/$rest" else "/storage/${id.substringBefore(':')}/$rest"
            rest.toLongOrNull() != null && u.authority in setOf("com.android.providers.downloads.documents", "com.android.providers.media.documents") ->
                ctx.contentResolver.query(MediaStore.Files.getContentUri("external", rest.toLong()), arrayOf("_data"), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: return null
            else -> return null
        }
        File(p).canonicalFile.takeIf { it.path.startsWith("/storage/") && it.isFile && it.canRead() }
    }.getOrNull()

    /** 남이 준 자료를 옮겨 담는다 — 자리를 다 채우거나(압축 폭탄) 도중에 끊기면 지우고 멈춘다. */
    private fun pour(i: java.io.InputStream, to: File) {
        val most = minOf(2_000_000_000L, ctx.filesDir.usableSpace - 300_000_000L); var sum = 0L; val b = ByteArray(262144); var ok = false
        try {
            to.outputStream().use { o -> while (true) { val n = i.read(b); if (n < 0) break; sum += n; if (sum > most) throw IllegalStateException(L("파일이 너무 크거나 저장공간이 모자라 열지 못했습니다", "The file is too big or storage is full")); o.write(b, 0, n) } }
            ok = true
        } finally { if (!ok) to.delete() }
    }
    /** 압축 안 파일을 꺼낸다. 같은 파일은 늘 같은 자리라 읽던 곳이 이어진다. */
    @Synchronized fun unzipped(key: String, name: String, from: () -> java.io.InputStream): File {
        val dir = File(ctx.filesDir, "inbox/$key").apply { mkdirs() }; val f = File(dir, fit(name.substringAfterLast('/')))
        if (!f.exists()) { val t = File(dir, "in.part"); from().use { pour(it, t) }; if (!t.renameTo(f)) throw IllegalStateException(L("파일을 옮겨 담지 못했습니다", "Couldn't copy the file")) }
        dir.setLastModified(System.currentTimeMillis()); trimInbox(); return f
    }
    // ── 묶음 통째로 풀기 ─────────────────────────────────────
    private fun unzKey(d: Doc) = "unz:${d.id}:${d.mtime}"
    /** 전에 풀어 둔 폴더(지웠으면 null) */
    fun unpackedAt(d: Doc): File? = pref(unzKey(d))?.let { File(it) }?.takeIf { it.isDirectory }
    /** 풀어 둔 것이 있으면 그 진짜 파일을 연다 — 그래야 고친 것이 남는다 */
    fun unpackedDoc(d: Doc, ar: Archive, i: Int): Doc? { val f = File(unpackedAt(d) ?: return null, ar.plan(d.file.nameWithoutExtension)[i]); return if (f.isFile) need(put(f)) else null }
    /** 묶음이 있는 자리에(남이 보낸 사본이면 문서 폴더에) 묶음 이름으로 새 폴더를 만들어 푼다. 숨은 폴더에 다 푼 다음 한 번에 이름을 바꾸므로, 막혀도 치울 것은 그 숨은 폴더뿐이다. */
    fun unpackAll(d: Doc, ar: Archive, step: (Int) -> Unit): File {
        if (!unzipping.compareAndSet(false, true)) throw IllegalStateException(L("다른 묶음을 푸는 중입니다. 끝난 뒤 다시 눌러 주세요", "Another archive is being extracted. Try again when it's done"))
        try { return unpack(d, ar, step) } finally { unzipping.set(false) }
    }
    private val unzipping = java.util.concurrent.atomic.AtomicBoolean()
    private fun unpack(d: Doc, ar: Archive, step: (Int) -> Unit): File {
        val stem = d.file.nameWithoutExtension; val name = fit(stem.trimStart('.').ifEmpty { L("묶음", "Archive") }); var to: File? = null
        for (dir in listOfNotNull(d.file.parentFile?.takeIf { d.uri == null && it.path.startsWith(root.path) }, Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS).apply { mkdirs() })) {
            File(dir, HALF).deleteRecursively(); val f = File(dir, HALF); if (f.mkdirs()) { to = f; break }
        }
        val half = to ?: throw IllegalStateException(L("폴더를 만들지 못했습니다 — 파일 권한을 확인하세요", "Couldn't create the folder. Check file permission")); var dir = File(half.parentFile, name); var ok = false
        try { ar.unpackAll(half, stem, step); var k = 1; while (dir.exists()) dir = File(half.parentFile, "$name (${k++})"); ok = half.renameTo(dir); if (!ok) throw IllegalStateException(L("폴더를 만들지 못했습니다 — 파일 권한을 확인하세요", "Couldn't create the folder. Check file permission")) } finally { if (!ok) half.deleteRecursively() }
        val all = dir.walkTopDown().filter { it.isFile }.toList()
        db.beginTransactionNonExclusive(); try { all.forEach { if (extOf(it.name) in SCAN && it.length() > 0) put(it) }; setPref(unzKey(d), dir.path); db.setTransactionSuccessful() } finally { db.endTransaction() }
        android.media.MediaScannerConnection.scanFile(ctx, all.map { it.path }.toTypedArray(), null, null); return dir
    }
    /** 받은 사본이 500MB를 넘으면 오래된 것부터 비운다(원본은 보낸 앱에 있다) */
    private fun trimInbox() {
        val dirs = File(ctx.filesDir, "inbox").listFiles()?.sortedByDescending { it.lastModified() } ?: return; var sum = 0L
        dirs.forEachIndexed { i, d -> sum += d.listFiles()?.sumOf { it.length() } ?: 0; if (i > 0 && sum > 500_000_000) d.deleteRecursively() }
    }

    // ── 저장 ────────────────────────────────────────────────
    private fun hash(f: java.io.InputStream): String { val m = MessageDigest.getInstance("SHA-256"); val b = ByteArray(262144); f.use { while (true) { val n = it.read(b); if (n < 0) break; m.update(b, 0, n) } }; return m.digest().joinToString("") { "%02x".format(it) } }
    private fun backupDir(id: Long) = File(ctx.filesDir, "backup/$id")

    /** 저장 바로 전 판을 보관한다. 맨 처음 판은 끝까지 남기고, 나머지는 문서마다 5개·모두 합쳐 500MB 까지. */
    private fun backup(d: Doc) {
        val f = d.file; if (!f.exists() || f.length() == 0L) return
        val dir = backupDir(d.id).apply { mkdirs() }; val to = File(dir, "${System.currentTimeMillis()}.${d.ext}"); val tmp = File(dir, "new.part")
        try { f.copyTo(tmp, true); if (tmp.length() != f.length() || !tmp.renameTo(to)) throw java.io.IOException("short") }
        catch (e: java.io.IOException) { tmp.delete(); throw IllegalStateException(L("원본을 따로 보관하지 못해 저장을 멈췄습니다(저장공간 확인)", "Not saved: couldn't back up the original first (check free storage)"), e) }
        kept(dir).drop(5).dropLast(1).forEach { it.delete() }
        val rest = File(ctx.filesDir, "backup").listFiles().orEmpty().flatMap { kept(it).drop(1).dropLast(1) }.sortedByDescending { it.name }; var sum = 0L
        rest.forEach { sum += it.length(); if (sum > 500_000_000) it.delete() }
    }
    /** 다 쓴 보관본만, 새것부터 */
    private fun kept(dir: File) = dir.listFiles().orEmpty().filter { it.nameWithoutExtension.toLongOrNull() != null }.sortedByDescending { it.name }
    fun backups(id: Long): JSONArray = JSONArray().apply { kept(backupDir(id)).forEach { put(JSONObject().put("at", it.nameWithoutExtension.toLong()).put("size", it.length())) } }
    fun restore(id: Long, at: Long): Doc { val d = need(id); val b = File(backupDir(id), "$at.${d.ext}"); if (!b.exists()) throw IllegalStateException(L("보관본이 없습니다", "That earlier version is gone")); val t = File(ctx.cacheDir, "w${System.nanoTime()}"); try { b.copyTo(t, true); return over(id, t, true) } finally { t.delete() } }

    /** 덮어쓰기 — 원본을 먼저 보관하고, 다 쓴 다음 한 번에 바꿔치기한다. */
    @Synchronized fun over(id: Long, src: File, force: Boolean = false, was: Long = 0): Doc {
        val d = need(id)
        if (d.readonly) throw IllegalStateException(L("받은 문서라 원래 자리에 저장할 수 없습니다. 새 이름으로 저장하세요", "This file came from another app and can't be saved in place. Use Save as"))
        if (src.length() == 0L) throw IllegalStateException(L("저장할 내용이 비어 있어 멈췄습니다", "Not saved: the content is empty"))
        if (d.uri != null) {
            val u = Uri.parse(d.uri); val now = runCatching { there(u) }.getOrNull() ?: throw IllegalStateException(L("원래 파일에 더는 다가갈 수 없습니다. 새 이름으로 저장하세요", "The original file is no longer reachable. Use Save as"))
            if (!force && now != hash(d.file.inputStream())) throw IllegalStateException(L("그사이 원래 파일이 바뀌어 덮어쓰지 않았습니다. 새 이름으로 저장하세요", "Not saved: the original file changed in the meantime. Use Save as"))
            backup(d)
            // 주소로 쓰는 파일은 바꿔치기를 못 하고 비운 뒤 다시 적는다 — 틀어지면 바로 전 내용을 되돌려 적는다
            if (runCatching { send(src, u) }.isFailure) throw IllegalStateException(if (runCatching { send(d.file, u) }.isSuccess) L("저장하지 못해 원래 내용으로 되돌려 두었습니다. 새 이름으로 저장하세요", "Couldn't save, so the original was put back. Use Save as") else L("원래 파일에 다 적지 못했습니다. 지금 새 이름으로 저장하세요(저장하기 전 모습은 앱이 보관해 두었습니다)", "The original was only partly written. Use Save as now (the app kept the version from before saving)"))
        } else { fun same() { if (was > 0 && d.file.lastModified() != was) throw IllegalStateException(L("그사이 원래 파일이 바뀌어 덮어쓰지 않았습니다. 문서를 다시 열어 주세요", "Not saved: the original file changed in the meantime. Open it again")) }; same(); backup(d); same() }
        replace(src, d.file); src.delete(); put(d.file, d.uri, d.name, d.folder); if (d.uri == null) tellMedia(d.file); return need(id)
    }
    private fun there(u: Uri) = hash(ctx.contentResolver.openInputStream(u) ?: throw java.io.IOException(L("열 수 없음", "Can't open")))
    private fun send(f: File, u: Uri) {
        (ctx.contentResolver.openOutputStream(u, "wt") ?: throw java.io.IOException(L("쓸 수 없음", "Can't write"))).use { o -> f.inputStream().use { it.copyTo(o, 262144) } }
        if (there(u) != hash(f.inputStream())) throw java.io.IOException(L("다르게 읽힘", "Read back differently"))
    }
    private fun replace(src: File, to: File) {
        val tmp = File(to.parentFile, ".ad${System.nanoTime()}.saving")
        try {
            FileOutputStream(tmp).use { o -> src.inputStream().use { it.copyTo(o, 262144) }; o.fd.sync() }
            if (tmp.length() != src.length()) throw IllegalStateException(L("저장공간이 모자라 저장하지 못했습니다", "Not saved: storage is full"))
            if (!tmp.renameTo(to)) throw IllegalStateException(L("파일을 바꾸지 못했습니다", "Couldn't replace the file"))
        } catch (e: java.io.IOException) { throw IllegalStateException(L("저장하지 못했습니다 — 저장공간이나 권한을 확인하세요", "Couldn't save. Check free storage and file permission"), e) } finally { tmp.delete() }
    }
    @Synchronized fun create(name0: String, src: File): Doc {
        val name = fit(name0.trim().trimStart('.').ifEmpty { L("새 문서", "New document") })
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS).apply { mkdirs() }
        val stem = name.substringBeforeLast('.'); val ext = extOf(name).let { if (it.isEmpty()) "" else ".$it" }; var f = File(dir, name); var i = 1
        while (f.exists()) f = File(dir, "$stem (${i++})$ext")
        replace(src, f); src.delete(); tellMedia(f); return need(put(f))
    }
    private fun tellMedia(f: File) = android.media.MediaScannerConnection.scanFile(ctx, arrayOf(f.path), null, null)
}
