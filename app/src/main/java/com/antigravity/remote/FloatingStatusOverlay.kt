package com.antigravity.remote

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

enum class AgentUiState {
    IDLE, WORKING, APPROVAL, COMPLETED
}

/**
 * App 外桌面悬浮状态胶囊（SYSTEM_ALERT_WINDOW）：
 * - 切后台后按需浮现，实时显示任务耗时、待审批强提醒或刚完成状态
 * - 支持自由拖拽并自动吸附左右边缘记忆高度，单击直达 App，点 × 临时收起本次周期
 * - 回到 App 前台自动隐藏，不与内置悬浮球重叠
 */
class FloatingStatusOverlay(private val context: Context) {

    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val prefs = AppPrefs(context)
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

    private var capsuleView: LinearLayout? = null
    private var dotView: View? = null
    private var labelView: TextView? = null
    private var closeView: TextView? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var isShowing: Boolean = false

    private var currentState: AgentUiState = AgentUiState.IDLE
    private var currentStartedAtMs: Long = 0L
    private var dismissedForCurrentCycle: Boolean = false
    private var lastAppliedThemeId: String = ""
    private var pulseAnimator: ObjectAnimator? = null

    private val tickerRunnable = object : Runnable {
        override fun run() {
            if (!isShowing || currentState != AgentUiState.WORKING) return
            updateWorkingLabel()
            mainHandler.postDelayed(this, 1000L)
        }
    }

    private val autoHideCompletedRunnable = Runnable {
        if (currentState == AgentUiState.COMPLETED) {
            hide()
        }
    }

    private fun dp(v: Float): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        v,
        context.resources.displayMetrics
    ).toInt()

    private fun dpF(v: Float): Float = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        v,
        context.resources.displayMetrics
    )

    private fun makeCircleDrawable(color: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(color)
    }

    private fun makeCapsuleDrawable(fillColor: Int, strokeColor: Int): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dpF(17f)
            setColor(fillColor)
            setStroke(dp(1f).coerceAtLeast(1), strokeColor)
        }

    fun update(
        state: AgentUiState,
        startedAtMs: Long,
        isAppForeground: Boolean,
        enabled: Boolean
    ) {
        mainHandler.post {
            val prevState = currentState
            // 进入新一轮执行或出现新的待审批时，自动解除上一次的临时收起
            if ((state == AgentUiState.WORKING && prevState != AgentUiState.WORKING) ||
                (state == AgentUiState.APPROVAL && prevState != AgentUiState.APPROVAL)
            ) {
                dismissedForCurrentCycle = false
            }
            if (state == AgentUiState.IDLE) {
                dismissedForCurrentCycle = false
            }

            currentState = state
            currentStartedAtMs = if (startedAtMs > 0L) startedAtMs else System.currentTimeMillis()

            if (!enabled || isAppForeground || state == AgentUiState.IDLE || dismissedForCurrentCycle) {
                hideInternal()
                return@post
            }

            if (!Settings.canDrawOverlays(context)) {
                hideInternal()
                return@post
            }

            showOrUpdateInternal()

            mainHandler.removeCallbacks(autoHideCompletedRunnable)
            if (state == AgentUiState.COMPLETED) {
                mainHandler.postDelayed(autoHideCompletedRunnable, COMPLETED_AUTO_HIDE_MS)
            }
        }
    }

    fun refreshTheme() {
        mainHandler.post {
            if (isShowing) {
                applyAppearance()
            }
        }
    }

    fun hide() {
        mainHandler.post { hideInternal() }
    }

    fun destroy() {
        mainHandler.post {
            mainHandler.removeCallbacksAndMessages(null)
            hideInternal()
        }
    }

    private fun showOrUpdateInternal() {
        ensureViewCreated()
        applyAppearance()
        val view = capsuleView ?: return
        val params = layoutParams ?: return

        if (!isShowing) {
            positionParamsByPrefs(params, view)
            try {
                windowManager.addView(view, params)
                isShowing = true
                // 首次渲染完成后按真实宽度重新吸附边缘，避免右边缘越界
                view.post {
                    if (isShowing) {
                        snapParamsToEdge(params, view, prefs.overlayDockLeft)
                    }
                }
            } catch (_: Exception) {
                isShowing = false
                return
            }
        } else {
            try {
                windowManager.updateViewLayout(view, params)
            } catch (_: Exception) {
            }
        }

        mainHandler.removeCallbacks(tickerRunnable)
        if (currentState == AgentUiState.WORKING) {
            updateWorkingLabel()
            mainHandler.postDelayed(tickerRunnable, 1000L)
        }
    }

    private fun hideInternal() {
        mainHandler.removeCallbacks(tickerRunnable)
        mainHandler.removeCallbacks(autoHideCompletedRunnable)
        stopPulse()
        val view = capsuleView
        if (isShowing && view != null) {
            try {
                windowManager.removeViewImmediate(view)
            } catch (_: Exception) {
                try {
                    windowManager.removeView(view)
                } catch (_: Exception) {
                }
            }
        }
        isShowing = false
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun ensureViewCreated() {
        if (capsuleView != null) return

        val container = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(34f)
            elevation = dpF(6f)
            setPadding(dp(11f), dp(0f), dp(6f), dp(0f))
        }

        val dot = View(context).apply {
            layoutParams = LinearLayout.LayoutParams(dp(8f), dp(8f)).apply {
                marginEnd = dp(7f)
            }
        }

        val label = TextView(context).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dp(4f)
            }
        }

        val closeBtn = TextView(context).apply {
            text = "×"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            layoutParams = LinearLayout.LayoutParams(dp(24f), dp(28f))
            setOnClickListener {
                dismissedForCurrentCycle = true
                hideInternal()
            }
        }

        container.addView(dot)
        container.addView(label)
        container.addView(closeBtn)

        var downRawX = 0f
        var downRawY = 0f
        var startX = 0
        var startY = 0
        var dragging = false

        container.setOnTouchListener { v, event ->
            val lp = layoutParams ?: return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = lp.x
                    startY = lp.y
                    dragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                        dragging = true
                    }
                    if (dragging) {
                        val dm = context.resources.displayMetrics
                        val w = v.width.takeIf { it > 0 } ?: dp(148f)
                        val h = v.height.takeIf { it > 0 } ?: dp(34f)
                        lp.x = (startX + dx.toInt()).coerceIn(0, (dm.widthPixels - w).coerceAtLeast(0))
                        lp.y = (startY + dy.toInt()).coerceIn(dp(28f), (dm.heightPixels - h - dp(40f)).coerceAtLeast(dp(28f)))
                        try {
                            windowManager.updateViewLayout(v, lp)
                        } catch (_: Exception) {
                        }
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (dragging) {
                        val dm = context.resources.displayMetrics
                        val w = v.width.takeIf { it > 0 } ?: dp(148f)
                        val dockLeft = (lp.x + w / 2) < (dm.widthPixels / 2)
                        prefs.overlayDockLeft = dockLeft
                        prefs.overlayYRatio = (lp.y.toFloat() / dm.heightPixels.coerceAtLeast(1)).coerceIn(0.08f, 0.85f)
                        snapParamsToEdge(lp, v, dockLeft)
                    } else if (event.actionMasked == MotionEvent.ACTION_UP) {
                        openMainApp()
                    }
                    dragging = false
                    true
                }
                else -> false
            }
        }

        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            dp(34f),
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
        }

        capsuleView = container
        dotView = dot
        labelView = label
        closeView = closeBtn
        layoutParams = lp
    }

    private fun positionParamsByPrefs(params: WindowManager.LayoutParams, view: View) {
        val dm = context.resources.displayMetrics
        val margin = dp(8f)
        val estimatedW = view.width.takeIf { it > 0 } ?: dp(156f)
        params.x = if (prefs.overlayDockLeft) margin else (dm.widthPixels - estimatedW - margin).coerceAtLeast(margin)
        params.y = (dm.heightPixels * prefs.overlayYRatio).toInt()
            .coerceIn(dp(36f), (dm.heightPixels - dp(80f)).coerceAtLeast(dp(36f)))
    }

    private fun snapParamsToEdge(params: WindowManager.LayoutParams, view: View, dockLeft: Boolean) {
        val dm = context.resources.displayMetrics
        val margin = dp(8f)
        val w = view.width.takeIf { it > 0 } ?: dp(156f)
        params.x = if (dockLeft) margin else (dm.widthPixels - w - margin).coerceAtLeast(margin)
        params.y = params.y.coerceIn(dp(36f), (dm.heightPixels - dp(80f)).coerceAtLeast(dp(36f)))
        try {
            windowManager.updateViewLayout(view, params)
        } catch (_: Exception) {
        }
    }

    private fun applyAppearance() {
        val container = capsuleView ?: return
        val dot = dotView ?: return
        val label = labelView ?: return
        val closeBtn = closeView ?: return

        val themeId = prefs.themeId
        lastAppliedThemeId = themeId
        val p = AppThemeManager.resolve(context, themeId)

        val (dotColor, strokeColor, shouldPulse) = when (currentState) {
            AgentUiState.WORKING -> Triple(p.accent, p.sheetStroke, true)
            AgentUiState.APPROVAL -> Triple(COLOR_AMBER, COLOR_AMBER, true)
            AgentUiState.COMPLETED -> Triple(COLOR_GREEN, p.sheetStroke, false)
            AgentUiState.IDLE -> Triple(p.textSecondary, p.sheetStroke, false)
        }

        container.background = makeCapsuleDrawable(p.sheetGlassBg, strokeColor)
        dot.background = makeCircleDrawable(dotColor)
        label.setTextColor(p.textPrimary)
        closeBtn.setTextColor(p.textSecondary)

        when (currentState) {
            AgentUiState.WORKING -> updateWorkingLabel()
            AgentUiState.APPROVAL -> label.text = "待审批 · 点我处理"
            AgentUiState.COMPLETED -> label.text = "已完成 · 点我查看"
            AgentUiState.IDLE -> label.text = "反重力 · 待命"
        }

        if (shouldPulse) {
            startPulse(dot)
        } else {
            stopPulse()
        }
    }

    private fun updateWorkingLabel() {
        val label = labelView ?: return
        val elapsedSec = ((System.currentTimeMillis() - currentStartedAtMs).coerceAtLeast(0L)) / 1000L
        val mins = elapsedSec / 60L
        val secs = elapsedSec % 60L
        label.text = String.format("执行中 %02d:%02d", mins, secs)
    }

    private fun startPulse(target: View) {
        if (pulseAnimator?.isRunning == true) return
        stopPulse()
        pulseAnimator = ObjectAnimator.ofFloat(target, View.ALPHA, 1f, 0.35f).apply {
            duration = if (currentState == AgentUiState.APPROVAL) 650L else 950L
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            start()
        }
    }

    private fun stopPulse() {
        pulseAnimator?.cancel()
        pulseAnimator = null
        dotView?.alpha = 1f
    }

    private fun openMainApp() {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            action = MainActivity.ACTION_OPEN_FROM_ALERT
        }
        try {
            context.startActivity(intent)
        } catch (_: Exception) {
        }
    }

    companion object {
        private val COLOR_AMBER = Color.parseColor("#F59E0B")
        private val COLOR_GREEN = Color.parseColor("#22C55E")
        private const val COMPLETED_AUTO_HIDE_MS = 20_000L
    }
}
