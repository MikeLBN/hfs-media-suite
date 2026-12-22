package app.hfsmediasuite.player

import android.app.Activity
import android.content.SharedPreferences
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import dev.jdtech.mpv.MPVLib
import java.util.Locale

/**
 * Your preferred audio and subtitle languages, in order, and when subtitles show.
 * Applied to every file as it starts; the audio and subtitle menus still change the one playing.
 */
class TrackPrefs(private val prefs: SharedPreferences) {
    /** Audio languages, most wanted first (ISO 639-2 codes); empty plays what the file marks as its main audio. */
    var audio: List<String>
        get() = split(prefs.getString("prefAudio", "")!!)
        set(v) { prefs.edit().putString("prefAudio", v.joinToString(",")).apply() }

    /** Subtitle languages, most wanted first; until you choose, the phone's language, then English. */
    var subs: List<String>
        get() = prefs.getString("prefSubs", null)?.let { split(it) } ?: listOfNotNull(code(Locale.getDefault().language), "eng").distinct()
        set(v) { prefs.edit().putString("prefSubs", v.joinToString(",")).apply() }

    var mode: String
        get() = prefs.getString("prefSubMode", "on")!!
        set(v) { prefs.edit().putString("prefSubMode", v).apply() }

    private fun split(s: String) = s.split(',').map { it.trim() }.filter { it.isNotEmpty() }

    /** mpv's own lists too, for anything it picks by itself. */
    fun options(mpv: MPVLib) {
        if (audio.isNotEmpty()) mpv.setOptionString("alang", audio.joinToString(","))
        if (subs.isNotEmpty()) mpv.setOptionString("slang", subs.joinToString(","))
    }

    private class Track(val id: Int, val lang: String?, val forced: Boolean, val title: String, val selected: Boolean)

    private fun tracks(mpv: MPVLib, type: String): List<Track> {
        val n = mpv.getPropertyInt("track-list/count") ?: 0
        val out = mutableListOf<Track>()
        for (i in 0 until n) {
            if (mpv.getPropertyString("track-list/$i/type") != type) continue
            val id = mpv.getPropertyInt("track-list/$i/id") ?: continue
            val title = mpv.getPropertyString("track-list/$i/title").orEmpty().lowercase(Locale.ROOT)
            val forced = mpv.getPropertyBoolean("track-list/$i/forced") == true || SIGNS.containsMatchIn(title)
            out += Track(id, code(mpv.getPropertyString("track-list/$i/lang")), forced, title, mpv.getPropertyBoolean("track-list/$i/selected") == true)
        }
        return out
    }

    /** Picks the audio and subtitle tracks for the file that just started (or again, after a change here). */
    fun choose(mpv: MPVLib) {
        val audios = tracks(mpv, "audio")
        // the first of your languages the file has; a commentary track only when there's nothing else in it
        val pick = audio.firstNotNullOfOrNull { l -> audios.filter { it.lang == l }.minByOrNull { if (COMMENTARY.containsMatchIn(it.title)) 1 else 0 } }
        if (pick != null) runCatching { mpv.setPropertyInt("aid", pick.id) }
        val heard = pick?.lang ?: audios.firstOrNull { it.selected }?.lang

        val subtitles = tracks(mpv, "sub")
        fun full(langs: List<String>) = langs.firstNotNullOfOrNull { l -> subtitles.firstOrNull { it.lang == l && !it.forced } }
        fun forcedIn(l: String?) = subtitles.firstOrNull { it.forced && it.lang != null && it.lang == l }
        val sub = when (mode) {
            "off" -> null
            "forced" -> forcedIn(heard)
            // subtitles when the audio isn't in one of your subtitle languages; signs and songs otherwise
            "foreign" -> if (heard != null && heard in subs) forcedIn(heard) else full(subs) ?: forcedIn(heard)
            else -> if (subs.isEmpty()) return else full(subs) ?: forcedIn(heard)
        }
        runCatching { mpv.setPropertyString("sid", sub?.id?.toString() ?: "no") }
    }

    companion object {
        val MODES = linkedMapOf(
            "on" to "always, in your languages",
            "foreign" to "only when the audio isn't in your subtitle languages",
            "forced" to "only signs and songs (forced)",
            "off" to "off",
        )
        val COMMON = listOf("eng", "jpn", "deu", "fra", "spa", "ita", "pol", "por", "rus", "ukr", "ces", "slk", "hun",
            "nld", "swe", "nor", "dan", "fin", "tur", "kor", "zho", "ara", "hin", "heb", "ell", "ron", "bul", "hrv", "srp", "lit", "lav", "est")
        private val SIGNS = Regex("forced|signs|songs")
        private val COMMENTARY = Regex("comment")
        // files often carry the older (bibliographic) codes
        private val B = mapOf("ger" to "deu", "fre" to "fra", "chi" to "zho", "cze" to "ces", "dut" to "nld", "gre" to "ell",
            "per" to "fas", "rum" to "ron", "slo" to "slk", "wel" to "cym", "alb" to "sqi", "arm" to "hye", "baq" to "eus",
            "bur" to "mya", "geo" to "kat", "ice" to "isl", "mac" to "mkd", "mao" to "mri", "may" to "msa", "tib" to "bod")

        /** Any language tag (fr, fr-FR, fra, ger, French) as one three-letter code; null for none or "undetermined". */
        fun code(tag: String?): String? {
            val t = tag?.trim()?.lowercase(Locale.ROOT)?.substringBefore('-')?.substringBefore('_') ?: return null
            if (t.isEmpty() || t == "und" || t == "mul" || t == "zxx" || t == "mis") return null
            B[t]?.let { return it }
            if (t.length > 3) return COMMON.firstOrNull { name(it) == t }
                ?: Locale.getAvailableLocales().firstOrNull { it.getDisplayLanguage(Locale.ENGLISH).lowercase(Locale.ROOT) == t }?.let { runCatching { it.isO3Language }.getOrNull() }
            return runCatching { Locale(t).isO3Language }.getOrNull()?.ifEmpty { null } ?: t
        }

        fun name(code: String): String = runCatching { Locale(code).getDisplayLanguage(Locale.ENGLISH) }.getOrNull()
            ?.takeIf { it.isNotEmpty() && it != code }?.lowercase(Locale.ROOT) ?: code
    }
}

/** Settings page: preferred audio and subtitle languages, and when subtitles show. */
class TrackPanel(
    a: Activity,
    private val prefs: TrackPrefs,
    private val mpv: MPVLib?, // null outside the player
    closed: () -> Unit,
) : SidePanel(a, closed) {
    private var adding: String? = null // "audio" or "subs" while its language list is open

    private fun changed() { mpv?.let { prefs.choose(it) }; refresh() }

    override fun build() {
        list.removeAllViews()
        header("languages")

        section("audio language · the first one a file has plays")
        languages("audio", prefs.audio) { prefs.audio = it }
        if (prefs.audio.isEmpty()) hint("none chosen: each file plays its main audio")

        section("subtitle languages · in this order")
        languages("subs", prefs.subs) { prefs.subs = it }

        section("show subtitles")
        TrackPrefs.MODES.forEach { (key, text) ->
            line((if (prefs.mode == key) "●  " else "     ") + text) { prefs.mode = key; changed() }
        }

        section("")
        hint("these apply to every film as it starts; the audio and subtitle menus in the player change the one playing")
    }

    private fun languages(kind: String, now: List<String>, save: (List<String>) -> Unit) {
        now.forEachIndexed { i, l ->
            val row = hrow()
            row.addView(label("${i + 1}   ${TrackPrefs.name(l)}", 15f, cText), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            if (i > 0) row.addView(chip("up") { save(now.toMutableList().apply { add(i - 1, removeAt(i)) }); changed() })
            row.addView(chip("remove") { save(now.filterIndexed { k, _ -> k != i }); changed() })
            list.addView(row)
        }
        line(if (adding == kind) "close the list" else "add a language…") { adding = if (adding == kind) null else kind; refresh() }
        if (adding != kind) return
        TrackPrefs.COMMON.filter { it !in now }.forEach { l ->
            line("     + ${TrackPrefs.name(l)}") { save(now + l); adding = null; changed() }
        }
        // anything else, by name or code
        val other = EditText(a).apply {
            hint = "another · name or code, e.g. thai or tha"
            textSize = 14f; setTextColor(cText); setHintTextColor(cFaint); typeface = light
            background = a.getDrawable(R.drawable.field); setPadding(dp(12), dp(8), dp(12), dp(8))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = EditorInfo.IME_ACTION_DONE
            isSingleLine = true
            gravity = Gravity.CENTER_VERTICAL
        }
        other.setOnEditorActionListener { _, id, _ ->
            if (id == EditorInfo.IME_ACTION_DONE || id == EditorInfo.IME_NULL) {
                val c = TrackPrefs.code(other.text.toString())
                if (c != null && c !in now) { save(now + c); adding = null; changed() } else other.setText("")
            }
            false
        }
        list.addView(other, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(dp(10), dp(4), dp(10), dp(8)) })
    }
}
