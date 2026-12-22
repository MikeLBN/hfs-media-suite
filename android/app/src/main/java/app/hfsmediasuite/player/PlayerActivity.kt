package app.hfsmediasuite.player

import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.net.Uri
import android.util.Log
import android.graphics.drawable.Icon
import android.util.Rational
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import dev.jdtech.mpv.MPVLib
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlin.concurrent.thread

/**
 * The player: libmpv (ffmpeg inside) drawing into a SurfaceView, with quiet media-suite-style controls on top.
 * Plays what the media page hands over, saves where you stopped, and goes on to the next episode.
 */
class PlayerActivity : Activity(), SurfaceHolder.Callback, MPVLib.EventObserver {
    private lateinit var mpv: MPVLib
    private lateinit var surface: SurfaceView
    private lateinit var controls: View
    private lateinit var playBtn: ImageButton
    private lateinit var seek: SeekBar
    private lateinit var posText: TextView
    private lateinit var durText: TextView
    private lateinit var titleText: TextView
    private lateinit var subText: TextView
    private lateinit var toast: TextView
    private lateinit var spinner: ProgressBar
    private lateinit var nextBtn: ImageButton
    private lateinit var speedBtn: TextView
    private lateinit var upNext: View
    private lateinit var upNextTitle: TextView
    private lateinit var upNextPlay: TextView
    private lateinit var upNextBar: ProgressBar

    private val ui = Handler(Looper.getMainLooper())
    private var item = JSONObject()
    private val pageQueue = mutableListOf<JSONObject>() // what the page handed over at the start
    private val finder = NextEpisode()
    private var libKnown = false          // the library knows this file as an episode: its answer decides
    private var libNext: JSONObject? = null
    private var nextWhy = "looking for the next episode…"
    private var nextTrouble = false
    private var lookupSeq = 0
    private var cookie = ""
    private var agent = ""
    private var progressUrl: String? = null

    private var position = 0.0
    private var duration = 0.0
    private var paused = false
    private var seeking = false
    private var surfaceReady = false
    private var pendingLoad = true
    private var lastSaved = 0L
    private var ended = false
    private var pipSession = false
    private var locked = false
    private val prefs by lazy { getSharedPreferences("hfsmediasuite", MODE_PRIVATE) }
    private val style by lazy { SubStyle(prefs) }
    private val trackPrefs by lazy { TrackPrefs(prefs) }
    private val playPrefs by lazy { PlayPrefs(prefs) }
    private var panel: SidePanel? = null
    // an Android TV: the remote's back first hides the controls, like the TV's own players
    private val tv by lazy { (getSystemService(Context.UI_MODE_SERVICE) as android.app.UiModeManager).currentModeType == android.content.res.Configuration.UI_MODE_TYPE_TELEVISION }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_player)
        surface = findViewById(R.id.surface)
        controls = findViewById(R.id.controls)
        playBtn = findViewById(R.id.play)
        seek = findViewById(R.id.seek)
        posText = findViewById(R.id.pos)
        durText = findViewById(R.id.dur)
        titleText = findViewById(R.id.title)
        subText = findViewById(R.id.subtitle)
        toast = findViewById(R.id.toast)
        spinner = findViewById(R.id.spinner)
        nextBtn = findViewById(R.id.next)
        speedBtn = findViewById(R.id.speed)
        upNext = findViewById(R.id.upNext)
        upNextTitle = findViewById(R.id.upNextTitle)
        upNextPlay = findViewById(R.id.upNextPlay)
        upNextBar = findViewById(R.id.upNextBar)

        readIntent(intent)

        immersive()
        startMpv()
        surface.holder.addCallback(this)
        wireControls()
        showItem()
        lookupNext()
        showControls()
        val filter = IntentFilter(ACTION_PIP)
        if (android.os.Build.VERSION.SDK_INT >= 33) registerReceiver(pipReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        else registerReceiver(pipReceiver, filter)
    }

    private fun readIntent(i: Intent) {
        item = JSONObject(i.getStringExtra(EXTRA_ITEM) ?: "{}")
        cookie = i.getStringExtra(EXTRA_COOKIE) ?: ""
        agent = i.getStringExtra(EXTRA_AGENT) ?: "MediaSuiteApp"
        progressUrl = item.optString("progress").ifEmpty { null }
        pageQueue.clear()
        item.optJSONArray("queue")?.let { arr -> for (i2 in 0 until arr.length()) arr.optJSONObject(i2)?.let { pageQueue += it } }
        Log.i(NextEpisode.TAG, "play ${item.optString("file").ifEmpty { item.optString("url") }} · the page sent ${pageQueue.size} to follow")
    }

    // something else to play while this one is open (or shrunk to a small window): save this one, start that
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        saveProgress()
        readIntent(intent)
        if (cookie.isNotEmpty()) mpv.setPropertyString("http-header-fields", "Cookie: $cookie")
        showItem()
        lookupNext()
        val start = item.optDouble("start", 0.0)
        if (surfaceReady) load(item, start) else pendingLoad = true
        if (start > 5) say("carrying on from ${clock(start)} · tap here to start over", 7000) { mpv.command(arrayOf("seek", "0", "absolute")); hideToast() }
    }

    /* ---------- mpv ---------- */
    private fun startMpv() {
        mpv = MPVLib.create(this) ?: run { finish(); return }
        val cache = cacheDir.path
        with(mpv) {
            setOptionString("config", "no")
            setOptionString("gpu-shader-cache-dir", cache)
            setOptionString("icc-cache-dir", cache)
            setOptionString("vo", "gpu")
            setOptionString("gpu-context", "android")
            setOptionString("opengl-es", "yes")
            // the phone's own decoders where they can (HEVC, AV1, 10-bit), ffmpeg for the rest
            setOptionString("hwdec", "mediacodec-copy")
            setOptionString("hwdec-codecs", "h264,hevc,mpeg4,mpeg2video,vp8,vp9,av1")
            setOptionString("ao", "audiotrack,opensles")
            setOptionString("audio-set-media-role", "yes")
            // HDR on an ordinary screen: tone-mapped instead of washed out
            setOptionString("tone-mapping", "auto")
            setOptionString("hdr-compute-peak", "auto")
            setOptionString("tls-verify", "no")
            setOptionString("cache", "yes")
            setOptionString("demuxer-max-bytes", "${96 * 1024 * 1024}")
            setOptionString("demuxer-max-back-bytes", "${32 * 1024 * 1024}")
            setOptionString("keep-open", "yes")          // stop at the end instead of closing, so we decide what's next
            setOptionString("save-position-on-quit", "no")
            setOptionString("input-default-bindings", "no")
            // Android's fonts plus the ones you added (see SubFonts)
            setOptionString("sub-fonts-dir", SubFonts.prepare(this@PlayerActivity).path)
            setOptionString("sub-scale-with-window", "yes")
            setOptionString("sub-auto", "fuzzy")
            val lang = runCatching { Locale.getDefault().isO3Language }.getOrNull().orEmpty().ifEmpty { "eng" }
            setOptionString("slang", "$lang,${Locale.getDefault().language},eng,en")
            trackPrefs.options(this) // your languages from settings, when you've chosen them
            setOptionString("user-agent", agent)
            if (cookie.isNotEmpty()) setOptionString("http-header-fields", "Cookie: $cookie")
            setOptionString("force-window", "no")
            setOptionString("idle", "yes")
            setOptionString("msg-level", "all=warn") // the file URLs stay out of the log
            init()
            addObserver(this@PlayerActivity)
            observeProperty("time-pos", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE)
            observeProperty("duration", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE)
            observeProperty("pause", MPVLib.MpvFormat.MPV_FORMAT_FLAG)
            observeProperty("paused-for-cache", MPVLib.MpvFormat.MPV_FORMAT_FLAG)
            observeProperty("seeking", MPVLib.MpvFormat.MPV_FORMAT_FLAG)
            observeProperty("eof-reached", MPVLib.MpvFormat.MPV_FORMAT_FLAG)
            observeProperty("speed", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE)
            observeProperty("video-params/aspect", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE)
        }
        // mpv's own size and edge distance are where "reset" goes back to
        style.baseSize = mpv.getPropertyString("sub-font-size")?.toDoubleOrNull() ?: 38.0
        style.baseMargin = mpv.getPropertyString("sub-margin-y")?.toDoubleOrNull() ?: 22.0
        style.migrate()
        if (style.fontFile.isNotEmpty() && !SubFonts.has(this, style.fontFile)) { style.fontName = ""; style.fontFile = "" }
        applySubStyle()
        applyFit()
    }

    /* ---------- how the picture fills the screen (kept between films) ---------- */
    private val FITS = linkedMapOf("fit to screen" to "fit", "fill screen · crops the edges" to "fill", "stretch" to "stretch", "original size" to "original")
    private val ASPECTS = linkedMapOf("as the file says" to "no", "16:9" to "16:9", "4:3" to "4:3", "2.39:1" to "2.39", "1.85:1" to "1.85")
    private fun fit() = prefs.getString("fit", "fit")!!
    private var aspect = "no" // per film: a file with the wrong shape is a one-off

    private fun applyFit() {
        with(mpv) {
            setPropertyString("keepaspect", if (fit() == "stretch") "no" else "yes")
            setPropertyString("panscan", if (fit() == "fill") "1.0" else "0.0")
            setPropertyString("video-unscaled", if (fit() == "original") "yes" else "no")
            setPropertyString("video-aspect-override", aspect)
        }
    }

    private fun setFit(f: String, tell: Boolean = true) {
        prefs.edit().putString("fit", f).apply(); applyFit()
        if (tell) say(FITS.entries.first { it.value == f }.key.substringBefore(" ·"), 900)
    }

    private fun fitMenu(anchor: View) {
        val rows = FITS.map { (label, f) -> Row({ label }, fit() == f) { setFit(f, tell = false) } } +
            ASPECTS.map { (label, a) -> Row({ "shape · $label" }, aspect == a) { aspect = a; applyFit() } }
        menu(anchor, "picture", rows)
    }

    /* ---------- subtitle style: yours, kept between films (SubtitleStyle.kt) ---------- */
    private fun applySubStyle() = style.apply(mpv)

    private fun styleMenu(fromSettings: Boolean = false): Unit = openPanel { closed ->
        SubStylePanel(this, style, mpv, addFont = { pickFont() }, fontChanged = { refreshSubTrack() }, closed = closed)
            .also { if (fromSettings) it.back = { settingsMenu() } }
    }

    // preferred audio and subtitle languages, when subtitles show (TrackPrefs.kt)
    private fun languagesMenu(fromSettings: Boolean = false): Unit = openPanel { closed ->
        TrackPanel(this, trackPrefs, mpv, closed).also { if (fromSettings) it.back = { settingsMenu() } }
    }

    // the gear: all the app's settings (Settings.kt); what plays next and why shows there too
    private fun settingsMenu(): Unit = openPanel { closed ->
        SettingsPanel(this, prefs, open = { page ->
            ui.post {
                when (page) {
                    Page.LANGUAGES -> languagesMenu(true)
                    Page.STYLE -> styleMenu(true)
                    Page.SERVER -> {}
                }
            }
        }, nextInfo = { nextWhy }, closed = closed)
    }

    // one panel at a time: a new one (a page of settings) takes the place of the one open
    private fun openPanel(make: (closed: () -> Unit) -> SidePanel) {
        ui.removeCallbacks(hideRunnable)
        controls.visibility = View.GONE // the bottom bar would sit over the subtitles
        hideUpNext()
        val old = panel
        var p: SidePanel? = null
        val made = make { if (panel === p) { panel = null; showControls(); immersive() } }
        p = made
        panel = made
        old?.dismiss()
        made.show(surface)
    }

    // a font file from the phone (Downloads, a file manager, a cloud drive)
    private fun pickFont() {
        mpv.setPropertyBoolean("pause", true)
        val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        runCatching { startActivityForResult(pick, PICK_FONT) }.onFailure { say("no file picker on this phone", 2000) }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_FONT || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        say("adding the font…", 4000)
        addPickedFont(this, uri, style) { r ->
            r.onSuccess { applySubStyle(); refreshSubTrack(); panel?.refresh(); say("font · $it", 1500) }
                .onFailure { say(it.message ?: "couldn't add that font", 3000) }
        }
    }

    // the subtitle renderer reads its fonts when a track starts, so a new font needs the track started again
    private fun refreshSubTrack() {
        val sid = mpv.getPropertyString("sid") ?: return
        if (sid == "no" || sid == "auto") return
        runCatching { mpv.setPropertyString("sid", "no"); mpv.setPropertyString("sid", sid) }
    }

    private fun load(it: JSONObject, start: Double) {
        ended = false
        hideUpNext(); upNextStayed = false; creditsChecked = false; creditsAt = -1.0
        if (aspect != "no") { aspect = "no"; applyFit() }
        position = 0.0; duration = 0.0
        mpv.setPropertyString("start", if (start > 5) "$start" else "none")
        mpv.command(arrayOf("loadfile", base()?.let { b -> NextEpisode.absolute(b, it.optString("url")) } ?: it.optString("url"), "replace"))
        mpv.setPropertyBoolean("pause", false) // the end of the last file left it paused
        spinner.visibility = View.VISIBLE
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        mpv.attachSurface(holder.surface)
        mpv.setOptionString("force-window", "yes")
        surfaceReady = true
        if (pendingLoad) {
            pendingLoad = false
            val start = item.optDouble("start", 0.0)
            load(item, start)
            if (start > 5) say("carrying on from ${clock(start)} · tap here to start over", 7000) { mpv.command(arrayOf("seek", "0", "absolute")); hideToast() }
        } else mpv.setPropertyString("vo", "gpu")
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        mpv.setPropertyString("android-surface-size", "${width}x$height")
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        surfaceReady = false
        mpv.setPropertyString("vo", "null")
        mpv.setPropertyString("force-window", "no")
        mpv.detachSurface()
    }

    // mpv reports from its own thread; everything visible happens on the UI thread
    override fun eventProperty(property: String) {}
    override fun eventProperty(property: String, value: Long) {}
    override fun eventProperty(property: String, value: String) {}
    override fun eventProperty(property: String, value: Boolean) {
        ui.post {
            when (property) {
                "pause" -> { paused = value; playBtn.setImageResource(if (value) R.drawable.ic_play else R.drawable.ic_pause); updatePip(); if (isInPictureInPictureMode || locked) return@post; if (value) { showControls(sticky = true); saveProgress() } else scheduleHide() }
                "paused-for-cache", "seeking" -> spinner.visibility = if (value) View.VISIBLE else View.GONE
                "eof-reached" -> if (value) { if (!ended) finished() } else if (ended) { ended = false; checkUpNext() } // went back from the end
            }
        }
    }
    override fun eventProperty(property: String, value: Double) {
        ui.post {
            when (property) {
                "time-pos" -> { position = value; if (!seeking) paintTime(); if (System.currentTimeMillis() - lastSaved > 10_000) saveProgress(); checkUpNext() }
                "duration" -> { duration = value; durText.text = clock(value); paintTime() }
                "speed" -> speedBtn.text = fmtSpeed(value)
                "video-params/aspect" -> updatePip()
            }
        }
    }
    override fun event(eventId: Int) {
        ui.post {
            when (eventId) {
                MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED -> { spinner.visibility = View.GONE; mpv.setPropertyString("start", "none"); trackPrefs.choose(mpv) }
                MPVLib.MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> spinner.visibility = View.GONE
            }
        }
    }

    // the end of a file: the next episode (by itself, unless that's switched off), or back to the page
    private fun finished() {
        ended = true
        position = duration
        saveProgress()
        if (nextUp() != null && !playPrefs.autoNext) waitAtEnd() else advance()
    }

    // auto next off: stay on the last frame with the controls, and the card offering the next episode
    private fun waitAtEnd() {
        mpv.setPropertyBoolean("pause", true)
        if (isInPictureInPictureMode || locked) return
        showControls(sticky = true)
        if (panel == null) showUpNext()
    }

    /* ---------- the next episode near the end, with a countdown, like the streaming apps ---------- */
    private var creditsAt = -1.0          // where the end credits start, when the file's chapters say so
    private var creditsChecked = false
    private var upNextShown = false
    private var upNextStayed = false      // "watch the credits": not again for this episode (unless you go back before them)
    private var upNextLeft = 0L
    private var upNextTotal = 10_000L     // the countdown, from settings; none when auto next is off
    private var upNextLast = 0L

    // a chapter called credits / ending / outro / ED in the last quarter; otherwise 30 seconds before the end
    private fun upNextPoint(): Double {
        if (!creditsChecked && duration > 0) {
            creditsChecked = true
            val n = mpv.getPropertyInt("chapter-list/count") ?: 0
            for (i in 0 until n) {
                val title = mpv.getPropertyString("chapter-list/$i/title")?.lowercase(Locale.ROOT) ?: continue
                val at = mpv.getPropertyDouble("chapter-list/$i/time") ?: continue
                if (CREDITS.containsMatchIn(title) && at > duration * 0.75) { creditsAt = at; break }
            }
        }
        return if (creditsAt > 0) creditsAt else duration - 30
    }

    private fun checkUpNext() {
        if (nextUp() == null || ended || duration < 120) return
        val at = upNextPoint()
        if (position >= at && position < duration - 0.3) {
            if (!upNextShown && !upNextStayed && !locked && !isInPictureInPictureMode) showUpNext()
        } else if (position < at - 1) {
            if (upNextShown) hideUpNext()
            upNextStayed = false
        }
    }

    private fun showUpNext() {
        val nx = nextUp() ?: return
        upNextShown = true
        upNextTotal = if (playPrefs.autoNext) playPrefs.countdown * 1000L else 0L
        upNextLeft = upNextTotal
        upNextLast = SystemClock.uptimeMillis()
        upNextTitle.text = listOf(nx.optString("title"), nx.optString("subtitle")).filter { it.isNotEmpty() }.joinToString(" · ")
        findViewById<TextView>(R.id.upNextStay).text = if (ended) "close" else "watch the credits"
        paintUpNext()
        upNext.alpha = 0f
        upNext.visibility = View.VISIBLE
        upNext.animate().alpha(1f).setDuration(250)
        upNextPlay.requestFocus() // a keyboard or remote lands on it; a touch screen shows nothing
        ui.removeCallbacks(upNextTick)
        if (upNextTotal > 0) ui.post(upNextTick)
    }

    private fun hideUpNext() {
        upNextShown = false
        ui.removeCallbacks(upNextTick)
        upNext.animate().cancel()
        upNext.visibility = View.GONE
    }

    // the countdown stands still while paused or seeking
    private val upNextTick = object : Runnable {
        override fun run() {
            if (!upNextShown) return
            val now = SystemClock.uptimeMillis()
            if (!paused && !seeking) upNextLeft -= now - upNextLast
            upNextLast = now
            if (upNextLeft <= 0) { playUpNext(); return }
            paintUpNext()
            ui.postDelayed(this, 100)
        }
    }

    private fun paintUpNext() {
        upNextBar.visibility = if (upNextTotal > 0) View.VISIBLE else View.GONE
        if (upNextTotal <= 0) { upNextPlay.text = "play next"; return }
        upNextPlay.text = "play next · ${(upNextLeft + 999) / 1000}"
        upNextBar.progress = ((upNextTotal - upNextLeft) * 1000 / upNextTotal).toInt()
    }

    // the credits count as having watched it
    private fun playUpNext() {
        hideUpNext()
        if (nextUp() == null) return
        position = duration
        saveProgress()
        advance()
    }

    // the next button: where you were in this one is kept, then on to the next
    private fun skipNext() {
        if (nextUp() == null) { say("no next episode: $nextWhy", 5000); return }
        saveProgress()
        advance()
    }

    /* ---------- what's next: the library decides for series, like the Windows helper; otherwise the page's list (NextEpisode.kt) ---------- */
    private fun nextUp(): JSONObject? = if (libKnown) libNext else pageQueue.firstOrNull()

    private fun base(): String? = (progressUrl ?: item.optString("url")).let { Uri.parse(it) }
        .takeIf { it.scheme == "http" || it.scheme == "https" }?.let { "${it.scheme}://${it.encodedAuthority}" }

    private fun lookupNext() {
        val seq = ++lookupSeq
        libKnown = false; libNext = null; nextTrouble = false
        nextWhy = "looking for the next episode…"
        val cur = JSONObject(item.toString()); val pq = pageQueue.map { JSONObject(it.toString()) }
        val b = base(); val c = cookie; val ag = agent
        thread(isDaemon = true) {
            val r = runCatching { finder.find(cur, pq, b, c, ag) }
                .getOrElse { NextEpisode.Result(false, pq.firstOrNull(), "lookup failed (${it.message ?: it.javaClass.simpleName})", pq.isEmpty()) }
            ui.post {
                if (seq != lookupSeq || isDestroyed) return@post
                libKnown = r.known; libNext = r.next; nextWhy = r.why; nextTrouble = r.trouble
                Log.i(NextEpisode.TAG, "next: ${r.why}")
                paintNext()
            }
        }
    }

    private fun advance() {
        val nx = nextUp()
        if (nx == null) {
            // a film just ends; a series that can't find its next episode says why before leaving
            if (nextTrouble && !isInPictureInPictureMode) { say("no next episode: $nextWhy", 4000); ui.postDelayed({ leave() }, 3500) } else leave()
            return
        }
        // drop what the page listed up to and including the one now playing
        val f = nx.optString("file")
        val at = pageQueue.indexOfFirst { it === nx || (f.isNotEmpty() && Uri.decode(it.optString("file")) == Uri.decode(f)) }
        repeat(at + 1) { pageQueue.removeAt(0) }
        item = nx
        Log.i(NextEpisode.TAG, "advance to ${item.optString("file").ifEmpty { item.optString("url") }}")
        showItem()
        say("next · " + listOf(item.optString("title"), item.optString("subtitle")).filter { it.isNotEmpty() }.joinToString(" · "), 3500)
        load(item, item.optDouble("start", 0.0).takeIf { !it.isNaN() } ?: 0.0)
        lookupNext()
    }

    private fun paintNext() {
        nextBtn.visibility = if (nextUp() == null) View.GONE else View.VISIBLE
        if (upNextShown && nextUp() == null) hideUpNext()
    }

    private fun showItem() {
        titleText.text = item.optString("title")
        subText.text = item.optString("subtitle")
        subText.visibility = if (subText.text.isNullOrEmpty()) View.GONE else View.VISIBLE
        paintNext()
    }

    /* ---------- where you stopped, saved to the server (the same place the web page uses) ---------- */
    private fun saveProgress() {
        val url = progressUrl ?: return
        val file = item.optString("file").ifEmpty { return }
        if (duration <= 0) return
        lastSaved = System.currentTimeMillis()
        val body = JSONObject().put("file", file).put("pos", position).put("dur", duration).toString()
        thread(isDaemon = true) {
            runCatching {
                (URL(url).openConnection() as HttpURLConnection).run {
                    requestMethod = "POST"; doOutput = true; connectTimeout = 5000; readTimeout = 5000
                    setRequestProperty("content-type", "application/json")
                    setRequestProperty("x-hfs-anti-csrf", "1")
                    setRequestProperty("Cookie", cookie)
                    setRequestProperty("User-Agent", agent)
                    outputStream.use { it.write(body.toByteArray()) }
                    responseCode; disconnect()
                }
            }
        }
    }

    /* ---------- controls ---------- */
    private val hideRunnable = Runnable { if (!paused) controls.animate().alpha(0f).setDuration(220).withEndAction { controls.visibility = View.GONE; immersive() } }
    private fun scheduleHide() { ui.removeCallbacks(hideRunnable); if (!paused) ui.postDelayed(hideRunnable, 3500) }
    private fun showControls(sticky: Boolean = false) {
        controls.animate().cancel()
        controls.visibility = View.VISIBLE; controls.alpha = 1f
        if (!sticky) scheduleHide() else ui.removeCallbacks(hideRunnable)
    }
    private fun toggleControls() { if (controls.visibility == View.VISIBLE && controls.alpha > 0.5f) { ui.removeCallbacks(hideRunnable); hideRunnable.run() } else showControls() }

    private fun wireControls() {
        findViewById<View>(R.id.back).setOnClickListener { leave() }
        findViewById<View>(R.id.pip).setOnClickListener { enterPip() }
        playBtn.setOnClickListener { mpv.command(arrayOf("cycle", "pause")); scheduleHide() }
        findViewById<View>(R.id.rew).setOnClickListener { jump(-10) }
        findViewById<View>(R.id.fwd).setOnClickListener { jump(10) }
        nextBtn.setOnClickListener { skipNext(); showControls() }
        // what the next episode is, and where finding it went wrong
        titleText.setOnLongClickListener { say("next episode: $nextWhy", 6000); true }
        findViewById<View>(R.id.audio).setOnClickListener { trackMenu(it, "audio") }
        findViewById<View>(R.id.subs).setOnClickListener { trackMenu(it, "sub") }
        speedBtn.setOnClickListener { speedMenu(it) }
        findViewById<View>(R.id.fit).setOnClickListener { fitMenu(it) }
        findViewById<View>(R.id.settings).setOnClickListener { settingsMenu() }
        seek.keyProgressIncrement = 10 // a remote's left or right: 1% of the film per press
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar, p: Int, fromUser: Boolean) {
                if (!fromUser || duration <= 0) return
                posText.text = clock(duration * p / 1000)
                // left and right on a remote or keyboard move the bar: it seeks once the presses stop
                if (!dragging) { seeking = true; ui.removeCallbacks(keySeek); ui.postDelayed(keySeek, 400) }
            }
            override fun onStartTrackingTouch(bar: SeekBar) { dragging = true; seeking = true; showControls(sticky = true) }
            override fun onStopTrackingTouch(bar: SeekBar) {
                dragging = false
                seeking = false
                if (duration > 0) mpv.command(arrayOf("seek", "${duration * bar.progress / 1000}", "absolute"))
                scheduleHide()
            }
        })
        // tap: show or hide the controls; double-tap on the left or right: 10 seconds back or on
        val gestures = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean { toggleControls(); return true }
            override fun onDoubleTap(e: MotionEvent): Boolean {
                val w = surface.width
                when {
                    e.x < w * 0.38f -> jump(-10)
                    e.x > w * 0.62f -> jump(10)
                    else -> mpv.command(arrayOf("cycle", "pause"))
                }
                return true
            }
        })
        // pinch out: fill the screen; pinch in: back to fitting it
        val pinch = android.view.ScaleGestureDetector(this, object : android.view.ScaleGestureDetector.SimpleOnScaleGestureListener() {
            var total = 1f
            override fun onScaleBegin(d: android.view.ScaleGestureDetector): Boolean { total = 1f; return true }
            override fun onScale(d: android.view.ScaleGestureDetector): Boolean { total *= d.scaleFactor; return true }
            override fun onScaleEnd(d: android.view.ScaleGestureDetector) {
                if (total > 1.15f && fit() != "fill") setFit("fill") else if (total < 0.87f && fit() != "fit") setFit("fit")
            }
        })
        findViewById<View>(R.id.touch).setOnTouchListener { _, ev ->
            if (locked) { lockedTouch(ev); return@setOnTouchListener true }
            if (edgeSwipe(ev)) {
                // the swipe took over: the tap or double-tap it started as doesn't count
                if (swipeBegan) {
                    swipeBegan = false
                    val cancel = MotionEvent.obtain(ev).apply { action = MotionEvent.ACTION_CANCEL }
                    gestures.onTouchEvent(cancel); cancel.recycle()
                }
                return@setOnTouchListener true
            }
            pinch.onTouchEvent(ev); if (!pinch.isInProgress && ev.pointerCount == 1) gestures.onTouchEvent(ev); true
        }
        findViewById<View>(R.id.lock).setOnClickListener { lock() }
        upNextPlay.setOnClickListener { playUpNext() }
        findViewById<View>(R.id.upNextStay).setOnClickListener { upNextStayed = true; hideUpNext() }
        controls.setOnTouchListener { _, ev -> gestures.onTouchEvent(ev); false }
    }

    /* ---------- swipe up or down on the left side for brightness, on the right side for volume ---------- */
    private var swipe = NONE               // LEFT/RIGHT: a finger down on that side; BRIGHTNESS/VOLUME: swiping
    private var swipeBegan = false
    private var swipeX = 0f
    private var swipeY = 0f
    private var swipeStart = 0f            // the level (0..1) when the swipe began
    private var swipeLevel = 0f
    private val audio by lazy { getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager }
    private val hideLevel = Runnable { findViewById<View>(R.id.level).visibility = View.GONE }

    /** True while a finger is swiping an edge (it then belongs to the swipe, not to taps). */
    private fun edgeSwipe(ev: MotionEvent): Boolean {
        val d = resources.displayMetrics.density
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                swipeX = ev.x; swipeY = ev.y
                val w = surface.width; val h = surface.height
                // the outer 40% of each side; not the strips at the top and bottom where the system's own swipes start
                swipe = when {
                    w == 0 || ev.y < 48 * d || ev.y > h - 48 * d -> NONE
                    ev.x < w * 0.4f -> LEFT
                    ev.x > w * 0.6f -> RIGHT
                    else -> NONE
                }
                return false
            }
            MotionEvent.ACTION_POINTER_DOWN -> { if (swipe > 0) endSwipe(); swipe = NONE; return false }
            MotionEvent.ACTION_MOVE -> {
                if (swipe == LEFT || swipe == RIGHT) {
                    val dx = Math.abs(ev.x - swipeX); val dy = Math.abs(ev.y - swipeY)
                    if (dy > 20 * d && dy > dx * 2) {
                        swipe = if (swipe == LEFT) BRIGHTNESS else VOLUME
                        swipeBegan = true
                        swipeY = ev.y
                        swipeStart = if (swipe == BRIGHTNESS) brightness() else audio.getStreamVolume(android.media.AudioManager.STREAM_MUSIC).toFloat() / maxVolume()
                        swipeLevel = swipeStart
                        showLevel()
                    } else if (dx > 20 * d) swipe = NONE
                    return swipe > 0
                }
                if (swipe <= 0) return false
                // the full range is about two thirds of the screen's height; up is more
                val level = (swipeStart + (swipeY - ev.y) / (surface.height * 0.66f)).coerceIn(0f, 1f)
                if (level != swipeLevel) {
                    swipeLevel = level
                    if (swipe == BRIGHTNESS) setBrightness(level)
                    else audio.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, Math.round(level * maxVolume()), 0)
                    showLevel()
                }
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                val was = swipe > 0
                if (was) endSwipe()
                swipe = NONE
                return was
            }
        }
        return swipe > 0
    }

    private fun maxVolume() = audio.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC).coerceAtLeast(1)

    // the player's own brightness; until you swipe, the phone's
    private fun brightness(): Float {
        val own = window.attributes.screenBrightness
        if (own >= 0) return own
        return runCatching { android.provider.Settings.System.getInt(contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS) / 255f }.getOrDefault(0.5f).coerceIn(0f, 1f)
    }

    private fun setBrightness(v: Float) {
        window.attributes = window.attributes.apply { screenBrightness = v.coerceAtLeast(0.01f) }
    }

    private fun showLevel() {
        val box = findViewById<LinearLayout>(R.id.level)
        val lp = box.layoutParams as android.widget.FrameLayout.LayoutParams
        val g = android.view.Gravity.CENTER_VERTICAL or if (swipe == BRIGHTNESS) android.view.Gravity.START else android.view.Gravity.END
        if (lp.gravity != g) { lp.gravity = g; box.layoutParams = lp }
        // volume shows the steps the phone has, so 0% is really silent
        val shown = if (swipe == VOLUME) Math.round(swipeLevel * maxVolume()).toFloat() / maxVolume() else swipeLevel
        findViewById<TextView>(R.id.levelText).text = "${Math.round(shown * 100)}"
        findViewById<android.widget.ImageView>(R.id.levelIcon).setImageResource(
            if (swipe == BRIGHTNESS) R.drawable.ic_brightness else if (shown <= 0f) R.drawable.ic_mute else R.drawable.ic_audio)
        val track = findViewById<View>(R.id.levelTrack)
        val fill = findViewById<View>(R.id.levelFill)
        fill.layoutParams = fill.layoutParams.apply { height = Math.round(track.layoutParams.height * shown) }
        ui.removeCallbacks(hideLevel)
        box.visibility = View.VISIBLE
    }

    private fun endSwipe() { ui.removeCallbacks(hideLevel); ui.postDelayed(hideLevel, 700) }

    /* ---------- lock: the screen ignores touches (pocket, a child, a bumpy ride) ---------- */
    private val unlockTaps = mutableListOf<Long>()
    private val holdUnlock = Runnable { unlock() }
    private var downX = 0f
    private var downY = 0f

    private fun lock() {
        locked = true
        hideUpNext()
        ui.removeCallbacks(hideRunnable); hideRunnable.run()
        controls.visibility = View.GONE
        say("locked · tap three times or hold to unlock", 2200)
    }

    private fun unlock() {
        if (!locked) return
        locked = false
        unlockTaps.clear()
        ui.removeCallbacks(holdUnlock)
        say("unlocked", 900)
        showControls()
    }

    // while locked, a touch only counts toward unlocking: three quick taps, or one finger held for two seconds
    private fun lockedTouch(ev: MotionEvent) {
        val slop = 24 * resources.displayMetrics.density
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = ev.x; downY = ev.y
                ui.removeCallbacks(holdUnlock); ui.postDelayed(holdUnlock, 2000)
                val now = System.currentTimeMillis()
                unlockTaps.removeAll { now - it > 700 }
                unlockTaps += now
                if (unlockTaps.size >= 3) { unlock(); return }
                say("locked · tap three times or hold to unlock", 1600)
            }
            MotionEvent.ACTION_MOVE -> if (Math.abs(ev.x - downX) > slop || Math.abs(ev.y - downY) > slop) ui.removeCallbacks(holdUnlock)
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> ui.removeCallbacks(holdUnlock)
        }
    }

    private var dragging = false
    private val keySeek = Runnable {
        seeking = false
        if (duration > 0) mpv.command(arrayOf("seek", "${duration * seek.progress / 1000}", "absolute"))
    }

    private fun jump(sec: Int) {
        mpv.command(arrayOf("seek", "$sec", "relative"))
        say(if (sec < 0) "−${-sec} s" else "+$sec s", 700)
        if (controls.visibility == View.VISIBLE) scheduleHide()
    }

    private fun paintTime() {
        posText.text = clock(position)
        seek.progress = if (duration > 0) (position / duration * 1000).toInt() else 0
    }

    /* ---------- the audio / subtitle / speed menus: small dark panels, like the Media Suite remote ---------- */
    private data class Track(val id: Int, val label: String, val selected: Boolean)

    private fun tracks(type: String): List<Track> {
        val n = mpv.getPropertyInt("track-list/count") ?: 0
        val out = mutableListOf<Track>()
        for (i in 0 until n) {
            if (mpv.getPropertyString("track-list/$i/type") != type) continue
            val id = mpv.getPropertyInt("track-list/$i/id") ?: continue
            val lang = mpv.getPropertyString("track-list/$i/lang")?.let { languageName(it) }
            val title = mpv.getPropertyString("track-list/$i/title")
            val codec = mpv.getPropertyString("track-list/$i/codec")?.uppercase()
            val ch = if (type == "audio") mpv.getPropertyString("track-list/$i/demux-channels")?.let { channels(it) } else null
            val forced = mpv.getPropertyBoolean("track-list/$i/forced") == true
            val label = listOfNotNull(lang, title?.takeIf { it != lang }, if (forced) "forced" else null, codec, ch)
                .distinct().joinToString(" · ").ifEmpty { "track $id" }
            out += Track(id, label, mpv.getPropertyBoolean("track-list/$i/selected") == true)
        }
        return out
    }

    private fun trackMenu(anchor: View, type: String) {
        val list = tracks(type)
        val rows = mutableListOf<Row>()
        val prop = if (type == "audio") "aid" else "sid"
        if (type == "sub") rows += Row({ "off" }, list.none { it.selected }) { mpv.setPropertyString("sid", "no") }
        list.forEach { t -> rows += Row({ t.label }, t.selected) { mpv.setPropertyInt(prop, t.id) } }
        if (type == "sub") {
            if (list.isNotEmpty()) {
                rows += Row({ "timing · earlier  (" + delayText() + ")" }, keep = true) { mpv.command(arrayOf("add", "sub-delay", "-0.1")) }
                rows += Row({ "timing · later" }, keep = true) { mpv.command(arrayOf("add", "sub-delay", "0.1")) }
            }
            rows += Row({ "style…" }) { ui.post { styleMenu() } }
        }
        rows += Row({ "preferred languages…" }) { ui.post { languagesMenu() } }
        if (rows.isEmpty()) { say(if (type == "audio") "no audio tracks" else "no subtitles", 1200); return }
        menu(anchor, if (type == "audio") "audio" else "subtitles", rows)
    }

    private fun currentTrack(type: String): String? = tracks(type).firstOrNull { it.selected }?.label

    private fun delayText(): String {
        val d = mpv.getPropertyDouble("sub-delay") ?: 0.0
        return if (Math.abs(d) < 0.05) "in time" else String.format(Locale.US, "%+.1f s", d)
    }

    private fun speedMenu(anchor: View) {
        val now = mpv.getPropertyDouble("speed") ?: 1.0
        val rows = listOf(0.5, 0.75, 0.9, 1.0, 1.1, 1.25, 1.5, 2.0).map { s ->
            Row({ if (s == 1.0) "normal" else fmtSpeed(s) }, Math.abs(s - now) < 0.01) { mpv.setPropertyDouble("speed", s) }
        }
        menu(anchor, "speed", rows)
    }

    /** A menu line: its text (worked out again after a tap), whether it's the current choice, and whether the menu stays open. */
    private class Row(val label: () -> String, val on: Boolean? = null, val keep: Boolean = false, val action: () -> Unit)

    private fun menu(anchor: View, heading: String, rows: List<Row>) {
        showControls(sticky = true)
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(6), dp(8), dp(6), dp(8))
            background = GradientDrawable().apply { setColor(Color.parseColor("#F02A2E3A")); cornerRadius = dp(14).toFloat(); setStroke(dp(1), Color.parseColor("#14FFFFFF")) }
        }
        box.addView(TextView(this).apply {
            text = heading; textSize = 12f; setTextColor(getColor(R.color.faint)); typeface = android.graphics.Typeface.create("sans-serif-light", android.graphics.Typeface.NORMAL)
            setPadding(dp(12), dp(4), dp(12), dp(6))
        })
        val popup = PopupWindow(this)
        val views = mutableListOf<Pair<TextView, Row>>()
        val paint = { views.forEach { (v, r) -> v.text = (if (r.on == true) "●  " else "     ") + r.label() } }
        rows.forEach { row ->
            val tv = TextView(this).apply {
                textSize = 15f
                setTextColor(if (row.on == true || row.keep) getColor(R.color.text) else getColor(R.color.muted))
                typeface = android.graphics.Typeface.create("sans-serif-light", android.graphics.Typeface.NORMAL)
                setPadding(dp(12), dp(10), dp(18), dp(10))
                setBackgroundResource(R.drawable.row)
                isFocusable = true
                setOnClickListener { row.action(); if (row.keep) paint() else popup.dismiss() }
            }
            views += tv to row
            box.addView(tv, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        paint()
        val scroll = ScrollView(this).apply { addView(box); isVerticalScrollBarEnabled = false }
        popup.contentView = scroll
        popup.width = ViewGroup.LayoutParams.WRAP_CONTENT
        popup.height = ViewGroup.LayoutParams.WRAP_CONTENT
        popup.isFocusable = true
        popup.setBackgroundDrawable(null)
        popup.elevation = dp(8).toFloat()
        popup.setOnDismissListener { scheduleHide(); immersive() }
        scroll.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED)
        val maxH = (resources.displayMetrics.heightPixels * 0.75).toInt()
        if (scroll.measuredHeight > maxH) popup.height = maxH
        popup.showAsDropDown(anchor, -scroll.measuredWidth + anchor.width, dp(4), Gravity.NO_GRAVITY)
        // a keyboard or remote: start on the current choice
        (views.firstOrNull { it.second.on == true } ?: views.firstOrNull())?.first?.post { (views.firstOrNull { it.second.on == true } ?: views.first()).first.requestFocus() }
    }

    /* ---------- small helpers ---------- */
    private var toastAction: (() -> Unit)? = null
    private val hideToastRunnable = Runnable { hideToast() }
    private fun say(text: String, ms: Long, action: (() -> Unit)? = null) {
        toast.text = text
        toast.visibility = View.VISIBLE
        toastAction = action
        toast.setOnClickListener { toastAction?.invoke() }
        toast.isClickable = action != null
        ui.removeCallbacks(hideToastRunnable)
        ui.postDelayed(hideToastRunnable, ms)
    }
    private fun hideToast() { toast.visibility = View.GONE; toastAction = null }

    private fun clock(sec: Double): String {
        if (sec.isNaN() || sec < 0) return "0:00"
        val t = sec.toLong(); val h = t / 3600; val m = (t / 60) % 60; val s = t % 60
        return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%d:%02d", m, s)
    }
    private fun fmtSpeed(s: Double) = (if (s % 1.0 == 0.0) s.toInt().toString() else s.toString().trimEnd('0')) + "×"
    private fun languageName(code: String): String = runCatching {
        val l = Locale.forLanguageTag(code); val n = l.getDisplayLanguage(Locale.getDefault()); if (n.isNullOrEmpty() || n == code) code else n.lowercase()
    }.getOrDefault(code)
    private fun channels(c: String) = when (c) { "mono" -> "mono"; "stereo" -> "stereo"; "5.1", "5.1(side)" -> "5.1"; "7.1" -> "7.1"; else -> c.substringBefore('(') }

    @Suppress("DEPRECATION")
    private fun immersive() {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) { super.onWindowFocusChanged(hasFocus); if (hasFocus) immersive() }

    // a keyboard or a TV remote: space / enter play-pause, arrows 10 seconds
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && controls.visibility == View.VISIBLE && !locked) scheduleHide()
        return super.dispatchKeyEvent(event)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_L && event.repeatCount == 0) { if (locked) unlock() else lock(); return true }
        if (locked && keyCode != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE && keyCode != KeyEvent.KEYCODE_BACK) return true
        if (upNextShown && controls.visibility != View.VISIBLE &&
            (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER)) { playUpNext(); return true }
        when (keyCode) {
            // a keyboard: the usual player keys
            KeyEvent.KEYCODE_ESCAPE -> { leave(); return true }
            KeyEvent.KEYCODE_M, KeyEvent.KEYCODE_VOLUME_MUTE -> { mpv.command(arrayOf("cycle", "mute")); say(if (mpv.getPropertyBoolean("mute") == true) "muted" else "sound on", 900); return true }
            KeyEvent.KEYCODE_S -> { mpv.command(arrayOf("cycle", "sub")); say("subtitles · " + (currentTrack("sub") ?: "off"), 1200); return true }
            KeyEvent.KEYCODE_A -> { mpv.command(arrayOf("cycle", "audio")); say("audio · " + (currentTrack("audio") ?: "off"), 1200); return true }
            KeyEvent.KEYCODE_N -> { skipNext(); return true }
            KeyEvent.KEYCODE_P -> { enterPip(); return true }
            KeyEvent.KEYCODE_J -> { jump(-10); return true }
            KeyEvent.KEYCODE_K -> { mpv.command(arrayOf("cycle", "pause")); showControls(); return true }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> if (controls.visibility != View.VISIBLE) { showControls(); playBtn.requestFocus(); return true } else scheduleHide()
            KeyEvent.KEYCODE_LEFT_BRACKET -> { mpv.command(arrayOf("add", "sub-delay", "-0.1")); say("subtitles " + delayText(), 900); return true }
            KeyEvent.KEYCODE_RIGHT_BRACKET -> { mpv.command(arrayOf("add", "sub-delay", "0.1")); say("subtitles " + delayText(), 900); return true }
            KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER ->
                if (controls.visibility != View.VISIBLE || keyCode == KeyEvent.KEYCODE_SPACE || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) { mpv.command(arrayOf("cycle", "pause")); if (!locked) showControls(); return true }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_MEDIA_REWIND -> if (controls.visibility != View.VISIBLE) { jump(-10); return true }
            KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> if (controls.visibility != View.VISIBLE) { jump(10); return true }
            KeyEvent.KEYCODE_MEDIA_NEXT -> { skipNext(); return true }
            // a TV remote's own buttons
            KeyEvent.KEYCODE_MEDIA_PLAY -> { mpv.setPropertyBoolean("pause", false); showControls(); return true }
            KeyEvent.KEYCODE_MEDIA_PAUSE -> { mpv.setPropertyBoolean("pause", true); return true }
            KeyEvent.KEYCODE_MEDIA_STOP -> { leave(); return true }
            KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_SETTINGS -> { if (panel == null) settingsMenu(); return true }
            KeyEvent.KEYCODE_CAPTIONS -> { mpv.command(arrayOf("cycle", "sub")); say("subtitles · " + (currentTrack("sub") ?: "off"), 1200); return true }
            KeyEvent.KEYCODE_MEDIA_AUDIO_TRACK -> { mpv.command(arrayOf("cycle", "audio")); say("audio · " + (currentTrack("audio") ?: "off"), 1200); return true }
            KeyEvent.KEYCODE_INFO -> { toggleControls(); return true }
        }
        return super.onKeyDown(keyCode, event)
    }

    /* ---------- picture in picture: a small window over other apps ---------- */
    private val pipReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (i.getStringExtra("cmd")) {
                "rew" -> mpv.command(arrayOf("seek", "-10", "relative"))
                "fwd" -> mpv.command(arrayOf("seek", "10", "relative"))
                "toggle" -> mpv.command(arrayOf("cycle", "pause"))
            }
        }
    }
    private fun pipAction(cmd: String, icon: Int, label: String, code: Int): RemoteAction {
        val pi = PendingIntent.getBroadcast(this, code, Intent(ACTION_PIP).setPackage(packageName).putExtra("cmd", cmd),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return RemoteAction(Icon.createWithResource(this, icon), label, label, pi)
    }
    private fun pipParams(): PictureInPictureParams {
        val aspect = (if (::mpv.isInitialized) mpv.getPropertyDouble("video-params/aspect") else null) ?: (16.0 / 9)
        val a = aspect.coerceIn(0.42, 2.38)
        val b = PictureInPictureParams.Builder()
            .setAspectRatio(Rational((a * 1000).toInt(), 1000))
            .setActions(listOf(
                pipAction("rew", R.drawable.ic_rew, "back 10 seconds", 1),
                pipAction("toggle", if (paused) R.drawable.ic_play else R.drawable.ic_pause, if (paused) "play" else "pause", 2),
                pipAction("fwd", R.drawable.ic_fwd, "forward 10 seconds", 3)))
        if (android.os.Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(!paused && !ended).setSeamlessResizeEnabled(true)
        return b.build()
    }
    private fun updatePip() { runCatching { setPictureInPictureParams(pipParams()) } }
    private fun enterPip() { runCatching { enterPictureInPictureMode(pipParams()) } }

    // pressing home while something plays: carry on in the small window (newer Android does this by itself)
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (android.os.Build.VERSION.SDK_INT < 31 && !paused && !ended) enterPip()
    }

    override fun onPictureInPictureModeChanged(inPip: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(inPip, newConfig)
        if (inPip) { panel?.dismiss(); hideUpNext(); pipSession = true; ui.removeCallbacks(hideRunnable); controls.visibility = View.GONE; hideToast() }
        else if (!locked) showControls()
    }

    override fun onResume() {
        super.onResume()
        pipSession = isInPictureInPictureMode
    }

    // the small window was closed: stop there
    override fun onStop() {
        super.onStop()
        if (pipSession && ::mpv.isInitialized) { mpv.setPropertyBoolean("pause", true); saveProgress(); finishAndRemoveTask() }
    }

    private fun leave() { saveProgress(); finishAndRemoveTask() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        when {
            locked -> say("locked · tap three times or hold to unlock", 1600)
            // on a TV, back hides the controls first; a phone leaves at once, as before
            tv && controls.visibility == View.VISIBLE && controls.alpha > 0.5f -> {
                ui.removeCallbacks(hideRunnable)
                controls.animate().alpha(0f).setDuration(220).withEndAction { controls.visibility = View.GONE; immersive() }
            }
            else -> leave()
        }
    }

    override fun onPause() {
        super.onPause()
        if (::mpv.isInitialized && !isInPictureInPictureMode) { mpv.setPropertyBoolean("pause", true); saveProgress() }
    }

    override fun onDestroy() {
        panel?.dismiss()
        runCatching { unregisterReceiver(pipReceiver) }
        ui.removeCallbacksAndMessages(null)
        if (::mpv.isInitialized) {
            saveProgress()
            surface.holder.removeCallback(this)
            mpv.removeObserver(this)
            mpv.destroy()
        }
        super.onDestroy()
    }

    companion object {
        const val EXTRA_ITEM = "item"
        const val EXTRA_COOKIE = "cookie"
        const val EXTRA_AGENT = "agent"
        private const val ACTION_PIP = "app.hfsmediasuite.player.PIP"
        private const val PICK_FONT = 7
        private const val NONE = -1
        private const val LEFT = -2
        private const val RIGHT = -3
        private const val BRIGHTNESS = 1
        private const val VOLUME = 2
        private val CREDITS = Regex("credits|ending|outro|end card|napisy|^ed\\b|\\bed$")
    }
}
