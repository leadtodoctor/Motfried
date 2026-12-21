package com.motfried.sales

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * The small card over the call screen (CallerId): the lead's name and whose it is, while the call rings and goes on.
 * Needs the rep's "display over other apps" switch («تجهيز الهاتف»). It takes no keys and no touches outside itself,
 * so the call screen works as usual; a tap opens the lead, × or a drag up hides it, and the end of the call removes it.
 * Plain views and no service: nothing runs between calls.
 */
object CallerOverlay {
    private val main = Handler(Looper.getMainLooper())
    private var shown: View? = null

    fun allowed(context: Context): Boolean = Settings.canDrawOverlays(context)

    fun show(context: Context, title: String, detail: String, leadId: Long) {
        val app = context.applicationContext
        if (!allowed(app)) return
        main.post {
            try {
                remove(app)
                val wm = app.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                val view = card(app, title, detail, leadId)
                val params = WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED,
                    PixelFormat.TRANSLUCENT,
                ).apply {
                    gravity = Gravity.TOP
                    y = dp(app, 90)
                }
                wm.addView(view, params)
                shown = view
            } catch (e: Exception) {
                // a phone that refuses the window: the notification still names the caller
            }
        }
    }

    fun hide(context: Context) {
        val app = context.applicationContext
        main.post { remove(app) }
    }

    private fun remove(app: Context) {
        val v = shown ?: return
        shown = null
        try {
            (app.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(v)
        } catch (e: Exception) {
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun card(app: Context, title: String, detail: String, leadId: Long): View {
        val box = LinearLayout(app).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(app, 16), dp(app, 12), dp(app, 12), dp(app, 12))
            background = GradientDrawable().apply {
                cornerRadius = dp(app, 18).toFloat()
                setColor(0xF2132A3A.toInt())
            }
            elevation = dp(app, 8).toFloat()
        }
        val texts = LinearLayout(app).apply { orientation = LinearLayout.VERTICAL }
        texts.addView(TextView(app).apply {
            text = title
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(0xFFFFFFFF.toInt())
            maxLines = 1
            textDirection = View.TEXT_DIRECTION_RTL
        })
        if (detail.isNotBlank()) texts.addView(TextView(app).apply {
            text = detail
            textSize = 13f
            setTextColor(0xFFB8D4E3.toInt())
            maxLines = 3
            textDirection = View.TEXT_DIRECTION_RTL
        })
        box.addView(texts, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        box.addView(TextView(app).apply {
            text = "×"
            textSize = 22f
            setTextColor(0xFFB8D4E3.toInt())
            setPadding(dp(app, 12), 0, dp(app, 4), 0)
            contentDescription = "إخفاء"
            setOnClickListener { remove(app) }
        })
        // a tap opens the lead; a drag up hides the card
        var downY = 0f
        box.setOnTouchListener { _, ev ->
            when (ev.action) {
                MotionEvent.ACTION_DOWN -> downY = ev.rawY
                MotionEvent.ACTION_UP -> {
                    val moved = ev.rawY - downY
                    if (moved < -dp(app, 30)) remove(app)
                    else if (abs(moved) < dp(app, 10)) {
                        remove(app)
                        open(app, leadId)
                    }
                }
            }
            true
        }
        return FrameWrap(app, box)
    }

    private fun open(app: Context, leadId: Long) {
        try {
            val launch = Intent(app, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            if (leadId > 0) launch.putExtra(MainActivity.EXTRA_LEAD, leadId)
            app.startActivity(launch)
        } catch (e: Exception) {
        }
    }

    /** The card with a margin on both sides. */
    private class FrameWrap(app: Context, child: View) : LinearLayout(app) {
        init {
            setPadding(dp(app, 12), 0, dp(app, 12), 0)
            addView(child, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        }
    }

    private fun dp(app: Context, v: Int): Int = (v * app.resources.displayMetrics.density).toInt()
}
