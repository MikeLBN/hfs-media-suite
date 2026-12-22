package app.hfsmediasuite.player

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast

/**
 * the server in an app: the server's own /media page (and the rest of the server) in a full-screen web view.
 * "Play here" on the media page asks this app to play the file in its own player (libmpv), see [Bridge].
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var setup: View
    private lateinit var address: EditText
    private lateinit var note: TextView
    private val prefs by lazy { getSharedPreferences("hfsmediasuite", MODE_PRIVATE) }
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        web = findViewById(R.id.web)
        setup = findViewById(R.id.setup)
        address = findViewById(R.id.address)
        note = findViewById(R.id.setupNote)
        // Android 15+ draws the app under the status and navigation bars: keep the page clear of them
        // (and of the keyboard), with the strips behind the bars in the page's own colors
        val root = findViewById<View>(R.id.root)
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val ime = insets.getInsets(WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
        paintBars(night = false)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            loadWithOverviewMode = true
            useWideViewPort = true
            userAgentString = "$userAgentString MediaSuiteApp/${BuildConfig.VERSION_NAME}"
        }
        web.addJavascriptInterface(Bridge(), "MediaSuiteApp")
        // a TV remote's arrows and OK go to the page (its own keyboard navigation)
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                val home = Uri.parse(server() ?: return false)
                // other sites open in the browser; the server stays here
                if (url.host != home.host || url.port != home.port) {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                    return true
                }
                // a video link: our own player rather than the web view
                if (VIDEO.containsMatchIn(url.path ?: "")) {
                    play(org.json.JSONObject().put("url", url.toString()).put("title", Uri.decode(url.lastPathSegment ?: "")))
                    return true
                }
                // the app is the media pages only: anything else (the HFS home, HFS folders) leads back to /media
                if (!allowed(url)) {
                    view.loadUrl(server() + "/media/")
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView, url: String) {
                // sent the saved login and still landed on the sign-in page: it wasn't accepted
                if (sentLogin && Uri.parse(url).getQueryParameter("return") != null) {
                    sentLogin = false
                    showSetup("${host()} didn't accept the saved login — check the user and password")
                }
                // still signed in? (signs in again with the saved login when the server forgot us)
                if (allowed(Uri.parse(url)) && Uri.parse(url).getQueryParameter("return") == null) {
                    checkSession(reload = true)
                    // the page's own requests: one turned away means the sign-in ran out while the page was open
                    view.evaluateJavascript(
                        "(function(){if(window.__srvAuth)return;window.__srvAuth=1;" +
                        "var tell=function(u,s){if((s==401||s==403)&&/\\/~\\//.test(String(u)))MediaSuiteApp.signedOut()};" +
                        "var f=window.fetch;if(f)window.fetch=function(i){return f.apply(this,arguments).then(function(r){try{tell(r.url||(i&&i.url)||i,r.status)}catch(e){}return r})};" +
                        "var o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){this.addEventListener('loadend',function(){try{tell(u,this.status)}catch(e){}});return o.apply(this,arguments)}})()", null)
                }
                // follow the page's night mode, so the strips behind the system bars match the page
                view.evaluateJavascript(
                    "(function(){var h=document.documentElement,s=function(){MediaSuiteApp.theme(h.dataset.theme||'day')};s();" +
                    "if(!window.__srvBars){window.__srvBars=1;new MutationObserver(s).observe(h,{attributes:true,attributeFilter:['data-theme']})}})()", null)
            }

            // the page has something to show: the loading screen steps aside
            override fun onPageCommitVisible(view: WebView, url: String) { if (!failed) hideLoading() }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) loadFailed(when (error.errorCode) {
                    ERROR_HOST_LOOKUP -> "can't find ${host()} — check the address"
                    ERROR_CONNECT, ERROR_TIMEOUT -> "${host()} isn't answering — is the server on, and is this phone on the same network?"
                    ERROR_FAILED_SSL_HANDSHAKE -> "secure connection to ${host()} failed"
                    else -> "can't reach ${host()} · ${error.description}"
                })
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: android.webkit.WebResourceResponse) {
                // the saved login was refused (changed password, removed account): ask again
                if (request.isForMainFrame && response.statusCode == 401 && Login.saved(this@MainActivity) != null && sentLogin) {
                    sentLogin = false
                    web.stopLoading()
                    hideLoading()
                    showSetup("${host()} didn't accept the saved login — check the user and password")
                    return
                }
                if (request.isForMainFrame && response.statusCode >= 500) loadFailed("${host()} answered with an error (${response.statusCode}) — is HFS running properly?")
            }
        }
        val bar = findViewById<android.widget.ProgressBar>(R.id.pageProgress)
        web.webChromeClient = object : WebChromeClient() {
            // a thin line at the top while a page loads
            override fun onProgressChanged(view: WebView, progress: Int) {
                bar.progress = progress
                bar.visibility = if (progress in 1..99) View.VISIBLE else View.GONE
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return runCatching { startActivityForResult(params.createIntent(), PICK_FILES); true }.getOrElse { fileCallback = null; false }
            }
        }
        // downloads (an HFS file link): Android's download manager, signed in with the same session
        web.setDownloadListener { url, userAgent, disposition, mime, _ ->
            val name = URLUtil.guessFileName(url, disposition, mime)
            val req = DownloadManager.Request(Uri.parse(url))
                .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
                .addRequestHeader("User-Agent", userAgent)
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            (getSystemService(DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
            Toast.makeText(this, "downloading $name", Toast.LENGTH_SHORT).show()
        }

        findViewById<Button>(R.id.connect).setOnClickListener { connect() }
        // try again: from the first address
        findViewById<Button>(R.id.retry).setOnClickListener {
            servers().firstOrNull()?.let { prefs.edit().putString("server", it).apply() }
            open(server() + (web.url?.let { Uri.parse(it) }?.takeIf { allowed(it) }?.encodedPath ?: "/media/"))
        }
        findViewById<Button>(R.id.changeServer).setOnClickListener { hideLoading(); showSetup(null) }
        findViewById<EditText>(R.id.pass).setOnEditorActionListener { _, id, _ -> if (id == EditorInfo.IME_ACTION_GO) { connect(); true } else false }

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else if (intent?.action == ACTION_SETUP || server() == null) showSetup(null)
        else open(server() + "/media/")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == ACTION_SETUP) showSetup(null)
    }

    /** The address in use: the last one that worked (or the first you gave). */
    private fun server(): String? = prefs.getString("server", null)
    /** Every address you gave, in your order: home network, a domain for away, ... */
    private fun servers(): List<String> = (prefs.getString("servers", null) ?: server() ?: "").split('\n').map { it.trim() }.filter { it.isNotEmpty() }

    /** /media and everything under it (music, status), plus the sign-in that leads back there. */
    private fun allowed(url: Uri): Boolean {
        val p = url.path ?: "/"
        if (p == "/media" || p.startsWith("/media/")) return true
        if (p.startsWith("/~/")) return true                                   // the plugins' own files and API
        if ((p == "/" || p.isEmpty()) && url.getQueryParameter("return")?.startsWith("/media") == true) return true // sign in, then back
        return false
    }

    /** The page's background runs from a lighter top-left to a darker bottom; the bar strips follow it. */
    private fun paintBars(night: Boolean) {
        val top = Color.parseColor(if (night) "#1A1E23" else "#3B4653")
        val bottom = Color.parseColor(if (night) "#0C0D10" else "#242632")
        findViewById<View>(R.id.root).background = android.graphics.drawable.GradientDrawable(
            android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(top, bottom))
        @Suppress("DEPRECATION")
        if (android.os.Build.VERSION.SDK_INT < 35) { window.statusBarColor = top; window.navigationBarColor = bottom }
    }

    private fun showSetup(message: String?) {
        setup.visibility = View.VISIBLE
        address.setText(servers().joinToString("\n"))
        val saved = Login.saved(this)
        findViewById<EditText>(R.id.user).setText(saved?.first ?: "")
        findViewById<EditText>(R.id.pass).setText(saved?.second ?: "")
        note.text = message ?: "where is your server?"
        note.setTextColor(if (message != null) Color.parseColor("#D9C27E") else getColor(R.color.muted))
    }

    // one address per line (or separated by commas); the first is tried first
    private fun connect() {
        val list = address.text.toString().split('\n', ',', ' ').map { it.trim().trimEnd('/') }.filter { it.isNotEmpty() }
            .map { if (it.contains("://")) it else "http://$it" }.distinct()
        if (list.isEmpty()) return
        prefs.edit().putString("servers", list.joinToString("\n")).putString("server", list[0]).apply()
        val user = findViewById<EditText>(R.id.user).text.toString().trim()
        val pass = findViewById<EditText>(R.id.pass).text.toString()
        if (user.isNotEmpty()) Login.save(this, user, pass) else Login.clear(this)
        if (user.isNotEmpty()) CookieManager.getInstance().removeSessionCookies(null) // a fresh sign-in with what was just typed
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(address.windowToken, 0)
        setup.visibility = View.GONE
        open(list[0] + "/media/")
    }

    /* ---------- staying signed in (Session.kt) ---------- */
    private var checking = false
    private var lastCheck = 0L
    private var lastAutoReload = 0L

    /** Asks the server whether we're still signed in; if not, signs in again with the saved login and reloads the page. */
    private fun checkSession(reload: Boolean, force: Boolean = false) {
        val base = server()?.let { Uri.parse(it) }?.let { "${it.scheme}://${it.encodedAuthority}" } ?: return
        val now = System.currentTimeMillis()
        if (checking || (!force && now - lastCheck < 20_000)) return
        checking = true; lastCheck = now
        val agent = web.settings.userAgentString
        Thread {
            val st = Session.ensure(this, base, agent)
            runOnUiThread {
                checking = false
                if (isDestroyed) return@runOnUiThread
                android.util.Log.i("MediaSuite", "session: $st")
                when (st) {
                    Session.State.RENEWED -> if (reload) reloadSignedIn()
                    Session.State.REFUSED -> showSetup("${host()} didn't accept the saved login — check the user and password")
                    Session.State.NO_LOGIN -> showSetup("${host()} signed you out — save your user and password here and the app signs in by itself")
                    // the session didn't stick: load the page with the login in its request, as when the app opens
                    Session.State.FAILED -> if (reload) reloadSignedIn()
                    Session.State.OK, Session.State.OFFLINE -> {}
                }
            }
        }.apply { isDaemon = true }.start()
    }

    // at most one automatic reload a minute, so a server that won't keep a session can't make the page loop
    private fun reloadSignedIn() {
        val now = System.currentTimeMillis()
        if (now - lastAutoReload < 60_000) return
        lastAutoReload = now
        val here = web.url?.let { Uri.parse(it) }?.takeIf { allowed(it) }?.let { (it.encodedPath ?: "/media/") + (it.encodedQuery?.let { q -> "?$q" } ?: "") + (it.encodedFragment?.let { f -> "#$f" } ?: "") }
        web.loadUrl(server() + (here ?: "/media/"), authHeaders())
    }

    /* ---------- the loading screen ---------- */
    private var failed = false
    private var sentLogin = false
    /** The saved login, sent with the first page each time the app opens: HFS signs in from it and keeps a session. */
    private fun authHeaders(): Map<String, String> {
        val (user, pass) = Login.saved(this) ?: return emptyMap<String, String>().also { sentLogin = false }
        sentLogin = true
        val token = android.util.Base64.encodeToString("$user:$pass".toByteArray(), android.util.Base64.NO_WRAP)
        return mapOf("Authorization" to "Basic $token")
    }
    private val tried = mutableSetOf<String>()
    private var path = "/media/"
    // no answer for a while: another address if there is one, else say so and offer the buttons
    private val slow = Runnable { if (!failed && !tryNext("${host()} is slow to answer")) { note("still connecting to ${host()}…"); actions(true) } }

    /** Moves on to the next address not tried yet; false when there's none left. */
    private fun tryNext(why: String): Boolean {
        val next = servers().firstOrNull { it !in tried } ?: return false
        prefs.edit().putString("server", next).apply()
        note("$why — trying ${host()}…")
        load(next + path, keepTried = true)
        return true
    }
    private fun host() = Uri.parse(server() ?: "").authority ?: "the server"
    private fun note(t: String, warn: Boolean = false) {
        findViewById<TextView>(R.id.loadingNote).apply { text = t; setTextColor(if (warn) Color.parseColor("#D9C27E") else getColor(R.color.muted)) }
    }
    private fun actions(on: Boolean) { findViewById<View>(R.id.loadingActions).visibility = if (on) View.VISIBLE else View.GONE }

    private fun open(url: String) = load(url, keepTried = false)

    private fun load(url: String, keepTried: Boolean) {
        failed = false
        if (!keepTried) tried.clear()
        server()?.let { tried += it }
        path = Uri.parse(url).let { (it.encodedPath ?: "/media/") + (it.encodedQuery?.let { q -> "?$q" } ?: "") + (it.encodedFragment?.let { f -> "#$f" } ?: "") }
        val loading = findViewById<View>(R.id.loading)
        loading.animate().cancel(); loading.alpha = 1f; loading.visibility = View.VISIBLE
        findViewById<View>(R.id.loadingBar).visibility = View.VISIBLE
        actions(false)
        val cm = getSystemService(CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
        if (cm.activeNetwork == null) { loadFailed("no network connection — turn on Wi-Fi or mobile data"); return }
        if (!keepTried) note("connecting to ${host()}…")
        web.removeCallbacks(slow); web.postDelayed(slow, 8000)
        web.stopLoading()
        web.loadUrl(server()?.let { it + path } ?: url, authHeaders())
    }

    private fun loadFailed(message: String) {
        if (tryNext(message.substringBefore(" —").substringBefore(" ·"))) return
        failed = true
        web.removeCallbacks(slow)
        val loading = findViewById<View>(R.id.loading)
        loading.animate().cancel(); loading.alpha = 1f; loading.visibility = View.VISIBLE
        findViewById<View>(R.id.loadingBar).visibility = View.INVISIBLE
        note(message, warn = true)
        actions(true)
    }

    private fun hideLoading() {
        web.removeCallbacks(slow)
        val loading = findViewById<View>(R.id.loading)
        if (loading.visibility != View.VISIBLE) return
        loading.animate().alpha(0f).setDuration(220).withEndAction { loading.visibility = View.GONE; loading.alpha = 1f; focusPage() }
    }

    // the loading screen's buttons had the remote's focus: hand it to the page
    private fun focusPage() { if (setup.visibility != View.VISIBLE && !web.hasFocus()) web.requestFocus() }

    /** Opens the player. [item] is what the media page sends: url, title, subtitle, start, queue, progress. */
    private fun play(item: org.json.JSONObject) {
        val url = item.optString("url")
        startActivity(Intent(this, PlayerActivity::class.java)
            .putExtra(PlayerActivity.EXTRA_ITEM, item.toString())
            .putExtra(PlayerActivity.EXTRA_COOKIE, CookieManager.getInstance().getCookie(url) ?: "")
            .putExtra(PlayerActivity.EXTRA_AGENT, web.settings.userAgentString))
    }

    /** What the media pages can ask of the app (window.MediaSuiteApp). */
    inner class Bridge {
        @JavascriptInterface
        fun play(json: String) {
            val item = runCatching { org.json.JSONObject(json) }.getOrNull() ?: return
            runOnUiThread { this@MainActivity.play(item) }
        }

        @JavascriptInterface
        fun version(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun theme(mode: String) { runOnUiThread { paintBars(mode == "night") } }

        /** The page's request was turned away (signed out): sign in again and reload. */
        @JavascriptInterface
        fun signedOut() { runOnUiThread { checkSession(reload = true, force = System.currentTimeMillis() - lastCheck > 5_000) } }

        /** The app's settings screen, for a gear on the page. */
        @JavascriptInterface
        fun settings() { runOnUiThread { startActivity(Intent(this@MainActivity, SettingsActivity::class.java)) } }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == PICK_FILES) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        } else super.onActivityResult(requestCode, resultCode, data)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        // a remote's menu or settings button: the app's settings
        if ((keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_SETTINGS) && setup.visibility != View.VISIBLE) {
            startActivity(Intent(this, SettingsActivity::class.java)); return true
        }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            event.startTracking()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    // hold back: the app's settings (the server address is there too)
    override fun onKeyLongPress(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) { startActivity(Intent(this, SettingsActivity::class.java)); return true }
        return super.onKeyLongPress(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && event.isTracking && !event.isCanceled) {
            when {
                setup.visibility == View.VISIBLE && server() != null -> setup.visibility = View.GONE
                web.canGoBack() -> web.goBack()
                // the page's own dialogs (an open title, a menu) close on Escape
                else -> web.evaluateJavascript(
                    "(function(){var d=document.querySelector('dialog[open]');if(d){d.close();return 1}if(location.hash&&location.hash!=='#'){history.back();return 1}return 0})()"
                ) { handled -> if (handled != "1") finish() }
            }
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    override fun onResume() {
        super.onResume()
        // back from the player: let the page catch up (resume points, the PC remote)
        web.evaluateJavascript("window.msRemote&&window.msRemote.refresh&&window.msRemote.refresh()", null)
        focusPage()
        // back after a while: the sign-in may have run out meanwhile
        if (setup.visibility != View.VISIBLE && web.url != null && web.progress == 100) checkSession(reload = true)
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    companion object {
        const val ACTION_SETUP = "app.hfsmediasuite.player.SETUP"
        private const val PICK_FILES = 7
        private val VIDEO = Regex("\\.(mkv|mp4|m4v|avi|mov|webm|wmv|mpg|mpeg|ts|m2ts)$", RegexOption.IGNORE_CASE)
    }
}
