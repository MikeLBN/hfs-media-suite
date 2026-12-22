package app.hfsmediasuite.player

import android.app.Activity
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.widget.FrameLayout
import android.widget.Toast

/** How the player moves on at the end of an episode. */
class PlayPrefs(private val prefs: SharedPreferences) {
    /** Off: near the end the card only offers the next episode, and at the end the player stops and waits. */
    var autoNext: Boolean
        get() = prefs.getBoolean("autoNext", true)
        set(v) { prefs.edit().putBoolean("autoNext", v).apply() }

    /** Seconds the card counts down before the next episode starts. */
    var countdown: Int
        get() = prefs.getInt("nextCountdown", 10).takeIf { it in COUNTDOWNS } ?: 10
        set(v) { prefs.edit().putInt("nextCountdown", v).apply() }

    companion object { val COUNTDOWNS = listOf(5, 10, 15, 20, 30) }
}

/** The settings pages, reached from the first one. */
enum class Page { LANGUAGES, STYLE, SERVER }

/**
 * The app's settings, all in one place: the next episode, languages, subtitle style, the server, the version.
 * The same page opens from the gear in the player (beside the picture) and from the settings screen.
 */
class SettingsPanel(
    a: Activity,
    private val prefs: SharedPreferences,
    private val open: (Page) -> Unit,
    private val nextInfo: (() -> String)?, // in the player: what plays next, or why nothing does
    closed: () -> Unit,
) : SidePanel(a, closed) {
    private val play = PlayPrefs(prefs)
    private val tracks = TrackPrefs(prefs)
    private val style = SubStyle(prefs)

    override fun build() {
        list.removeAllViews()
        header("settings")

        section("next episode")
        line("play the next episode by itself", { if (play.autoNext) "on" else "off" }) { play.autoNext = !play.autoNext; refresh() }
        if (play.autoNext) {
            line("countdown", { "${play.countdown} s" }) {
                val all = PlayPrefs.COUNTDOWNS
                play.countdown = all[(all.indexOf(play.countdown) + 1) % all.size]
            }
            hint("near the end a card counts down, then the next episode starts; \"watch the credits\" stops it for that episode")
        } else hint("near the end a card offers the next episode; at the end the player stops and waits for you")
        hint("an episode counts as watched once you've seen 90% of it")
        nextInfo?.let { hint("now · " + it()) }

        section("audio and subtitles")
        line("languages", { languages() }) { open(Page.LANGUAGES) }
        line("subtitle style", { fontName() }) { open(Page.STYLE) }

        if (nextInfo == null) {
            section("server")
            line("address and sign-in", { host() }) { open(Page.SERVER) }
        }

        section("")
        hint("HFS Media Suite ${BuildConfig.VERSION_NAME}")
    }

    private fun languages(): String {
        val audio = tracks.audio.firstOrNull()?.let { TrackPrefs.name(it) } ?: "main audio"
        val subs = if (tracks.mode == "off") "no subtitles" else tracks.subs.firstOrNull()?.let { TrackPrefs.name(it) } ?: "no subtitles"
        return "$audio · $subs"
    }

    private fun fontName(): String {
        val f = SubFonts.families(a).firstOrNull { fam -> fam.files.any { it.name == style.fontFile } }
        return f?.name ?: "Roboto"
    }

    private fun host(): String = prefs.getString("server", null)?.let { Uri.parse(it).host } ?: "not set"
}

/**
 * The settings screen, for when nothing is playing: hold back on the media page, or hold the app icon.
 * Subtitle style changes show on the next film here (the player's gear shows them live).
 */
class SettingsActivity : Activity() {
    private val prefs by lazy { getSharedPreferences("hfsmediasuite", MODE_PRIVATE) }
    private val style by lazy { SubStyle(prefs) }
    private lateinit var box: FrameLayout
    private var page: SidePanel? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        box = FrameLayout(this).apply {
            val d = resources.displayMetrics.density
            setPadding((8 * d).toInt(), (24 * d).toInt(), (8 * d).toInt(), (8 * d).toInt())
            fitsSystemWindows = true
        }
        setContentView(box)
        root()
    }

    private fun show(make: (closed: () -> Unit) -> SidePanel) {
        val old = page
        var p: SidePanel? = null
        val made = make { if (page === p) { page = null; finish() } }
        p = made
        page = made
        old?.dismiss() // no longer the current page, so it doesn't close the screen
        made.showIn(box)
    }

    private fun root(): Unit = show { closed -> SettingsPanel(this, prefs, ::open, null, closed) }

    private fun open(to: Page) {
        when (to) {
            Page.LANGUAGES -> show { closed -> TrackPanel(this, TrackPrefs(prefs), null, closed).also { it.back = ::root } }
            Page.STYLE -> show { closed -> SubStylePanel(this, style, null, addFont = ::pickFont, fontChanged = {}, closed = closed).also { it.back = ::root } }
            Page.SERVER -> {
                startActivity(Intent(this, MainActivity::class.java).setAction(MainActivity.ACTION_SETUP).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                finish()
            }
        }
    }

    private fun pickFont() {
        val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        runCatching { startActivityForResult(pick, PICK_FONT) }.onFailure { say("no file picker on this phone") }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_FONT || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        say("adding the font…")
        addPickedFont(this, uri, style) { r ->
            r.onSuccess { page?.refresh(); say("font · $it") }.onFailure { say(it.message ?: "couldn't add that font") }
        }
    }

    // back: from a page to the settings page, then out
    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            val back = page?.back
            if (back != null) back() else finish()
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    private fun say(t: String) = Toast.makeText(this, t, Toast.LENGTH_SHORT).show()

    companion object { private const val PICK_FONT = 7 }
}
