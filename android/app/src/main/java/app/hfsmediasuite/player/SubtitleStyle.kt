package app.hfsmediasuite.player

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.provider.OpenableColumns
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import dev.jdtech.mpv.MPVLib
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.util.Locale
import kotlin.math.roundToInt

/** Your subtitle look, kept between films. Every value is exact, and the font can be any file you add. */
class SubStyle(private val prefs: SharedPreferences) {
    class Num(val key: String, val label: String, val min: Double, val max: Double, val step: Double, val decimals: Int)
    class Col(val key: String, val label: String, val def: Int)

    // mpv's own size and distance from the edge, read when the player starts
    var baseSize = 38.0
    var baseMargin = 22.0

    val size = Num("sub2Size", "size", 8.0, 200.0, 1.0, 0)
    val spacing = Num("sub2Spacing", "letter spacing", -5.0, 20.0, 0.5, 1)
    val outline = Num("sub2Outline", "thickness", 0.0, 12.0, 0.1, 1)
    val shadow = Num("sub2Shadow", "distance", 0.0, 12.0, 0.1, 1)
    val blur = Num("sub2Blur", "softness · blur", 0.0, 20.0, 0.1, 1)
    val boxPad = Num("sub2BoxPad", "padding", 0.0, 20.0, 0.5, 1)
    val pos = Num("sub2Pos", "height · 100 is the bottom", 0.0, 150.0, 1.0, 0)
    val margin = Num("sub2Margin", "gap from the edge", 0.0, 300.0, 1.0, 0)

    val text = Col("sub2Text", "color", 0xFFFFFFFF.toInt())
    val outlineColor = Col("sub2OutlineColor", "color", 0xE6000000.toInt())
    val shadowColor = Col("sub2ShadowColor", "color", 0x80000000.toInt())
    val boxColor = Col("sub2BoxColor", "color", 0xA6000000.toInt())

    private val nums get() = listOf(size, spacing, outline, shadow, blur, boxPad, pos, margin)
    private val cols get() = listOf(text, outlineColor, shadowColor, boxColor)

    private fun def(n: Num): Double = when (n) {
        size -> baseSize; outline -> 2.6; shadow -> 0.8; boxPad -> 2.0; pos -> 100.0; margin -> baseMargin; else -> 0.0
    }

    operator fun get(n: Num): Double = prefs.getFloat(n.key, Float.NaN).let { if (it.isNaN()) def(n) else it.toDouble() }
    operator fun set(n: Num, v: Double) { prefs.edit().putFloat(n.key, exact(n, v).toFloat()).apply() }
    fun exact(n: Num, v: Double): Double { val f = Math.pow(10.0, n.decimals.toDouble()); return (v.coerceIn(n.min, n.max) * f).roundToInt() / f }
    fun show(n: Num, v: Double = get(n)): String = if (n.decimals == 0) v.roundToInt().toString() else String.format(Locale.US, "%.${n.decimals}f", v)

    operator fun get(c: Col): Int = prefs.getInt(c.key, c.def)
    operator fun set(c: Col, v: Int) { prefs.edit().putInt(c.key, v).apply() }

    var bold: Boolean get() = prefs.getBoolean("sub2Bold", false); set(v) { prefs.edit().putBoolean("sub2Bold", v).apply() }
    var box: Boolean get() = prefs.getBoolean("sub2Box", false); set(v) { prefs.edit().putBoolean("sub2Box", v).apply() }
    /** Styled (ASS) subtitles: false keeps their own look, true puts your style (font included) on them too. */
    var mine: Boolean get() = prefs.getBoolean("subMine", false); set(v) { prefs.edit().putBoolean("subMine", v).apply() }
    /** The font's family name (what the subtitle renderer looks for) and the file it came from; empty is the built-in one. */
    var fontName: String get() = prefs.getString("sub2Font", "")!!; set(v) { prefs.edit().putString("sub2Font", v).apply() }
    var fontFile: String get() = prefs.getString("sub2FontFile", "")!!; set(v) { prefs.edit().putString("sub2FontFile", v).apply() }
    /** The weight picked from a family you added in several weights (0 when it has just one). */
    var weight: Int get() = prefs.getInt("sub2Weight", 0); set(v) { prefs.edit().putInt("sub2Weight", v).apply() }

    fun reset() {
        val e = prefs.edit()
        nums.forEach { e.remove(it.key) }; cols.forEach { e.remove(it.key) }
        listOf("sub2Bold", "sub2Box", "subMine", "sub2Font", "sub2FontFile", "sub2Weight").forEach { e.remove(it) }
        e.apply()
    }

    /** The earlier presets (size %, three colors, outline/shadow/box, three heights) carried over once, so nothing changes by itself. */
    fun migrate() {
        if (prefs.getBoolean("sub2", false)) return
        val e = prefs.edit().putBoolean("sub2", true)
        if (prefs.contains("subSize")) e.putFloat(size.key, (baseSize * prefs.getFloat("subSize", 1f)).roundToInt().toFloat())
        when (prefs.getString("subColor", null)) {
            "yellow" -> e.putInt(text.key, 0xFFFFE45C.toInt())
            "gray" -> e.putInt(text.key, 0xFFD0D0D0.toInt())
        }
        when (prefs.getString("subEdge", null)) {
            "shadow" -> e.putFloat(outline.key, 0.6f).putInt(outlineColor.key, 0x99000000.toInt()).putFloat(shadow.key, 2.2f).putInt(shadowColor.key, 0xB3000000.toInt())
            "box" -> e.putBoolean("sub2Box", true)
        }
        when (prefs.getString("subPlace", null)) {
            "a little higher" -> e.putFloat(pos.key, 92f)
            "higher" -> e.putFloat(pos.key, 84f)
        }
        e.apply()
    }

    fun apply(mpv: MPVLib) {
        fun p(k: String, v: String) { runCatching { mpv.setPropertyString(k, v) } }
        fun n(x: Num) = String.format(Locale.US, "%.2f", get(x))
        p("sub-font", fontName.ifEmpty { "Roboto" })
        p("sub-bold", if (bold) "yes" else "no")
        p("sub-scale", "1")
        p("sub-font-size", n(size))
        p("sub-spacing", n(spacing))
        p("sub-color", hex(get(text)))
        if (box) {
            p("sub-border-style", "background-box")
            p("sub-border-size", n(boxPad))
            p("sub-shadow-offset", "0")
            p("sub-blur", "0")
            // newer mpv paints the box with the back color, older with the shadow color: both get it
            p("sub-back-color", hex(get(boxColor))); p("sub-shadow-color", hex(get(boxColor)))
        } else {
            p("sub-border-style", "outline-and-shadow")
            // the renderer blurs the outline (and the shadow made from it) and keeps the letters sharp;
            // with no outline it would blur the letters, so a hair-thin invisible outline carries the blur
            val soft = get(blur) > 0 && get(outline) <= 0.0
            p("sub-border-size", if (soft) "0.1" else n(outline))
            p("sub-border-color", if (soft) "#01000000" else hex(get(outlineColor)))
            p("sub-shadow-offset", n(shadow))
            p("sub-blur", n(blur))
            p("sub-back-color", hex(get(shadowColor))); p("sub-shadow-color", hex(get(shadowColor)))
        }
        p("sub-pos", get(pos).roundToInt().toString())
        p("sub-margin-y", get(margin).roundToInt().toString())
        p("sub-ass-override", if (mine) "force" else "scale")
    }

    companion object {
        /** mpv's color form: #AARRGGBB */
        fun hex(argb: Int): String = String.format(Locale.US, "#%08X", argb)
    }
}

/**
 * The folder the subtitle renderer takes its fonts from: Android's own fonts (linked, not copied)
 * and the font files you added (copied in, names starting with u_).
 */
object SubFonts {
    private const val MINE = "u_"
    private const val MAX = 64L * 1024 * 1024
    private const val TTCF = 0x74746366
    private const val NAME = 0x6E616D65
    private const val OTTO = 0x4F54544F
    private val MAGIC = setOf(0x00010000, OTTO, 0x74727565, TTCF)
    private const val OS2 = 0x4F532F32
    private const val HEAD = 0x68656164
    private const val FVAR = 0x66766172
    private val faces = java.util.concurrent.ConcurrentHashMap<String, List<Face>>()

    /** One face in a font file: its family, style name, full name (what picks exactly this face), weight. */
    class Face(val file: File, val family: String, val style: String, val full: String, val weight: Int, val italic: Boolean, val variable: Boolean)

    /** The files you added that share a family name, e.g. Inter Light, Inter and Inter Bold. */
    class Family(val name: String, val faces: List<Face>) {
        val files get() = faces.map { it.file }.distinct()
        val regular: Face get() = faces.filter { !it.italic }.minByOrNull { Math.abs(it.weight - 400) } ?: faces.first()
        /** Upright weights to choose from: only separate files with fixed weights, and more than one. */
        val weights: List<Face> get() = if (faces.any { it.variable }) emptyList()
            else faces.filter { !it.italic }.groupBy { it.weight }.map { it.value.first() }.sortedBy { it.weight }.takeIf { it.size > 1 } ?: emptyList()
    }

    class Font(val file: File, val family: String)

    fun dir(c: Context) = File(c.filesDir, "subfonts")

    fun prepare(c: Context): File {
        val d = dir(c).apply { mkdirs() }
        // links to fonts an Android update took away go
        d.listFiles().orEmpty().forEach { if (!it.name.startsWith(MINE) && !it.exists()) it.delete() }
        File("/system/fonts").listFiles().orEmpty().forEach { f ->
            val link = File(d, f.name).toPath()
            if (!Files.exists(link, LinkOption.NOFOLLOW_LINKS)) runCatching { Files.createSymbolicLink(link, f.toPath()) }
        }
        // a phone that refuses the links still gets Roboto
        if (d.listFiles().orEmpty().none { !it.name.startsWith(MINE) && it.exists() }) {
            listOf("Roboto-Regular.ttf", "RobotoStatic-Regular.ttf", "DroidSans.ttf").map { File("/system/fonts", it) }
                .firstOrNull { it.canRead() }?.let { runCatching { it.copyTo(File(d, it.name), overwrite = true) } }
        }
        return d
    }

    fun families(c: Context): List<Family> = dir(c).listFiles().orEmpty()
        .filter { it.name.startsWith(MINE) && it.isFile }
        .flatMap { facesOf(it) }
        .groupBy { it.family.lowercase() }
        .map { (_, f) -> Family(f.first().family, f.sortedWith(compareBy({ it.italic }, { it.weight }))) }
        .sortedBy { it.name.lowercase() }

    fun has(c: Context, file: String) = file.isNotEmpty() && File(dir(c), file).isFile

    private fun facesOf(f: File): List<Face> = faces[f.name] ?: runCatching {
        RandomAccessFile(f, "r").use { r -> readFaces(f, r.channel.map(FileChannel.MapMode.READ_ONLY, 0, r.length())) }
    }.getOrDefault(emptyList()).also { if (it.isNotEmpty()) faces[f.name] = it }

    /** Copies a font file you picked into the folder; returns it with its family name. */
    fun add(c: Context, uri: Uri): Font {
        var shown = "font"
        c.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
            if (it.moveToFirst()) {
                if (!it.isNull(0)) shown = it.getString(0)
                if (!it.isNull(1) && it.getLong(1) > MAX) throw IOException("that file is too big for a font")
            }
        }
        val bytes = c.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw IOException("couldn't read that file")
        if (bytes.size > MAX) throw IOException("that file is too big for a font")
        val b = ByteBuffer.wrap(bytes)
        if (bytes.size < 12 || b.getInt(0) !in MAGIC) throw IOException("that isn't a .ttf or .otf font")
        val family = familyName(b) ?: throw IOException("that font has no name inside")
        val ext = when (b.getInt(0)) { TTCF -> "ttc"; OTTO -> "otf"; else -> "ttf" }
        val stem = shown.substringBeforeLast('.').replace(Regex("[^A-Za-z0-9._-]+"), "_").trim('_').ifEmpty { "font" }.take(60)
        val f = File(dir(c).apply { mkdirs() }, "$MINE$stem.$ext")
        f.writeBytes(bytes)
        faces.remove(f.name)
        val face = facesOf(f).firstOrNull()
        return Font(f, face?.family ?: family)
    }

    fun remove(f: Family) { f.files.forEach { it.delete(); faces.remove(it.name) } }

    /** Every face in the file (a .ttc holds several): names, weight and slant from the font's own tables. */
    private fun readFaces(file: File, b: ByteBuffer): List<Face> {
        fun u16(o: Int) = b.getShort(o).toInt() and 0xFFFF
        val starts = if (b.getInt(0) == TTCF) List(b.getInt(8).coerceIn(0, 64)) { b.getInt(12 + 4 * it) } else listOf(0)
        return starts.mapNotNull { base ->
            runCatching {
                val tables = HashMap<Int, Int>()
                for (i in 0 until u16(base + 4)) { val r = base + 12 + 16 * i; tables[b.getInt(r)] = b.getInt(r + 8) }
                val n = names(b, tables[NAME] ?: return@runCatching null)
                val family = n[16] ?: n[1] ?: return@runCatching null
                val style = n[17] ?: n[2] ?: ""
                val os2 = tables[OS2]
                val weight = os2?.let { u16(it + 4) }?.takeIf { it in 1..1000 } ?: if (style.contains("bold", true)) 700 else 400
                val italic = os2?.let { u16(it + 62) and 1 != 0 } ?: tables[HEAD]?.let { u16(it + 44) and 2 != 0 } ?: style.contains("italic", true)
                Face(file, family, style, n[4] ?: "$family $style".trim(), weight, italic, tables.containsKey(FVAR))
            }.getOrNull()
        }
    }

    /** The name table's strings by name id, Windows English first, as the subtitle renderer reads them. */
    private fun names(b: ByteBuffer, table: Int): Map<Int, String> {
        fun u16(o: Int) = b.getShort(o).toInt() and 0xFFFF
        val strings = table + u16(table + 4)
        val out = HashMap<Int, String>(); val score = HashMap<Int, Int>()
        for (i in 0 until u16(table + 2)) {
            val r = table + 6 + 12 * i
            val platform = u16(r); val lang = u16(r + 4); val id = u16(r + 6); val len = u16(r + 8); val off = u16(r + 10)
            if (id !in setOf(1, 2, 4, 16, 17)) continue
            val sc = when { platform == 3 && lang == 0x409 -> 3; platform == 3 -> 2; platform == 1 -> 1; else -> 0 }
            if (sc <= (score[id] ?: -1)) continue
            val raw = ByteArray(len) { k -> b.get(strings + off + k) }
            val v = String(raw, if (platform == 1) Charsets.ISO_8859_1 else Charsets.UTF_16BE).trim()
            if (v.isNotEmpty()) { out[id] = v; score[id] = sc }
        }
        return out
    }

    /** The family name in the font's name table (Windows English first, as libass reads it). */
    private fun familyName(b: ByteBuffer): String? = runCatching {
        fun u16(o: Int) = b.getShort(o).toInt() and 0xFFFF
        val base = if (b.getInt(0) == TTCF) b.getInt(12) else 0
        var table = -1
        for (i in 0 until u16(base + 4)) {
            val r = base + 12 + 16 * i
            if (b.getInt(r) == NAME) { table = b.getInt(r + 8); break }
        }
        if (table < 0) return@runCatching null
        val strings = table + u16(table + 4)
        var best: String? = null
        var bestScore = -1
        for (i in 0 until u16(table + 2)) {
            val r = table + 6 + 12 * i
            val platform = u16(r); val lang = u16(r + 4); val id = u16(r + 6); val len = u16(r + 8); val off = u16(r + 10)
            if (id != 1) continue
            val score = when { platform == 3 && lang == 0x409 -> 3; platform == 3 -> 2; platform == 1 -> 1; else -> 0 }
            if (score <= bestScore) continue
            val raw = ByteArray(len) { k -> b.get(strings + off + k) }
            val s = String(raw, if (platform == 1) Charsets.ISO_8859_1 else Charsets.UTF_16BE).trim()
            if (s.isNotEmpty()) { best = s; bestScore = score }
        }
        best
    }.getOrNull()
}

/**
 * A font file you picked becomes the subtitle font: when its family now has several weights, this file's own weight.
 * [done] runs on the UI thread with the family's name, or what went wrong.
 */
fun addPickedFont(a: Activity, uri: Uri, style: SubStyle, done: (Result<String>) -> Unit) {
    Thread {
        val added = runCatching { SubFonts.add(a, uri) }
        val face = added.getOrNull()?.let { f ->
            SubFonts.families(a).firstOrNull { fam -> fam.files.any { it == f.file } }
                ?.takeIf { it.weights.isNotEmpty() }?.faces?.firstOrNull { it.file == f.file && !it.italic }
        }
        a.runOnUiThread {
            if (a.isDestroyed) return@runOnUiThread
            added.onSuccess { f ->
                if (face != null) { style.fontName = face.full; style.weight = face.weight; style.bold = false }
                else { style.fontName = f.family; style.weight = 0 }
                style.fontFile = f.file.name
                done(Result.success(f.family))
            }.onFailure { done(Result.failure(it)) }
        }
    }.apply { isDaemon = true }.start()
}

/**
 * The subtitle style panel: docked on the right so the subtitles stay in view, every change shows at once.
 * Numbers step with − and + (hold to keep going) or take a typed value; colors take a hex code or sliders.
 */
class SubStylePanel(
    a: Activity,
    private val style: SubStyle,
    private val mpv: MPVLib?, // null outside the player: nothing to show it on
    private val addFont: () -> Unit,
    private val fontChanged: () -> Unit,
    closed: () -> Unit,
) : SidePanel(a, closed) {
    private var openColor: SubStyle.Col? = null
    private var sampleSid: String? = null
    private var sidBefore = "no"

    override fun onClosed() = sample(false)

    private fun changed() { mpv?.let { style.apply(it) } }

    override fun build() {
        list.removeAllViews()
        header("subtitle style")
        if (mpv == null) hint("changes show on the next film you play; open settings while a film plays to see them as you make them")

        section("font")
        val families = SubFonts.families(a)
        fontRow(null)
        families.forEach { fontRow(it) }
        line("add a font file (.ttf, .otf)…") { addFont() }
        val chosen = families.firstOrNull { f -> f.files.any { it.name == style.fontFile } }
        val weights = chosen?.weights.orEmpty()
        if (weights.isNotEmpty()) {
            section("weight")
            val now = weights.minByOrNull { Math.abs(it.weight - style.weight.takeIf { w -> w > 0 }.let { w -> w ?: chosen!!.regular.weight }) }
            weights.forEach { weightRow(it, it === now) }
            hint("each weight is its own file; add more files of this family for more weights")
        } else {
            line("bold", { if (style.bold) "on" else "off" }) { style.bold = !style.bold; changed() }
            if (chosen != null && chosen.faces.any { it.variable }) hint("this font changes weight by itself (a variable font); the player can't pick its weights, so it offers bold only")
            else hint("for weights like light or semibold, add a font's separate weight files (e.g. Inter-Light.ttf, Inter-SemiBold.ttf)")
        }

        section("text")
        num(style.size)
        color(style.text)
        num(style.spacing)

        if (!style.box) {
            section("outline")
            num(style.outline)
            color(style.outlineColor)
            section("shadow")
            num(style.shadow)
            color(style.shadowColor)
            num(style.blur)
            hint("softness blurs the shadow and the outline together; the letters stay sharp")
        }

        section("background box")
        line("box behind the text", { if (style.box) "on" else "off" }) { style.box = !style.box; changed(); refresh() }
        if (style.box) {
            color(style.boxColor)
            num(style.boxPad)
        }

        section("position")
        num(style.pos)
        num(style.margin)

        section("styled subtitles (ASS)")
        line("look", { if (style.mine) "your style" else "their own" }) { style.mine = !style.mine; changed() }
        hint("\"your style\" also puts your font and colors on films whose subtitles come styled")

        section("")
        if (mpv != null) line("sample line on screen", { if (sampleSid != null) "on" else "off" }) { sample(sampleSid == null) }
        line("reset to the default look") { style.reset(); changed(); fontChanged(); openColor = null; refresh() }
    }

    private fun fontRow(f: SubFonts.Family?) {
        val on = if (f == null) !SubFonts.has(a, style.fontFile) else f.files.any { it.name == style.fontFile }
        val row = hrow()
        val t = label((if (on) "●  " else "     ") + (f?.name ?: "Roboto · built in"), 15f, if (on) cText else cMuted)
        if (f != null) runCatching { t.typeface = Typeface.createFromFile(f.regular.file) }
        row.addView(t, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (f != null) row.addView(chip("remove") {
            SubFonts.remove(f)
            if (on) { style.fontName = ""; style.fontFile = ""; style.weight = 0; changed(); fontChanged() }
            refresh()
        })
        row.setBackgroundResource(R.drawable.row)
        row.isFocusable = true
        row.setOnClickListener {
            if (f != null && f.weights.isNotEmpty()) pickFace(f.weights.minBy { Math.abs(it.weight - f.regular.weight) })
            else { style.fontName = f?.name ?: ""; style.fontFile = f?.regular?.file?.name ?: ""; style.weight = 0 }
            changed(); fontChanged(); refresh()
        }
        list.addView(row)
    }

    // one weight of a family: picked by its full name, so the renderer takes exactly that file
    private fun pickFace(face: SubFonts.Face) {
        style.fontName = face.full; style.fontFile = face.file.name; style.weight = face.weight
        style.bold = false // the weight is the boldness now; bold on top would thicken it again
    }

    private fun weightRow(face: SubFonts.Face, on: Boolean) {
        val row = hrow()
        val name = face.style.ifEmpty { WEIGHTS[face.weight / 100 * 100] ?: "weight" }.lowercase(Locale.ROOT)
        val t = label((if (on) "●  " else "     ") + name, 15f, if (on) cText else cMuted)
        runCatching { t.typeface = Typeface.createFromFile(face.file) }
        row.addView(t, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(label(face.weight.toString(), 14f, cMuted))
        row.setBackgroundResource(R.drawable.row)
        row.isFocusable = true
        row.setOnClickListener { pickFace(face); changed(); fontChanged(); refresh() }
        list.addView(row)
    }

    /** A number: − and + by the smallest step (hold to repeat), or type the exact value. */
    private fun num(n: SubStyle.Num) {
        val row = hrow()
        row.addView(label(n.label), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val value = EditText(a).apply {
            setText(style.show(n)); textSize = 15f; setTextColor(cText); typeface = light; gravity = Gravity.CENTER
            background = a.getDrawable(R.drawable.field); setPadding(dp(4), dp(6), dp(4), dp(6))
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or (if (n.min < 0) InputType.TYPE_NUMBER_FLAG_SIGNED else 0)
            imeOptions = EditorInfo.IME_ACTION_DONE
            isSingleLine = true
            setSelectAllOnFocus(true)
        }
        fun put(v: Double) { style[n] = v; value.setText(style.show(n)); changed() }
        fun commit() {
            val v = value.text.toString().trim().replace(',', '.').toDoubleOrNull()
            if (v != null) put(v) else value.setText(style.show(n))
        }
        value.setOnEditorActionListener { _, id, _ -> if (id == EditorInfo.IME_ACTION_DONE || id == EditorInfo.IME_NULL) commit(); false }
        value.setOnFocusChangeListener { _, has -> if (!has) commit() }
        row.addView(stepper("−") { put(style[n] - n.step) }, LinearLayout.LayoutParams(dp(40), dp(40)))
        row.addView(value, LinearLayout.LayoutParams(dp(68), ViewGroup.LayoutParams.WRAP_CONTENT))
        row.addView(stepper("+") { put(style[n] + n.step) }, LinearLayout.LayoutParams(dp(40), dp(40)))
        list.addView(row)
    }

    private fun stepper(t: String, act: () -> Unit) = TextView(a).apply {
        text = t; textSize = 20f; setTextColor(cText); gravity = Gravity.CENTER
        setBackgroundResource(R.drawable.round)
        isFocusable = true
        val again = object : Runnable { override fun run() { act(); postDelayed(this, 60) } }
        setOnClickListener { act() }
        setOnLongClickListener { post(again); true }
        setOnTouchListener { _, e ->
            if (e.actionMasked == MotionEvent.ACTION_UP || e.actionMasked == MotionEvent.ACTION_CANCEL) removeCallbacks(again)
            false
        }
        // held OK on a remote: stops when it's let go, or when the focus moves on
        setOnKeyListener { _, _, e -> if (e.action == android.view.KeyEvent.ACTION_UP) removeCallbacks(again); false }
        setOnFocusChangeListener { _, has -> if (!has) removeCallbacks(again) }
    }

    /** A color: a swatch and its code; tap to open the editor (hex code, hue, saturation, brightness, opacity). */
    private fun color(c: SubStyle.Col) {
        val row = hrow()
        row.addView(label(c.label), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val code = label(SubStyle.hex(style[c]), 14f, cMuted).apply { setPadding(0, 0, dp(10), 0); fontFeatureSettings = "tnum" }
        val swatch = GradientDrawable().apply { setColor(style[c]); cornerRadius = dp(7).toFloat(); setStroke(dp(1), Color.parseColor("#59FFFFFF")) }
        row.addView(code)
        row.addView(View(a).apply { background = swatch }, LinearLayout.LayoutParams(dp(30), dp(30)))
        row.setBackgroundResource(R.drawable.row)
        row.isFocusable = true
        row.setOnClickListener { openColor = if (openColor == c) null else c; refresh() }
        list.addView(row)
        if (openColor == c) colorEditor(c, swatch, code)
    }

    private fun colorEditor(c: SubStyle.Col, swatch: GradientDrawable, code: TextView) {
        val hsv = FloatArray(3)
        var alpha = 255
        fun load() { val v = style[c]; Color.colorToHSV(v, hsv); alpha = Color.alpha(v) }
        load()
        val box = LinearLayout(a).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(8), dp(10), dp(10))
            background = a.getDrawable(R.drawable.field)
        }
        val hexField = EditText(a).apply {
            setText(SubStyle.hex(style[c])); textSize = 15f; setTextColor(cText); typeface = light
            background = null; setPadding(dp(2), dp(4), dp(2), dp(4))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            imeOptions = EditorInfo.IME_ACTION_DONE
            isSingleLine = true
            setSelectAllOnFocus(true)
        }
        val bars = mutableListOf<Pair<SeekBar, () -> Int>>()
        fun put(v: Int, from: String) {
            style[c] = v
            swatch.setColor(v); code.text = SubStyle.hex(v)
            if (from != "hex") hexField.setText(SubStyle.hex(v))
            if (from != "bar") { load(); bars.forEach { (bar, now) -> bar.progress = now() } }
            changed()
        }
        fun commitHex() {
            val h = hexField.text.toString().trim().removePrefix("#")
            if (!h.matches(Regex("[0-9a-fA-F]{6}|[0-9a-fA-F]{8}"))) { hexField.setText(SubStyle.hex(style[c])); return }
            val v = h.toLong(16).toInt()
            put(if (h.length == 6) (alpha shl 24) or (v and 0xFFFFFF) else v, "hex")
            load(); bars.forEach { (bar, now) -> bar.progress = now() }
        }
        hexField.setOnEditorActionListener { _, id, _ -> if (id == EditorInfo.IME_ACTION_DONE || id == EditorInfo.IME_NULL) commitHex(); false }
        hexField.setOnFocusChangeListener { _, has -> if (!has) commitHex() }
        box.addView(LinearLayout(a).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            addView(label("code", 13f, cFaint), LinearLayout.LayoutParams(dp(78), ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(hexField, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        })
        box.addView(label("#AARRGGBB · AA is the opacity, 00 clear to FF solid", 12f, cFaint).apply { setPadding(0, 0, 0, dp(4)) })

        fun bar(name: String, max: Int, now: () -> Int, set: (Int) -> Unit) {
            val sb = SeekBar(a).apply {
                this.max = max; progress = now()
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(s: SeekBar, p: Int, fromUser: Boolean) { if (fromUser) { set(p); put(Color.HSVToColor(alpha, hsv), "bar") } }
                    override fun onStartTrackingTouch(s: SeekBar) {}
                    override fun onStopTrackingTouch(s: SeekBar) {}
                })
            }
            bars += sb to now
            box.addView(LinearLayout(a).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                addView(label(name, 13f, cFaint), LinearLayout.LayoutParams(dp(78), ViewGroup.LayoutParams.WRAP_CONTENT))
                addView(sb, LinearLayout.LayoutParams(0, dp(36), 1f))
            })
        }
        bar("hue", 360, { hsv[0].roundToInt() }) { hsv[0] = it.toFloat() }
        bar("saturation", 100, { (hsv[1] * 100).roundToInt() }) { hsv[1] = it / 100f }
        bar("brightness", 100, { (hsv[2] * 100).roundToInt() }) { hsv[2] = it / 100f }
        bar("opacity", 100, { (alpha * 100f / 255).roundToInt() }) { alpha = (it * 255f / 100).roundToInt() }

        // quick picks keep the opacity you set
        val quick = LinearLayout(a).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(6), 0, 0) }
        listOf(0xFFFFFF, 0xFFE45C, 0xD0D0D0, 0x000000, 0x7FDBFF, 0x9BE89B, 0xFF9A9A).forEach { rgb ->
            quick.addView(View(a).apply {
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xFF000000.toInt() or rgb); setStroke(dp(1), Color.parseColor("#59FFFFFF")) }
                isFocusable = true
                setOnClickListener { put((alpha shl 24) or rgb, "quick") }
            }, LinearLayout.LayoutParams(dp(26), dp(26)).apply { marginEnd = dp(10) })
        }
        box.addView(quick)
        list.addView(box, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(dp(6), 0, dp(6), dp(6)) })
    }

    /* ---------- a sample line, so there's something to look at while you set it up ---------- */
    private fun sample(on: Boolean) {
        val mpv = mpv ?: return
        if (on && sampleSid == null) {
            sidBefore = mpv.getPropertyString("sid") ?: "no"
            runCatching { mpv.command(arrayOf("sub-add", "memory://$SAMPLE", "select", "sample")) }
            val now = mpv.getPropertyString("sid")
            if (now != null && now != "no" && now != sidBefore) sampleSid = now
        } else if (!on) {
            val id = sampleSid ?: return
            sampleSid = null
            runCatching { mpv.command(arrayOf("sub-remove", id)) }
            runCatching { mpv.setPropertyString("sid", sidBefore) }
        }
    }

    companion object {
        private const val SAMPLE = "1\n00:00:00,000 --> 99:00:00,000\nThis is how your subtitles look\nZażółć gęślą jaźń · 0123456789\n"
    }
}

private val WEIGHTS = mapOf(100 to "thin", 200 to "extra light", 300 to "light", 400 to "regular", 500 to "medium", 600 to "semibold", 700 to "bold", 800 to "extra bold", 900 to "black")
