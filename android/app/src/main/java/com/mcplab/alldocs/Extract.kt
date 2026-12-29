package com.mcplab.alldocs

import android.graphics.pdf.PdfRenderer
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Xml
import org.xmlpull.v1.XmlPullParser
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.util.zip.Inflater
import java.util.zip.ZipFile

/** 문서에서 글자만 뽑는다 — '내용으로 찾기'·'글자만 크게 보기'·'소리로 듣기' 셋이 같이 쓴다. */
object Extract {
    class Unsupported(msg: String) : Exception(msg)

    private val PLAIN = setOf("txt", "md", "markdown", "log", "json", "xml", "yaml", "yml", "csv", "tsv", "srt", "smi", "ini", "tex", "rst",
        "py", "js", "ts", "java", "kt", "c", "cpp", "h", "cs", "sql", "sh", "bat", "css")

    fun text(f: File, ext: String, max: Int): String {
        val sb = StringBuilder()
        when (ext) {
            in PLAIN -> f.inputStream().use { sb.append(decode(it.readLimited(max * 3L))) }
            "html", "htm" -> f.inputStream().use { sb.append(stripHtml(decode(it.readLimited(max * 4L)))) }
            "docx", "docm" -> zip(f) { z -> z.xml("word/document.xml") { walk(it, sb, max, "t", "p", "tc") } }
            "hwpx" -> zip(f) { z ->
                z.names(Regex("Contents/section(\\d+)\\.xml")).forEach { n -> z.xml(n) { walk(it, sb, max, "t", "p", "tc") } }
            }
            "pptx", "pptm" -> zip(f) { z ->
                z.names(Regex("ppt/slides/slide(\\d+)\\.xml")).forEach { n -> z.xml(n) { walk(it, sb, max, "t", "p", "tc") }; sb.append('\n') }
            }
            "xlsx", "xlsm" -> zip(f) { z -> xlsx(z, sb, max) }
            "odt", "ods", "odp" -> zip(f) { z -> z.xml("content.xml") { walk(it, sb, max, null, "p", "table-cell") } }
            "epub" -> zip(f) { z ->
                z.entries().asSequence().filter { it.name.matches(Regex(".*\\.(xhtml|html|htm)", RegexOption.IGNORE_CASE)) }.sortedBy { it.name }
                    .forEach { e -> if (sb.length < max) sb.append(stripHtml(z.getInputStream(e).use { decode(it.readLimited(2_000_000)) })).append('\n') }
            }
            "hwp" -> hwp(f, sb, max)
            "doc" -> doc(f, sb)
            "xls" -> xls(f, sb, max)
            "ppt" -> ppt(f, sb)
            "rtf" -> f.inputStream().use { sb.append(rtf(it.readLimited(8_000_000))) }
            "pdf" -> pdf(f, sb, max)
            else -> throw Unsupported(L("이 형식은 글자를 뽑을 수 없습니다", "Text can't be extracted from this format"))
        }
        if (sb.length > max) sb.setLength(max)
        return sb.toString().replace("\u0000", "").replace(Regex("[ \\t]+\\n"), "\n").replace(Regex("\\n{3,}"), "\n\n").trim()
    }

    // ── 글자 부호 ───────────────────────────────────────────
    /** 한글 윈도우에서 만든 옛 글(CP949)이 깨지지 않게 가려 읽는다. */
    fun decode(b: ByteArray): String {
        if (b.size >= 3 && b[0] == 0xEF.toByte() && b[1] == 0xBB.toByte() && b[2] == 0xBF.toByte()) return String(b, 3, b.size - 3, Charsets.UTF_8)
        if (b.size >= 2 && b[0] == 0xFF.toByte() && b[1] == 0xFE.toByte()) return String(b, 2, b.size - 2, Charsets.UTF_16LE)
        if (b.size >= 2 && b[0] == 0xFE.toByte() && b[1] == 0xFF.toByte()) return String(b, 2, b.size - 2, Charsets.UTF_16BE)
        // 읽다 만 끝 글자 때문에 틀렸다고 보지 않게 뒤 몇 바이트는 빼고 확인한다
        for (cut in 0..3) {
            if (b.size - cut < 0) break
            try {
                return Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(b, 0, b.size - cut)).toString()
            } catch (_: java.nio.charset.CharacterCodingException) { }
        }
        return String(b, Charset.forName("x-windows-949"))
    }

    fun InputStream.readLimited(max: Long): ByteArray {
        val out = ByteArrayOutputStream(); val buf = ByteArray(65536)
        while (out.size() < max) { val n = read(buf, 0, minOf(buf.size.toLong(), max - out.size()).toInt()); if (n < 0) break; out.write(buf, 0, n) }
        return out.toByteArray()
    }

    private val BLOCK = Regex("(?i)</?(p|div|br|li|tr|h[1-6]|section|article|blockquote|pre|table)\\b[^>]*>")
    private fun stripHtml(s: String): String = s.replace(Regex("(?is)<(script|style|head)\\b.*?</\\1>"), " ").replace(BLOCK, "\n").replace(Regex("<[^>]+>"), "")
        .replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")

    // ── 압축 묶음(XML) 문서 ─────────────────────────────────
    private inline fun zip(f: File, body: (ZipFile) -> Unit) = ZipFile(f).use(body)
    private fun ZipFile.names(r: Regex) = entries().asSequence().mapNotNull { e -> r.matchEntire(e.name)?.let { e.name to (it.groupValues[1].toIntOrNull() ?: 0) } }
        .sortedBy { it.second }.map { it.first }.toList()

    private inline fun ZipFile.xml(name: String, body: (XmlPullParser) -> Unit) {
        val e = getEntry(name) ?: return
        getInputStream(e).use { s -> body(Xml.newPullParser().apply { setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true); setInput(s, null) }) }
    }

    /** textTag 가 null 이면 문단 안 글자를 모두, 아니면 그 꼬리표 안 글자만 */
    private fun walk(p: XmlPullParser, sb: StringBuilder, max: Int, textTag: String?, para: String, cell: String) {
        var inText = 0; var cells = 0
        while (sb.length < max) {
            when (p.next()) {
                XmlPullParser.END_DOCUMENT -> return
                XmlPullParser.START_TAG -> when (p.name) {
                    textTag -> inText++
                    cell -> cells++
                    "tab" -> if (inText == 0 || textTag == "t") sb.append('\t')
                    "br", "lineBreak", "line-break" -> sb.append('\n')
                    para -> if (textTag == null) inText++
                }
                XmlPullParser.TEXT -> if (inText > 0) sb.append(p.text)
                XmlPullParser.END_TAG -> when (p.name) {
                    textTag -> inText--
                    para -> { if (textTag == null) inText--; sb.append(if (cells > 0) ' ' else '\n') }
                    cell -> { cells--; sb.append('\t') }
                    "tr", "table-row" -> sb.append('\n')
                }
            }
        }
    }

    private fun xlsx(z: ZipFile, sb: StringBuilder, max: Int) {
        val shared = ArrayList<String>(); val one = StringBuilder(); var chars = 0
        z.xml("xl/sharedStrings.xml") { p ->
            var t = false; var skip = false
            loop@ while (true) when (p.next()) {
                XmlPullParser.END_DOCUMENT -> break@loop
                XmlPullParser.START_TAG -> when (p.name) { "si" -> one.setLength(0); "t" -> t = !skip; "rPh" -> skip = true }
                XmlPullParser.TEXT -> if (t) one.append(p.text)
                XmlPullParser.END_TAG -> when (p.name) { "t" -> t = false; "rPh" -> skip = false; "si" -> { shared.add(one.toString()); chars += one.length; if (chars > max * 2) break@loop } }
            }
        }
        z.names(Regex("xl/worksheets/sheet(\\d+)\\.xml")).forEach { n ->
            z.xml(n) { p ->
                var type = ""; var inV = false; val v = StringBuilder()
                loop@ while (sb.length < max) when (p.next()) {
                    XmlPullParser.END_DOCUMENT -> break@loop
                    XmlPullParser.START_TAG -> when (p.name) { "c" -> { type = p.getAttributeValue(null, "t") ?: ""; v.setLength(0) }; "v", "t" -> inV = true }
                    XmlPullParser.TEXT -> if (inV) v.append(p.text)
                    XmlPullParser.END_TAG -> when (p.name) {
                        "v", "t" -> inV = false
                        "c" -> if (v.isNotEmpty()) sb.append(if (type == "s") shared.getOrElse(v.toString().toIntOrNull() ?: -1) { "" } else v).append('\t')
                        "row" -> sb.append('\n')
                    }
                }
            }
            sb.append('\n')
        }
    }

    // ── 옛 묶음 파일(CFB): HWP·DOC·XLS·PPT ──────────────────
    class Cfb(private val d: ByteArray) {
        private val b = ByteBuffer.wrap(d).order(ByteOrder.LITTLE_ENDIAN)
        private val sec: Int; private val fat: IntArray; private val mini: IntArray; private val miniData: ByteArray
        class Ent(val name: String, val type: Int, val start: Int, val size: Int, val left: Int, val right: Int, val child: Int)
        private val ents = ArrayList<Ent>()
        val streams = LinkedHashMap<String, Ent>()

        init {
            if (d.size < 1536 || b.getLong(0) != -0x1ee54e5e1fee3030L) throw Unsupported(L("문서 파일이 아니거나 손상됐습니다", "This isn't a document, or it's damaged"))
            sec = 1 shl b.getShort(30).toInt()
            val difat = ArrayList<Int>()
            for (i in 0 until 109) difat.add(b.getInt(76 + i * 4))
            var ds = b.getInt(68); var guard = 0
            while (ds >= 0 && guard++ < 10000) { val o = off(ds); for (i in 0 until sec / 4 - 1) difat.add(b.getInt(o + i * 4)); ds = b.getInt(o + sec - 4) }
            val fs = difat.filter { it >= 0 && off(it) + sec <= d.size }
            fat = IntArray(fs.size * sec / 4)
            fs.forEachIndexed { k, s -> for (i in 0 until sec / 4) fat[k * sec / 4 + i] = b.getInt(off(s) + i * 4) }
            val dir = chain(b.getInt(48), -1)
            val db = ByteBuffer.wrap(dir).order(ByteOrder.LITTLE_ENDIAN)
            for (i in 0 until dir.size / 128) {
                val o = i * 128; val nl = db.getShort(o + 64).toInt().coerceIn(0, 64)
                ents.add(Ent(String(dir, o, maxOf(0, nl - 2), Charsets.UTF_16LE), dir[o + 66].toInt(), db.getInt(o + 116), db.getInt(o + 120), db.getInt(o + 68), db.getInt(o + 72), db.getInt(o + 76)))
            }
            val mf = chain(b.getInt(60), -1); val mb = ByteBuffer.wrap(mf).order(ByteOrder.LITTLE_ENDIAN)
            mini = IntArray(mf.size / 4) { mb.getInt(it * 4) }
            miniData = ents.firstOrNull()?.let { chain(it.start, it.size) } ?: ByteArray(0)
            ents.firstOrNull()?.let { visit(it.child, "", 0) }
        }

        private fun off(s: Int) = (s + 1) * sec
        private fun chain(start: Int, size: Int): ByteArray {
            val out = ByteArrayOutputStream(); var s = start; var n = 0
            while (s >= 0 && s < fat.size && n++ <= fat.size) { val o = off(s); if (o >= d.size) break; out.write(d, o, minOf(sec, d.size - o)); s = fat[s] }
            val r = out.toByteArray(); return if (size in 0 until r.size) r.copyOf(size) else r
        }
        private fun visit(i: Int, path: String, depth: Int) {
            val stack = ArrayDeque<Int>(); val seen = HashSet<Int>(); stack.add(i)
            while (stack.isNotEmpty()) {
                val k = stack.removeLast(); if (k < 0 || k >= ents.size || !seen.add(k)) continue
                val e = ents[k]
                if (e.type == 2) streams[path + e.name] = e else if (e.type == 1 && depth < 8) visit(e.child, path + e.name + "/", depth + 1)
                stack.add(e.left); stack.add(e.right)
            }
        }
        fun read(name: String): ByteArray? {
            val e = streams[name] ?: return null
            if (e.size >= 4096) return chain(e.start, e.size)
            val out = ByteArrayOutputStream(); var s = e.start; var n = 0
            while (s >= 0 && s < mini.size && n++ <= mini.size) { val o = s * 64; if (o >= miniData.size) break; out.write(miniData, o, minOf(64, miniData.size - o)); s = mini[s] }
            val r = out.toByteArray(); return if (e.size < r.size) r.copyOf(e.size) else r
        }
    }

    private fun cfb(f: File): Cfb { if (f.length() > 80_000_000) throw Unsupported(L("파일이 너무 큽니다", "The file is too big")); return Cfb(f.readBytes()) }
    private fun le(b: ByteArray) = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN)

    private fun inflateRaw(b: ByteArray, max: Int): ByteArray {
        val inf = Inflater(true); inf.setInput(b); val out = ByteArrayOutputStream(); val buf = ByteArray(65536)
        try { while (!inf.finished() && out.size() < max) { val n = inf.inflate(buf); if (n == 0) break; out.write(buf, 0, n) } } catch (_: java.util.zip.DataFormatException) { } finally { inf.end() }
        return out.toByteArray()
    }

    private fun hwp(f: File, sb: StringBuilder, max: Int) {
        // 확장자만 hwp 이고 속은 새 형식(HWPX)인 파일도 있다
        f.inputStream().use { if (it.read() == 'P'.code && it.read() == 'K'.code) { sb.append(text(f, "hwpx", max)); return } }
        val c = cfb(f); val head = c.read("FileHeader") ?: throw Unsupported(L("한글 문서가 아닙니다", "This isn't an HWP document"))
        val flags = le(head).getInt(36)
        if (flags and 2 != 0) throw Unsupported(L("암호가 걸린 한글 문서입니다", "This HWP document is password-protected"))
        val body = c.streams.keys.filter { it.startsWith("BodyText/Section") }.sortedBy { it.removePrefix("BodyText/Section").toIntOrNull() ?: 0 }
        if (flags and 4 == 0) for (n in body) {
            if (sb.length >= max) break
            var d = c.read(n) ?: continue
            if (flags and 1 != 0) d = inflateRaw(d, 60_000_000)
            val b = le(d); var p = 0
            while (p + 4 <= d.size && sb.length < max) {
                val h = b.getInt(p); p += 4; val tag = h and 0x3FF; var size = (h ushr 20) and 0xFFF
                if (size == 0xFFF) { if (p + 4 > d.size) break; size = b.getInt(p); p += 4 }
                if (size < 0 || p + size > d.size) break
                if (tag == 67) {
                    var i = p; val end = p + size
                    while (i + 1 < end) {
                        val ch = b.getShort(i).toInt() and 0xFFFF
                        when {
                            ch >= 32 -> { sb.append(ch.toChar()); i += 2 }
                            ch == 9 -> { sb.append('\t'); i += 16 }
                            ch == 10 || ch == 13 -> { sb.append('\n'); i += 2 }
                            ch == 0 || ch in 24..31 -> { if (ch >= 30) sb.append(' '); i += 2 }
                            else -> i += 16
                        }
                    }
                    if (sb.isNotEmpty() && sb.last() != '\n') sb.append('\n')
                }
                p += size
            }
        }
        if (sb.isBlank()) c.read("PrvText")?.let { sb.append(String(it, Charsets.UTF_16LE)) }   // 배포용 문서는 앞부분 미리보기 글만 읽힌다
    }

    private fun doc(f: File, sb: StringBuilder) {
        f.inputStream().use { s -> val h = s.readLimited(8); if (!(h.size == 8 && h[0] == 0xD0.toByte())) {
            val t = f.inputStream().use { decode(it.readLimited(8_000_000)) }            // 이름만 doc 인 웹·RTF 파일
            sb.append(if (t.startsWith("{\\rtf")) rtf(f.readBytes()) else stripHtml(t)); return } }
        val c = cfb(f); val w = c.read("WordDocument") ?: throw Unsupported(L("워드 문서가 아닙니다", "This isn't a Word document")); val b = le(w)
        val fl = b.getShort(10).toInt()
        if (fl and 0x100 != 0) throw Unsupported(L("암호가 걸린 워드 문서입니다", "This Word document is password-protected"))
        val t = c.read(if (fl and 0x200 != 0) "1Table" else "0Table") ?: throw Unsupported(L("너무 옛 워드 문서입니다", "This Word document is too old")); val tb = le(t)
        var p = b.getInt(0x1A2); val end = p + b.getInt(0x1A6)
        while (p in 0 until minOf(end, t.size - 5)) {
            if (t[p].toInt() == 1) { p += 3 + (tb.getShort(p + 1).toInt() and 0xFFFF); continue }
            if (t[p].toInt() != 2) break
            val lcb = tb.getInt(p + 1); val s = p + 5; val n = (lcb - 4) / 12
            for (i in 0 until n) {
                val len = tb.getInt(s + (i + 1) * 4) - tb.getInt(s + i * 4); val fc = tb.getInt(s + (n + 1) * 4 + i * 8 + 2)
                if (len <= 0) continue
                if (fc and 0x40000000 != 0) { val o = (fc and 0x3FFFFFFF) / 2; if (o + len <= w.size) sb.append(String(w, o, len, Charset.forName("windows-1252"))) }
                else if (fc >= 0 && fc + len * 2 <= w.size) sb.append(String(w, fc, len * 2, Charsets.UTF_16LE))
            }
            break
        }
        // 표 칸(7)·줄바꿈(11)·쪽나눔(12)·문단(13), 자리표(19~21) 앞 명령문은 뺀다
        val raw = sb.toString(); sb.setLength(0); var field = 0
        for (ch in raw) when (ch.code) { 19 -> field++; 20 -> if (field > 0) field--; 21 -> if (field > 0) field--; 7 -> sb.append('\t'); 11, 12, 13 -> sb.append('\n'); else -> if (field == 0 && (ch.code >= 32 || ch == '\t')) sb.append(ch) }
    }

    private fun ppt(f: File, sb: StringBuilder) {
        val d = cfb(f).read("PowerPoint Document") ?: throw Unsupported(L("파워포인트 문서가 아닙니다", "This isn't a PowerPoint document")); val b = le(d); var p = 0
        while (p + 8 <= d.size) {
            val v = b.getShort(p).toInt() and 0xFFFF; val type = b.getShort(p + 2).toInt() and 0xFFFF; val len = b.getInt(p + 4); p += 8
            if (v and 0xF == 0xF) continue
            if (len < 0 || p + len > d.size) break
            if (type == 4000) sb.append(String(d, p, len, Charsets.UTF_16LE).replace('\r', '\n')).append('\n')
            else if (type == 4008) sb.append(String(d, p, len, Charsets.ISO_8859_1).replace('\r', '\n')).append('\n')
            p += len
        }
    }

    private fun xls(f: File, sb: StringBuilder, max: Int) {
        f.inputStream().use { s -> val h = s.readLimited(8); if (!(h.size == 8 && h[0] == 0xD0.toByte())) {
            if (h.size > 1 && h[0] == 'P'.code.toByte() && h[1] == 'K'.code.toByte()) sb.append(text(f, "xlsx", max))
            else sb.append(stripHtml(f.inputStream().use { decode(it.readLimited(8_000_000)) })); return } }   // 은행 사이트가 주는 '이름만 xls' 웹 표
        val c = cfb(f); val d = c.read("Workbook") ?: c.read("Book") ?: throw Unsupported(L("엑셀 문서가 아닙니다", "This isn't an Excel document")); val b = le(d)
        val parts = ArrayList<IntArray>(); var p = 0; var inSst = false
        while (p + 4 <= d.size) {
            val t = b.getShort(p).toInt() and 0xFFFF; val n = b.getShort(p + 2).toInt() and 0xFFFF; p += 4
            if (p + n > d.size) break
            if (t == 0x2F) throw Unsupported(L("암호가 걸린 엑셀 문서입니다", "This Excel document is password-protected"))
            if (t == 0xFC) { parts.add(intArrayOf(p, p + n)); inSst = true } else if (t == 0x3C && inSst) parts.add(intArrayOf(p, p + n)) else inSst = false
            p += n
        }
        if (parts.isEmpty()) return
        var k = 0; var o = parts[0][0] + 8; val total = b.getInt(parts[0][0] + 4)
        fun room() = parts[k][1] - o
        fun need(n: Int): Boolean { while (room() < n) { if (room() > 0 && n > 1 && room() < n) { /* 숫자 칸은 토막 경계에서 갈리지 않는다 */ }; if (k + 1 >= parts.size) return false; k++; o = parts[k][0] }; return true }
        fun skip(n0: Int): Boolean { var n = n0; while (n > 0) { if (room() == 0 && !need(1)) return false; val s = minOf(n, room()); o += s; n -= s }; return true }
        for (i in 0 until total) {
            if (sb.length >= max || !need(3)) return
            val cch = b.getShort(o).toInt() and 0xFFFF; var g = d[o + 2].toInt(); o += 3
            var runs = 0; var extn = 0
            if (g and 8 != 0) { if (!need(2)) return; runs = b.getShort(o).toInt() and 0xFFFF; o += 2 }
            if (g and 4 != 0) { if (!need(4)) return; extn = b.getInt(o); o += 4 }
            var left = cch
            while (left > 0) {
                if (room() == 0) { if (!need(1)) return; g = d[o].toInt(); o++ }          // 이어지는 토막은 첫 칸이 글자 너비 표시
                val w = if (g and 1 != 0) 2 else 1; val n = minOf(left, room() / w); if (n == 0) { o = parts[k][1]; continue }
                sb.append(String(d, o, n * w, if (w == 2) Charsets.UTF_16LE else Charsets.ISO_8859_1)); o += n * w; left -= n
            }
            sb.append('\n')
            if (!skip(runs * 4 + extn)) return
        }
    }

    private fun rtf(b: ByteArray): String {
        val s = String(b, Charsets.ISO_8859_1); val out = StringBuilder(); val bytes = ByteArrayOutputStream(); val cs = Charset.forName("x-windows-949")
        fun flush() { if (bytes.size() > 0) { out.append(String(bytes.toByteArray(), cs)); bytes.reset() } }
        var i = 0; val skip = ArrayDeque<Boolean>(); var hide = false; var uc = 0
        while (i < s.length) {
            val c = s[i]
            when {
                c == '{' -> { skip.addLast(hide); i++ }
                c == '}' -> { flush(); hide = skip.removeLastOrNull() ?: false; i++ }
                c == '\\' && i + 1 < s.length -> {
                    val n = s[i + 1]
                    if (n == '\'') { if (uc > 0) uc-- else if (!hide) bytes.write(s.substring(i + 2, minOf(i + 4, s.length)).toIntOrNull(16) ?: 32); i += 4 }
                    else if (!n.isLetter()) { if (n == '*') hide = true else if (!hide && n in "\\{}") { flush(); out.append(n) }; i += 2 }
                    else {
                        var j = i + 1; while (j < s.length && s[j].isLetter()) j++
                        val w = s.substring(i + 1, j); val st = j; if (j < s.length && s[j] == '-') j++; while (j < s.length && s[j].isDigit()) j++
                        val num = s.substring(st, j).toIntOrNull(); if (j < s.length && s[j] == ' ') j++
                        when (w) { "par", "line", "row", "page" -> if (!hide) { flush(); out.append('\n') }; "tab", "cell" -> if (!hide) { flush(); out.append('\t') }
                            "u" -> if (!hide && num != null) { flush(); out.append((num and 0xFFFF).toChar()); uc = 1 }
                            "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer" -> hide = true }
                        i = j
                    }
                }
                c == '\r' || c == '\n' -> i++
                else -> { if (uc > 0) uc-- else if (!hide) bytes.write(c.code); i++ }
            }
        }
        flush(); return out.toString()
    }

    private fun pdf(f: File, sb: StringBuilder, max: Int) {
        if (Build.VERSION.SDK_INT < 35) throw Unsupported(L("이 폰의 안드로이드 판에서는 PDF 글자를 뽑을 수 없습니다", "Extracting PDF text needs a newer Android version"))
        ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
            PdfRenderer(fd).use { r ->
                for (i in 0 until r.pageCount) {
                    if (sb.length >= max) break
                    r.openPage(i).use { p -> p.textContents.forEach { sb.append(it.text) } }
                    sb.append("\n\n")
                }
            }
        }
    }
}
