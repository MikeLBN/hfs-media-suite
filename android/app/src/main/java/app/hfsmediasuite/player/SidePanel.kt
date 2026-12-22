package app.hfsmediasuite.player

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ScrollView
import android.widget.TextView

/**
 * A settings page. In the player it docks on the right, so the picture (and its subtitles) stays in view;
 * outside it (the settings screen) it fills the screen.
 */
abstract class SidePanel(protected val a: Activity, private val closed: () -> Unit) {
    protected fun dp(v: Number) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), a.resources.displayMetrics).toInt()
    protected val cText = a.getColor(R.color.text)
    protected val cMuted = a.getColor(R.color.muted)
    protected val cFaint = a.getColor(R.color.faint)
    protected val light: Typeface = Typeface.create("sans-serif-light", Typeface.NORMAL)
    protected val list = LinearLayout(a).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(10), dp(10), dp(10), dp(18)) }
    protected val scroll = ScrollView(a).apply { addView(list); isVerticalScrollBarEnabled = false }
    protected val popup = PopupWindow(a)
    private var host: ViewGroup? = null

    /** Set on a page opened from the settings page: a way back to it at the top. */
    var back: (() -> Unit)? = null

    protected abstract fun build()
    protected open fun onClosed() {}

    fun show(over: View) {
        build()
        scroll.background = GradientDrawable().apply {
            setColor(Color.parseColor("#F02A2E3A"))
            val r = dp(16).toFloat()
            cornerRadii = floatArrayOf(r, r, 0f, 0f, 0f, 0f, r, r)
        }
        popup.contentView = scroll
        popup.width = minOf(dp(360), (a.resources.displayMetrics.widthPixels * 0.55).toInt())
        popup.height = ViewGroup.LayoutParams.MATCH_PARENT
        popup.isFocusable = true
        popup.setBackgroundDrawable(null)
        popup.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        popup.elevation = dp(8).toFloat()
        popup.setOnDismissListener { onClosed(); closed() }
        popup.showAtLocation(over, Gravity.TOP or Gravity.END, 0, 0)
    }

    /** Fills a screen instead (the settings screen outside the player). */
    fun showIn(box: ViewGroup) {
        host = box
        build()
        box.removeAllViews()
        box.addView(scroll, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    fun dismiss() {
        val h = host
        if (h != null) { host = null; h.removeView(scroll); onClosed(); closed() }
        else if (popup.isShowing) popup.dismiss()
    }

    // the page you came from takes this one's place
    private fun goBack() { val b = back; if (b != null) b() else dismiss() }

    /** Rebuild after a font was added (keeps the scroll position). */
    fun refresh() {
        val y = scroll.scrollY
        build()
        scroll.post { scroll.scrollTo(0, y) }
    }

    protected fun header(title: String) {
        list.addView(hrow().apply {
            if (back != null) addView(chip("‹") { goBack() })
            addView(label(title, 17f, cText), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(chip("done") { dismiss() })
        })
    }

    /* ---------- rows ---------- */
    protected fun hrow() = LinearLayout(a).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(10), dp(4), dp(6), dp(4))
        minimumHeight = dp(44)
    }

    protected fun label(t: String, size: Float = 15f, color: Int = cMuted) = TextView(a).apply {
        text = t; textSize = size; setTextColor(color); typeface = light
    }

    protected fun section(t: String) {
        list.addView(label(t, 12f, cFaint).apply { setPadding(dp(10), dp(16), dp(10), dp(2)) })
    }

    protected fun hint(t: String) {
        list.addView(label(t, 12f, cFaint).apply { setPadding(dp(10), 0, dp(10), dp(6)) })
    }

    protected fun chip(t: String, act: () -> Unit) = TextView(a).apply {
        text = t; textSize = 14f; setTextColor(cText); typeface = light
        setPadding(dp(14), dp(8), dp(14), dp(8))
        setBackgroundResource(R.drawable.row)
        isFocusable = true
        setOnClickListener { act() }
    }

    /** A line you tap: a label, and the current value on the right when there is one. */
    protected fun line(t: String, value: (() -> String)? = null, act: () -> Unit) {
        val row = hrow()
        row.addView(label(t, 15f, cText), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val v = value?.let { label(it(), 15f, cMuted).also { tv -> row.addView(tv) } }
        row.setBackgroundResource(R.drawable.row)
        row.isFocusable = true
        row.setOnClickListener { act(); if (v != null && value != null) v.text = value() }
        list.addView(row)
    }
}
