package com.mcplab.alldocs

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.pdf.LoadParams
import android.graphics.pdf.PdfRenderer
import android.os.Build
import android.os.ParcelFileDescriptor
import com.mcplab.alldocs.Extract.readLimited
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipFile

/** PDF 한 권을 열어 둔 것 — 쪽을 그림으로 그려 준다(그리개는 한 번에 한 쪽만 된다). */
class Pdf(f: File, pass: String?) : AutoCloseable {
    private val fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
    private val r: PdfRenderer = try {
        if (pass != null && Build.VERSION.SDK_INT >= 35) PdfRenderer(fd, LoadParams.Builder().setPassword(pass).build()) else PdfRenderer(fd)
    } catch (t: Throwable) { fd.close(); throw t }
    val count = r.pageCount
    @Synchronized fun sizes(from: Int, n: Int): List<IntArray> = (from until minOf(count, from + n)).map { i -> r.openPage(i).use { intArrayOf(it.width, it.height) } }
    @Synchronized fun page(i: Int, width: Int): ByteArray = r.openPage(i).use { p ->
        // 아주 긴 쪽(영수증·도면)도 메모리를 넘기지 않게 넓이를 묶는다
        var w = width.coerceIn(64, 3200); var h = (w.toLong() * p.height / maxOf(1, p.width)).toInt()
        val lim = 12_000_000.0; if (w.toDouble() * h > lim) { val k = Math.sqrt(lim / (w.toDouble() * h)); w = (w * k).toInt(); h = (h * k).toInt() }
        val b = Bitmap.createBitmap(w, maxOf(1, h), Bitmap.Config.ARGB_8888); b.eraseColor(Color.WHITE)
        p.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        ByteArrayOutputStream(262144).also { b.compress(Bitmap.CompressFormat.JPEG, 90, it); b.recycle() }.toByteArray()
    }
    /** 낱말이 든 쪽과 자리(쪽 크기에 대한 비율) — 200곳까지 */
    fun find(q: String): org.json.JSONArray {
        if (Build.VERSION.SDK_INT < 35) throw Extract.Unsupported(L("이 폰의 안드로이드 판에서는 PDF 속 찾기가 안 됩니다", "Searching inside PDFs needs a newer Android version"))
        val out = org.json.JSONArray()
        for (i in 0 until count) { if (out.length() >= 200) break
            synchronized(this) { r.openPage(i).use { p -> p.searchText(q).forEach { m -> out.put(org.json.JSONObject().put("p", i).put("r", org.json.JSONArray().apply { m.bounds.forEach { b -> put(org.json.JSONArray().put(b.left / p.width).put(b.top / p.height).put(b.width() / p.width).put(b.height() / p.height)) } })) } } } }
        return out
    }
    @Synchronized override fun close() { r.close(); fd.close() }
}

/** 목록에 붙는 작은 표지 그림. 없으면 null — 화면이 종류 그림을 대신 보여 준다. */
object Covers {
    fun make(d: Docs.Doc, dir: File): File? {
        val out = File(dir, "${d.id}-${d.mtime}.jpg"); if (out.exists()) return out.takeIf { it.length() > 0 }
        dir.mkdirs(); val bytes = runCatching { raw(d) }.getOrNull()
        val b = bytes?.let { small(it, 360) }
        if (b == null) out.createNewFile() else out.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 82, it) }
        return out.takeIf { it.length() > 0 }
    }
    private fun raw(d: Docs.Doc): ByteArray? = when (d.ext) {
        "pdf" -> Pdf(d.file, null).use { it.page(0, 360) }
        "hwpx" -> entry(d.file, "Preview/PrvImage.png")
        "hwp" -> if (d.size < 30_000_000) Extract.Cfb(d.file.readBytes()).read("PrvImage") else null
        "docx", "pptx", "xlsx" -> entry(d.file, "docProps/thumbnail.jpeg")
        "epub" -> epub(d.file)
        "cbz", "zip" -> if (d.kind != "comic") null else Archive.openZip(d.file).use { z -> z.entries().asSequence().filter { !it.isDirectory && Archive.isImage(it.name) }.minWithOrNull { a, b -> Docs.natural.compare(a.name, b.name) }?.let { e -> z.getInputStream(e).use { it.readLimited(30_000_000) } } }
        else -> null
    }
    private fun entry(f: File, n: String) = ZipFile(f).use { z -> z.getEntry(n)?.let { e -> z.getInputStream(e).use { it.readLimited(20_000_000) } } }
    private fun epub(f: File): ByteArray? = ZipFile(f).use { z ->
        fun s(n: String) = z.getEntry(n)?.let { e -> z.getInputStream(e).use { String(it.readLimited(3_000_000)) } }
        val opf = Regex("full-path=\"([^\"]+)\"").find(s("META-INF/container.xml") ?: "")?.groupValues?.get(1); val x = opf?.let { s(it) } ?: ""
        val tags = Regex("<(?:\\w+:)?item\\b[^>]*>").findAll(x).map { it.value }.toList()
        fun at(t: String, k: String) = Regex("\\b$k=\"([^\"]*)\"").find(t)?.groupValues?.get(1)
        val id = Regex("<(?:\\w+:)?meta\\b[^>]*name=\"cover\"[^>]*>").find(x)?.value?.let { at(it, "content") }
        val t = tags.firstOrNull { at(it, "properties")?.contains("cover-image") == true } ?: tags.firstOrNull { id != null && at(it, "id") == id }
        val href = t?.let { at(it, "href") }?.let { java.net.URI(opf ?: "").resolve(it).path }
        val e = href?.let { z.getEntry(it) } ?: z.entries().asSequence().firstOrNull { Archive.isImage(it.name) && it.name.contains("cover", true) }
        e?.let { v -> z.getInputStream(v).use { it.readLimited(20_000_000) } }
    }
    fun small(b: ByteArray, w: Int): Bitmap? {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }; BitmapFactory.decodeByteArray(b, 0, b.size, o); if (o.outWidth <= 0) return null
        o.inSampleSize = 1; while (o.outWidth / (o.inSampleSize * 2) >= w) o.inSampleSize *= 2
        o.inJustDecodeBounds = false; o.inPreferredConfig = Bitmap.Config.RGB_565; return BitmapFactory.decodeByteArray(b, 0, b.size, o)
    }
}
