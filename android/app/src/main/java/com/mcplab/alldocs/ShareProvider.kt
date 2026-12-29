package com.mcplab.alldocs

import android.content.ContentProvider
import android.content.ContentValues
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap

/** '보내기' 할 때 고른 문서 한 개만 읽기로 내준다(주소를 받은 앱만 — 매니페스트에서 바깥 접근은 막아 둠). */
class ShareProvider : ContentProvider() {
    companion object { fun uri(id: Long): Uri = Uri.parse("content://com.mcplab.alldocs.share/$id") }
    private fun doc(u: Uri) = App.docs(context!!).need(u.lastPathSegment!!.toLong())
    override fun onCreate() = true
    override fun getType(uri: Uri): String = MimeTypeMap.getSingleton().getMimeTypeFromExtension(doc(uri).ext) ?: "application/octet-stream"
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor { if (mode != "r") throw SecurityException("읽기만 됩니다"); return ParcelFileDescriptor.open(doc(uri).file, ParcelFileDescriptor.MODE_READ_ONLY) }
    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): MatrixCursor {
        val d = doc(uri); return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply { addRow(arrayOf<Any>(d.name, d.file.length())) }
    }
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?) = 0
}

object App {
    @Volatile private var d: Docs? = null
    fun docs(c: android.content.Context): Docs = d ?: synchronized(this) { d ?: Docs(c.applicationContext).also { d = it } }
}
