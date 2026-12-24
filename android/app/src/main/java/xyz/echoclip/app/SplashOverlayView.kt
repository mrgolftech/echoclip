// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
package xyz.echoclip.app

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.LinearInterpolator
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.PI
import kotlin.math.sin

/**
 * Branded launch stage for EchoClip.
 * Renders an atmospheric acoustic-wave canvas, hero emblem, typographic lockup,
 * and organic equalizer bars synchronized to the app's persisted theme.
 */
class SplashOverlayView(
    context: Context,
    initialDark: Boolean,
) : FrameLayout(context) {

    private var isDarkTheme: Boolean = initialDark
    private val createdAtMs: Long = SystemClock.elapsedRealtime()
    private var dismissed: Boolean = false
    private var dismissScheduled: Boolean = false

    private val easeOutCubic = PathInterpolator(0.22f, 1f, 0.36f, 1f)

    private val ambientPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(1.15f)
    }
    private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    private var bottomInsetPx: Int = 0
    private var phase: Float = 0f
    private var loopAnimator: ValueAnimator? = null

    private val contentColumn: LinearLayout
    private val logoView: ImageView
    private val brandRow: LinearLayout
    private val titleView: TextView
    private val badgeView: TextView
    private val taglineView: TextView
    private val statusView: TextView

    private val delayedStatusRunnable = Runnable {
        if (!dismissed) {
            statusView.animate()
                .alpha(1f)
                .setDuration(320L)
                .setInterpolator(easeOutCubic)
                .start()
        }
    }

    init {
        setWillNotDraw(false)
        isClickable = true
        isFocusable = true

        contentColumn = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }

        logoView = ImageView(context).apply {
            setImageResource(R.drawable.ic_splash_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
            alpha = 1f
            scaleX = 0.96f
            scaleY = 0.96f
        }
        contentColumn.addView(
            logoView,
            LinearLayout.LayoutParams(dpInt(132f), dpInt(132f)).apply {
                bottomMargin = dpInt(6f)
            }
        )

        brandRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            alpha = 0f
            translationY = dp(14f)
        }

        titleView = TextView(context).apply {
            text = "EchoClip"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            letterSpacing = -0.025f
        }
        brandRow.addView(titleView)

        badgeView = TextView(context).apply {
            text = "STUDIO"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            letterSpacing = 0.14f
            setPadding(dpInt(7f), dpInt(2.5f), dpInt(7f), dpInt(2.5f))
        }
        brandRow.addView(
            badgeView,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                marginStart = dpInt(7f)
                topMargin = dpInt(1f)
            }
        )
        contentColumn.addView(
            brandRow,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )

        taglineView = TextView(context).apply {
            text = "视频精听 · 每一句都听懂"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.create("sans-serif", Typeface.NORMAL)
            letterSpacing = 0.11f
            alpha = 0f
            translationY = dp(10f)
        }
        contentColumn.addView(
            taglineView,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpInt(10f)
            }
        )

        addView(
            contentColumn,
            LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            ).apply {
                bottomMargin = dpInt(34f)
            }
        )

        statusView = TextView(context).apply {
            text = "正在进入精听工作室"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            letterSpacing = 0.08f
            alpha = 0f
        }
        addView(
            statusView,
            LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            ).apply {
                bottomMargin = dpInt(44f)
            }
        )

        applyTheme(initialDark)
        startEntranceAnimation()
        startAmbientLoop()
        postDelayed(delayedStatusRunnable, 750L)
    }

    fun updateBottomInset(bottomPx: Int) {
        if (bottomInsetPx == bottomPx) return
        bottomInsetPx = bottomPx
        val lp = statusView.layoutParams as? LayoutParams
        if (lp != null) {
            lp.bottomMargin = dpInt(36f) + bottomPx
            statusView.layoutParams = lp
        }
        invalidate()
    }

    fun applyTheme(isDark: Boolean) {
        isDarkTheme = isDark
        setBackgroundColor(if (isDark) Color.parseColor("#121215") else Color.parseColor("#FAF8F7"))
        titleView.setTextColor(if (isDark) Color.parseColor("#F4F3F6") else Color.parseColor("#141418"))
        taglineView.setTextColor(if (isDark) Color.parseColor("#94919C") else Color.parseColor("#6A6770"))
        statusView.setTextColor(if (isDark) Color.parseColor("#6D6A75") else Color.parseColor("#949099"))

        badgeView.setTextColor(if (isDark) Color.parseColor("#F07882") else Color.parseColor("#CA3B49"))
        badgeView.background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(6f)
            setColor(if (isDark) Color.parseColor("#24DE5B66") else Color.parseColor("#14CA3B49"))
            setStroke(dpInt(0.8f).coerceAtLeast(1), if (isDark) Color.parseColor("#3DDE5B66") else Color.parseColor("#29CA3B49"))
        }
        invalidate()
    }

    private fun startEntranceAnimation() {
        logoView.animate()
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(380L)
            .setInterpolator(easeOutCubic)
            .start()

        brandRow.animate()
            .alpha(1f)
            .translationY(0f)
            .setStartDelay(90L)
            .setDuration(380L)
            .setInterpolator(easeOutCubic)
            .start()

        taglineView.animate()
            .alpha(1f)
            .translationY(0f)
            .setStartDelay(170L)
            .setDuration(360L)
            .setInterpolator(easeOutCubic)
            .start()
    }

    private fun startAmbientLoop() {
        loopAnimator?.cancel()
        loopAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 2600L
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener { anim ->
                phase = anim.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val cx = w * 0.5f
        val logoCy = if (logoView.height > 0) {
            contentColumn.top + logoView.top + logoView.height * 0.5f
        } else {
            h * 0.43f
        }

        val accentRgb = if (isDarkTheme) Color.rgb(222, 91, 102) else Color.rgb(202, 59, 73)
        val breath = (0.5f + 0.5f * sin(phase * 2.0 * PI)).toFloat()

        // 1. Soft atmospheric radial aura centered behind the emblem
        val auraRadius = dp(150f) + dp(18f) * breath
        val auraCenterAlpha = if (isDarkTheme) (36 + (12 * breath).toInt()) else (20 + (8 * breath).toInt())
        val auraMidAlpha = if (isDarkTheme) (14 + (5 * breath).toInt()) else (7 + (3 * breath).toInt())
        ambientPaint.shader = RadialGradient(
            cx, logoCy, auraRadius,
            intArrayOf(
                withAlpha(accentRgb, auraCenterAlpha),
                withAlpha(accentRgb, auraMidAlpha),
                withAlpha(accentRgb, 0)
            ),
            floatArrayOf(0f, 0.52f, 1f),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, logoCy, auraRadius, ambientPaint)

        // 2. Three staggered concentric acoustic ripple rings
        val minRingR = dp(34f)
        val maxRingR = dp(122f)
        val maxRingAlpha = if (isDarkTheme) 62 else 44
        for (i in 0 until 3) {
            val p = (phase + i / 3f) % 1f
            val easedP = 1f - (1f - p) * (1f - p)
            val radius = minRingR + (maxRingR - minRingR) * easedP
            val fade = sin(p * PI).toFloat() * (1f - p * 0.55f)
            val alpha = (maxRingAlpha * fade).toInt().coerceIn(0, 255)
            if (alpha > 1) {
                ringPaint.color = withAlpha(accentRgb, alpha)
                canvas.drawCircle(cx, logoCy, radius, ringPaint)
            }
        }

        // 3. Organic 5-bar acoustic equalizer near the bottom
        val eqCenterY = h - dp(72f) - bottomInsetPx
        val barWidth = dp(3.2f)
        val barGap = dp(5.2f)
        val barCount = 5
        val totalW = barCount * barWidth + (barCount - 1) * barGap
        val startX = cx - totalW * 0.5f
        val baseAlphas = intArrayOf(130, 185, 230, 185, 130)
        val maxHeights = floatArrayOf(12f, 18f, 22f, 17f, 11f)
        val minHeight = dp(5f)

        for (i in 0 until barCount) {
            val wave = 0.5f + 0.5f * sin((phase * 4.0 * PI) + i * 0.95).toFloat()
            val barH = minHeight + (dp(maxHeights[i]) - minHeight) * wave
            val left = startX + i * (barWidth + barGap)
            val top = eqCenterY - barH * 0.5f
            barPaint.color = withAlpha(accentRgb, baseAlphas[i])
            canvas.drawRoundRect(left, top, left + barWidth, top + barH, barWidth * 0.5f, barWidth * 0.5f, barPaint)
        }
    }

    fun dismiss(immediate: Boolean = false, onEnd: (() -> Unit)? = null) {
        if (dismissed || dismissScheduled) return
        dismissScheduled = true
        removeCallbacks(delayedStatusRunnable)

        val elapsed = SystemClock.elapsedRealtime() - createdAtMs
        val minHoldMs = if (immediate) 0L else 520L
        val waitMs = (minHoldMs - elapsed).coerceAtLeast(0L)

        postDelayed({
            if (dismissed) return@postDelayed
            dismissed = true
            val exitDuration = if (immediate) 160L else 320L
            contentColumn.animate()
                .alpha(0f)
                .scaleX(1.045f)
                .scaleY(1.045f)
                .setDuration(exitDuration)
                .setInterpolator(easeOutCubic)
                .start()
            animate()
                .alpha(0f)
                .setDuration(exitDuration)
                .setInterpolator(easeOutCubic)
                .setListener(object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        stopAnimations()
                        (parent as? ViewGroup)?.removeView(this@SplashOverlayView)
                        onEnd?.invoke()
                    }
                })
                .start()
        }, waitMs)
    }

    private fun stopAnimations() {
        removeCallbacks(delayedStatusRunnable)
        loopAnimator?.cancel()
        loopAnimator = null
    }

    override fun onDetachedFromWindow() {
        stopAnimations()
        super.onDetachedFromWindow()
    }

    private fun withAlpha(rgb: Int, alpha: Int): Int {
        return Color.argb(alpha.coerceIn(0, 255), Color.red(rgb), Color.green(rgb), Color.blue(rgb))
    }

    private fun dp(value: Float): Float = value * resources.displayMetrics.density
    private fun dpInt(value: Float): Int = (value * resources.displayMetrics.density + 0.5f).toInt()
}
