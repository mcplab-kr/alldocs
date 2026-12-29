package com.mcplab.alldocs

import me.zhanghai.android.libarchive.Archive as La
import me.zhanghai.android.libarchive.ArchiveEntry
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.util.zip.ZipFile

/** 압축 묶음(만화책·zip) 하나를 열어 둔 것. zip 은 바로 꺼내고, rar·7z 는 뒤에서 풀면서 필요한 쪽부터 기다렸다 준다. */
class Archive(private val f: File, private val work: File, val imagesOnly: Boolean, private val pass: String? = null) : AutoCloseable {
    /** 암호를 물어야 한다. again = 넣은 암호가 틀렸다 */
    class NeedPass(val again: Boolean) : Exception(L("암호가 걸린 묶음입니다", "This archive is password-protected"))
    /** 암호 걸린 zip — 자바 부품이 못 열어 rar·7z 와 같은 길로 읽는다 */
    var locked = false; private set
    class Item(val name: String, val size: Long, val key: String)
    private var zip: ZipFile? = null
    val items: List<Item>
    private val lock = Object(); @Volatile private var done = false; @Volatile private var closed = false; @Volatile private var failed: String? = null
    private val order = HashMap<String, Int>()                          // rar·7z: 묶음 안 순번 → 화면 순번

    companion object {
        private val FULL = L("묶음이 너무 크거나 저장공간이 모자라 다 풀지 못했습니다", "The archive is too big or storage is full")
        private val LOCK = L("암호가 걸린 7z·rar 묶음은 아직 열 수 없습니다(zip 암호는 됩니다)", "Password-protected 7z and rar files aren't supported yet (zip is)")
        private val IMG = Regex(".*\\.(jpe?g|png|webp|gif|bmp|avif|heic)", RegexOption.IGNORE_CASE)
        fun isImage(n: String) = IMG.matches(n) && !n.contains("__MACOSX") && !n.substringAfterLast('/').substringAfterLast('\\').startsWith(".")
        /** 윈도우에서 묶은 것은 '.\\그림.jpg' 처럼 적혀 있기도 하다 */
        private fun tidy(n: String) = n.replace('\\', '/').removePrefix("./")
        /** 옛 한글 윈도우에서 만든 묶음은 이름이 CP949 라 그대로 두면 깨진다 */
        fun name(raw: ByteArray): String = try {
            Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(raw)).toString()
        } catch (_: java.nio.charset.CharacterCodingException) { String(raw, Charset.forName("x-windows-949")) }
        fun openZip(f: File): ZipFile {
            // 이름을 파일 자리로 쓰지 않으므로 '..' 든 이름도 막지 않고 연다
            if (android.os.Build.VERSION.SDK_INT >= 34) dalvik.system.ZipPathValidator.clearCallback()
            return ZipFile(f, Charsets.ISO_8859_1)
        }
        fun zipName(n: String) = tidy(if (n.all { it.code <= 0xFF }) name(n.toByteArray(Charsets.ISO_8859_1)) else n)
        /** 폰·사진기·메신저가 붙이는 사진 이름 */
        private val PHOTO = Regex("(?i)^(img|dsc|dscf|dscn|pxl|mvimg|screenshot|kakaotalk|p\\d{7}|(19|20)\\d{6}[_-]\\d{4,6})([ _\\-(.\\d].*)?$")
        /** 그림이 대부분인 zip 이면 만화책으로 본다. 단 찍은 사진을 묶은 것은 만화가 아니라 압축으로 둔다 */
        fun looksComic(f: File): Boolean = openZip(f).use { z -> looksComic(z.entries().asSequence().filter { !it.isDirectory }.take(3000).map { it.name }.toList()) }
        fun looksComic(names: List<String>): Boolean { val img = names.filter { isImage(it) }; return img.size >= 3 && img.size >= names.size * 0.7 && img.count { PHOTO.matches(tidy(it).substringAfterLast('/')) } <= img.size * 0.5 }
    }

    private var room = minOf(4_000_000_000L, (work.parentFile?.also { it.mkdirs() }?.usableSpace ?: 0L) - 300_000_000L)      // 풀면 끝없이 커지는 묶음 막기

    init {
        val head = f.inputStream().use { s -> ByteArray(4).also { s.read(it) } }
        val list = ArrayList<Item>()
        if (head[0] == 'P'.code.toByte() && head[1] == 'K'.code.toByte()) {
            zip = try { openZip(f) } catch (e: java.util.zip.ZipException) { locked = e.message?.contains("encrypted") == true; null }   // 같은 이름이 두 번 든 묶음도 자바 부품은 못 여니 다른 길로 읽는다
            if (locked && imagesOnly && pass == null) throw IllegalStateException(L("암호가 걸린 만화 묶음은 열 수 없습니다", "Password-protected comics can't be opened"))
            zip?.let { z -> z.entries().asSequence().filter { !it.isDirectory }.forEach { list.add(Item(zipName(it.name), it.size, it.name)) } }
        }
        if (zip == null) try {
            var i = 0
            read { a, e -> if (ArchiveEntry.filetype(e) and 0xF000 != 0x4000) { if (!locked && ArchiveEntry.isEncrypted(e)) throw IllegalStateException(LOCK); list.add(Item(entryName(e), ArchiveEntry.size(e), "$i")) }; i++; a != 0L }
        } catch (e: me.zhanghai.android.libarchive.ArchiveException) { throw IllegalStateException(if (e.message?.contains("ncrypt") == true) LOCK else L("묶음을 읽지 못했습니다 — 파일이 손상됐을 수 있습니다", "Couldn't read the archive. It may be damaged"), e) }
        items = list.filter { if (imagesOnly) isImage(it.name) else !it.name.contains("__MACOSX") }.sortedWith { a, b -> Docs.natural.compare(a.name, b.name) }
        if (zip == null) { items.forEachIndexed { n, it -> order[it.key] = n }; work.mkdirs(); if (File(work, "ok").exists()) done = true else if (imagesOnly) Thread(::unpack, "unpack").start() else done = true }
    }

    private fun entryName(e: Long): String = tidy(ArchiveEntry.pathnameUtf8(e) ?: ArchiveEntry.pathname(e)?.let { name(it) } ?: L("이름 없음", "Untitled"))

    private fun read(body: (Long, Long) -> Boolean) {
        val a = La.readNew()
        try {
            La.setCharset(a, "UTF-8".toByteArray()); La.readSupportFilterAll(a); La.readSupportFormatAll(a); if (locked && pass != null) La.readAddPassphrase(a, pass.toByteArray())
            La.readOpenFileName(a, f.path.toByteArray(), 262144)
            while (!closed) { val e = La.readNextHeader(a); if (e == 0L || !body(a, e)) break }
        } finally { La.readFree(a) }
    }

    private fun unpack() {
        try {
            var i = 0
            read { a, e -> order["$i"]?.let { n -> save(a, e, n) }; i++; true }
            if (!closed) File(work, "ok").createNewFile()
        } catch (t: Throwable) { failed = if (t.message == FULL) FULL else L("묶음을 푸는 중 막혔습니다 — 파일이 손상됐을 수 있습니다", "Extraction stopped. The archive may be damaged") }
        synchronized(lock) { done = true; lock.notifyAll() }
    }
    private fun save(a: Long, e: Long, n: Int) {
        val t = File(work, "$n.part")
        try {
            room -= maxOf(0L, ArchiveEntry.size(e)); if (room < 0) throw IllegalStateException(FULL)      // rar·7z·tar 은 풀린 크기가 적혀 있고 그만큼만 푼다
            ParcelFileDescriptor.open(t, ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_TRUNCATE).use { La.readDataIntoFd(a, it.fd) }
        } catch (x: Throwable) { t.delete(); throw if (locked && x is me.zhanghai.android.libarchive.ArchiveException) NeedPass(pass != null) else x }
        t.renameTo(File(work, "$n")); synchronized(lock) { lock.notifyAll() }
    }

    fun open(i: Int): InputStream {
        val it = items[i]; if (locked && pass == null) throw NeedPass(false)
        zip?.let { z -> return z.getInputStream(z.getEntry(it.key)) }
        val f = File(work, "$i")
        if (!imagesOnly && !f.exists()) { var k = 0; read { a, e -> if ("$k" == it.key) { save(a, e, i); false } else { k++; true } } }
        synchronized(lock) { while (!f.exists() && !done && !closed) lock.wait(1000) }
        if (!f.exists()) throw IllegalStateException(failed ?: L("이 쪽을 읽지 못했습니다", "Couldn't read this page"))
        return f.inputStream()
    }
    /** 통째로 풀 때 쓸 폴더 안 자리 — 묶음에 적힌 이름은 믿지 않고 다듬는다(밖으로 나가는 '..'·겹치는 이름). 순서가 같아 언제 불러도 같은 답이다. */
    fun plan(stem: String): List<String> {
        val seen = HashSet<String>()
        val cut = items.map { it.name.split('/').filter { p -> p.isNotBlank() && p != "." && p != ".." }.map { p -> Docs.fit(p.trimEnd('.', ' ').ifEmpty { "_" }) }.ifEmpty { listOf(L("이름 없음", "Untitled")) } }
        val same = cut.isNotEmpty() && cut.all { it.size > 1 && it[0] == Docs.fit(stem) }             // 폴더째 묶은 것은 같은 이름 폴더를 두 겹으로 만들지 않는다
        val dirs = HashSet<String>(); cut.forEach { p -> val q = if (same) p.drop(1) else p; for (k in 1 until q.size) dirs.add(q.take(k).joinToString("/").lowercase()) }
        return cut.map { p0 -> val p = if (same) p0.drop(1) else p0; val full = p.joinToString("/"); val dot = full.lastIndexOf('.').takeIf { it > full.lastIndexOf('/') + 1 } ?: full.length
            var n = full; var k = 1; while (n.lowercase() in dirs || !seen.add(n.lowercase())) n = "${full.substring(0, dot)} (${k++})${full.substring(dot)}"; n }
    }
    /** 모두 풀기 — to 는 새로 만든 빈 폴더. 막히면 부른 쪽이 그 폴더를 지운다. */
    fun unpackAll(to: File, stem: String, step: (Int) -> Unit) {
        if (locked && pass == null) throw NeedPass(false)
        val rel = plan(stem); val root = to.canonicalPath + "/"; var n = 0; room = minOf(20_000_000_000L, to.usableSpace - 300_000_000L)
        if (items.sumOf { maxOf(0L, it.size) } > room) throw IllegalStateException(FULL)
        fun place(i: Int): File { val o = File(to, rel[i]); if (!o.canonicalPath.startsWith(root)) throw IllegalStateException(L("이름이 이상한 파일이 있어 멈췄습니다", "Stopped: a file inside has an unsafe name")); o.parentFile!!.mkdirs(); return o }
        val z = zip
        if (z != null) { val b = ByteArray(262144); items.forEachIndexed { i, it -> z.getInputStream(z.getEntry(it.key)).use { s -> place(i).outputStream().use { o -> while (true) { val k = s.read(b); if (k < 0) break; room -= k; if (room < 0) throw IllegalStateException(FULL); o.write(b, 0, k) } } }; step(++n) } }
        else { var k = 0; read { a, e -> order["$k"]?.let { i -> room -= maxOf(0L, ArchiveEntry.size(e)); if (room < 0) throw IllegalStateException(FULL)
                try { ParcelFileDescriptor.open(place(i), ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_TRUNCATE).use { La.readDataIntoFd(a, it.fd) } }
                catch (x: me.zhanghai.android.libarchive.ArchiveException) { throw if (locked) NeedPass(pass != null) else IllegalStateException(L("묶음을 푸는 중 막혔습니다 — 파일이 손상됐을 수 있습니다", "Extraction stopped. The archive may be damaged"), x) }
                step(++n) }; k++; true }; if (n < items.size) throw IllegalStateException(L("묶음을 끝까지 풀지 못했습니다 — 파일이 손상됐을 수 있습니다", "Couldn't extract everything. The archive may be damaged")) }
    }
    override fun close() { closed = true; zip?.close() }
}
