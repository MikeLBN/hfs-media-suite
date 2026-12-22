package app.hfsmediasuite.player

import android.net.Uri
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Works out the next episode the same way the media-suite plugin does for the Windows helper:
 * from the library itself (same series, ordered by season and episode, across season folders),
 * at the moment it's needed, instead of trusting only the list the page handed over at the start.
 *
 * Library: GET /~/media-suite/catalog (the page's own catalog, so the same login works).
 */
class NextEpisode {
    class Result(
        val known: Boolean,         // the library knows this file as an episode, so its answer stands
        val next: JSONObject?,      // what plays next, ready for the player (url, title, subtitle, file)
        val why: String,            // in plain words, for the screen and the log
        val trouble: Boolean,       // something went wrong rather than "there is nothing next"
    )

    private class Entry(
        val file: String, val name: String, val dir: String, val kind: String, val label: String,
        val seriesId: String, val season: Int?, val episode: Int?,
    )

    private var catalog: List<Entry>? = null
    private var byFile: Map<String, Entry> = emptyMap()
    private var loadedAt = 0L
    private val episodeTitles = HashMap<String, Map<String, String>>() // seriesId -> "s:e" -> title

    /** Runs on a background thread: it may read the library from the server. */
    fun find(current: JSONObject, pageQueue: List<JSONObject>, base: String?, cookie: String, agent: String): Result {
        val fromPage = pageQueue.firstOrNull()
        if (base == null) return Result(false, fromPage, "no server address to ask" + pageNote(fromPage), fromPage == null)
        val file = fileOf(current, base) ?: return Result(false, fromPage, "the page didn't say which file this is" + pageNote(fromPage), fromPage == null)

        val list = try { load(base, cookie, agent) } catch (e: Exception) {
            val msg = "couldn't read the library (${e.message ?: e.javaClass.simpleName})"
            Log.w(TAG, "next: $msg")
            return Result(false, fromPage, msg + pageNote(fromPage), fromPage == null)
        }
        val me = byFile[key(file)]
        if (me == null) {
            Log.i(TAG, "next: $file is not in the library (${list.size} files)")
            return Result(false, fromPage, "this file isn't in the library (a rescan may be due)" + pageNote(fromPage), fromPage == null)
        }
        if (me.kind != "series" || me.seriesId.isEmpty() || me.episode == null) {
            return Result(false, fromPage, if (fromPage != null) "not a series episode; next from the page's list" else "not a series episode, so nothing plays after it", false)
        }

        // the plugin's order: season, episode, then the file name; another copy of the same episode is skipped
        val eps = list.filter { it.seriesId == me.seriesId && it.episode != null }
            .sortedWith { a, b -> compareValuesBy(a, b, { it.season ?: 0 }, { it.episode }).takeIf { it != 0 } ?: natural(a.file, b.file) }
        val i = eps.indexOf(me)
        val nx = eps.drop(i + 1).firstOrNull { ((it.season ?: 0) to it.episode) != ((me.season ?: 0) to me.episode) }
        if (nx == null) {
            Log.i(TAG, "next: ${me.file} is the last of ${eps.size} episodes")
            return Result(true, null, "this is the last episode in the library (${eps.size} found)", false)
        }

        val se = "S%02dE%02d".format(nx.season ?: 0, nx.episode)
        // the page's own entry for that file has the nicer labels and where you stopped
        val page = pageQueue.firstOrNull { key(fileOf(it, base) ?: "") == key(nx.file) }
        val out = if (page != null) JSONObject(page.toString()) else JSONObject()
            .put("title", current.optString("title").ifEmpty { nx.label })
            .put("subtitle", episodeTitle(base, cookie, agent, nx)?.let { "$se · $it" } ?: se)
        out.put("file", nx.file)
        out.put("url", absolute(base, out.optString("url").ifEmpty { nx.file }))
        if (fromPage != null && page == null) Log.i(TAG, "next: library says ${nx.file}, the page's list said ${fromPage.optString("file").ifEmpty { fromPage.optString("url") }}")
        Log.i(TAG, "next: ${me.file} -> ${nx.file}")
        return Result(true, out, "next from the library: $se", false)
    }

    private fun pageNote(p: JSONObject?) = if (p != null) "; using the page's list instead" else ""

    // the HFS path of a file, the way the library names it
    private fun fileOf(o: JSONObject, base: String): String? {
        o.optString("file").takeIf { it.startsWith("/") }?.let { return it }
        val url = o.optString("url").ifEmpty { return null }
        if (url.startsWith("/")) return url.substringBefore('?')
        val u = Uri.parse(url)
        val b = Uri.parse(base)
        if (u.host != b.host) return null
        return u.encodedPath
    }

    private fun key(f: String) = Uri.decode(f)

    private fun load(base: String, cookie: String, agent: String): List<Entry> {
        catalog?.let { if (System.currentTimeMillis() - loadedAt < 10 * 60_000) return it }
        val j = JSONObject(get("$base/~/media-suite/catalog", cookie, agent))
        val items = j.optJSONArray("items") ?: throw Exception("the library answer has no items")
        val out = ArrayList<Entry>(items.length())
        for (n in 0 until items.length()) {
            val x = items.optJSONObject(n) ?: continue
            val file = x.optString("file")
            if (file.isEmpty()) continue
            fun int(k: String) = if (x.isNull(k)) null else x.optString(k).toDoubleOrNull()?.toInt()
            out += Entry(file, x.optString("name"), x.optString("dir"), x.optString("kind"), x.optString("label"),
                if (x.isNull("seriesId")) "" else x.optString("seriesId"), int("season"), int("episode"))
        }
        catalog = out
        byFile = out.associateBy { key(it.file) }
        loadedAt = System.currentTimeMillis()
        Log.i(TAG, "library: ${out.size} files")
        return out
    }

    // the episode's name, from the same place the page gets it; never holds anything up for long
    private fun episodeTitle(base: String, cookie: String, agent: String, e: Entry): String? {
        val titles = episodeTitles.getOrPut(e.seriesId) {
            runCatching {
                val arr = JSONObject(get("$base/~/media-suite/episodes?file=" + Uri.encode(e.file), cookie, agent)).optJSONArray("episodes")
                val m = HashMap<String, String>()
                if (arr != null) for (n in 0 until arr.length()) arr.optJSONObject(n)?.let { m["${it.optInt("season")}:${it.optInt("episode")}"] = it.optString("title") }
                m
            }.getOrDefault(emptyMap())
        }
        return titles["${e.season ?: 0}:${e.episode}"]?.takeIf { it.isNotBlank() }
    }

    private fun get(url: String, cookie: String, agent: String): String =
        (URL(url).openConnection() as HttpURLConnection).run {
            connectTimeout = 8000; readTimeout = 15000
            setRequestProperty("Cookie", cookie)
            setRequestProperty("User-Agent", agent)
            setRequestProperty("Accept", "application/json")
            try {
                val code = responseCode
                if (code != 200) {
                    val err = runCatching { errorStream?.bufferedReader()?.readText()?.let { JSONObject(it).optString("error") } }.getOrNull()
                    throw Exception("HTTP $code" + (err?.takeIf { it.isNotEmpty() }?.let { ": $it" } ?: ""))
                }
                inputStream.bufferedReader().readText()
            } finally { disconnect() }
        }

    companion object {
        const val TAG = "MediaSuite"

        fun absolute(base: String, url: String) = if (url.startsWith("/")) base + url else url

        // "Episode 2" before "Episode 10", like the plugin's numeric collator
        fun natural(a: String, b: String): Int {
            val ra = Regex("\\d+|\\D+").findAll(a.lowercase()).map { it.value }.toList()
            val rb = Regex("\\d+|\\D+").findAll(b.lowercase()).map { it.value }.toList()
            for (i in 0 until minOf(ra.size, rb.size)) {
                val x = ra[i]; val y = rb[i]
                val c = if (x[0].isDigit() && y[0].isDigit()) (x.toBigInteger().compareTo(y.toBigInteger())) else x.compareTo(y)
                if (c != 0) return c
            }
            return ra.size - rb.size
        }
    }
}
