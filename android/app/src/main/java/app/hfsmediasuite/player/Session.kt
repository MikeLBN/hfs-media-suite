package app.hfsmediasuite.player

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Keeps the app signed in to the server. HFS forgets a sign-in after a while (or when the phone drops the app's
 * session), and then the media page only says "HFS login required". This asks the server who it thinks we are and,
 * when the answer is nobody, signs in again with the saved login and hands the new session to the web view.
 * Network calls: run it off the UI thread.
 */
object Session {
    enum class State {
        OK,        // still signed in
        RENEWED,   // was signed out; signed in again with the saved login
        NO_LOGIN,  // signed out, and no login saved in the app
        REFUSED,   // the saved login was turned down (changed password, removed account)
        FAILED,    // signed in for one request, but the server kept no session from it
        OFFLINE,   // no answer
    }

    private class Answer(val code: Int, val user: String?, val cookies: List<String>)

    fun ensure(c: Context, base: String, agent: String): State {
        val jar = CookieManager.getInstance()
        val now = ask(base, jar.getCookie(base), null, agent) ?: return State.OFFLINE
        if (now.user != null) return State.OK
        val (user, pass) = Login.saved(c) ?: return State.NO_LOGIN

        // the login in a header: HFS signs in from it and starts a session (a cookie)
        val basic = "Basic " + Base64.encodeToString("$user:$pass".toByteArray(), Base64.NO_WRAP)
        val signed = ask(base, jar.getCookie(base), basic, agent) ?: return State.OFFLINE
        if (signed.code == 401 || (signed.code == 403 && signed.user == null)) return State.REFUSED
        keep(jar, base, signed.cookies)
        if (ask(base, jar.getCookie(base), null, agent)?.user != null) return State.RENEWED

        // HFS's own sign-in by address, for servers that don't keep a session from the header
        val byAddress = get("$base/?login=" + Uri.encode("$user:$pass"), jar.getCookie(base), null, agent) ?: return State.OFFLINE
        keep(jar, base, byAddress.cookies)
        return if (ask(base, jar.getCookie(base), null, agent)?.user != null) State.RENEWED else State.FAILED
    }

    private fun keep(jar: CookieManager, base: String, cookies: List<String>) {
        cookies.forEach { jar.setCookie(base, it) }
        jar.flush()
    }

    // media-suite's own "who am I": 200 with the user when signed in, 403 when not
    private fun ask(base: String, cookie: String?, auth: String?, agent: String): Answer? =
        get("$base/~/media-suite/whoami", cookie, auth, agent)

    private fun get(url: String, cookie: String?, auth: String?, agent: String): Answer? = runCatching {
        (URL(url).openConnection() as HttpURLConnection).run {
            instanceFollowRedirects = false
            connectTimeout = 6000; readTimeout = 6000
            setRequestProperty("User-Agent", agent)
            if (!cookie.isNullOrEmpty()) setRequestProperty("Cookie", cookie)
            if (auth != null) setRequestProperty("Authorization", auth)
            val code = responseCode
            val cookies = headerFields.entries.filter { it.key.equals("Set-Cookie", ignoreCase = true) }.flatMap { it.value }
            val body = runCatching { (if (code < 400) inputStream else errorStream)?.bufferedReader()?.use { it.readText() } }.getOrNull()
            disconnect()
            val user = if (code == 200) runCatching { JSONObject(body ?: "").optString("user") }.getOrNull()?.takeIf { it.isNotEmpty() && it != "null" } else null
            Answer(code, user, cookies)
        }
    }.getOrNull()
}
