package com.antigravity.remote

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.provider.Settings
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import com.antigravity.remote.databinding.DialogControlSheetBinding
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder

/**
 * 全新毛玻璃分组全功能控制台（借鉴 dsh-Go 视觉与交互规范）：
 * - 动态毛玻璃圆角底板（Android 12+ 启用窗口微模糊）
 * - 4 套克制主题（雾蓝 / 纯黑 / 浅纸 / 壁纸动态取色）+ 3 档阅读字号实时切换
 * - 统一按压轻缩（0.97）触感与极简中文文案
 */
class ControlSheetDialog(
    private val context: Context,
    private val currentUrl: String,
    private val statusBadgeText: String,
    private val prefs: AppPrefs,
    private val callbacks: Callbacks
) {
    interface Callbacks {
        fun onBack()
        fun onRefresh()
        fun onGoHome()
        fun onLoadCustomUrl(url: String)
        fun onVoiceInput()
        fun onThemeChanged(themeId: String)
        fun onFontScaleChanged(fontScaleMode: String)
        fun onZhCnToggled(enabled: Boolean)
        fun onKeepAliveToggled(enabled: Boolean)
        fun onAlertModeChanged(mode: String)
        fun onOverlayCapsuleToggled(enabled: Boolean): Boolean
        fun onTestTaskAlert()
        fun onRequestBatteryWhitelist()
        fun onUpdateDict()
        fun onCheckUpdate()
        fun onDesktopModeToggled(enabled: Boolean)
        fun onKeepScreenOnToggled(enabled: Boolean)
        fun onFabAutoDockToggled(enabled: Boolean)
        fun onToggleFabVisibility()
        fun onClearDataAndRelogin()
        fun onSheetDismissed()
    }

    private fun dp(v: Float): Float = v * context.resources.displayMetrics.density

    private fun isAnimationsEnabled(): Boolean {
        return try {
            Settings.Global.getFloat(
                context.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1f
            ) > 0f
        } catch (_: Exception) {
            true
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun bindPressable(view: View, onClick: () -> Unit) {
        val animate = isAnimationsEnabled()
        view.setOnTouchListener { v, event ->
            if (animate) {
                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        v.animate().scaleX(0.965f).scaleY(0.965f).setDuration(90).start()
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        v.animate().scaleX(1f).scaleY(1f).setDuration(140).start()
                    }
                }
            }
            false
        }
        view.setOnClickListener { onClick() }
    }

    private fun makeRoundedBg(
        fillColor: Int,
        strokeColor: Int = Color.TRANSPARENT,
        radiusDp: Float = 14f,
        strokeWidthDp: Float = 1f,
        topOnly: Boolean = false
    ): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fillColor)
            val r = dp(radiusDp)
            if (topOnly) {
                cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
            } else {
                cornerRadius = r
            }
            if (strokeColor != Color.TRANSPARENT) {
                setStroke(dp(strokeWidthDp).toInt().coerceAtLeast(1), strokeColor)
            }
        }
    }

    fun show() {
        val dialog = BottomSheetDialog(context, R.style.Theme_AntigravityRemote_BottomSheet)
        val binding = DialogControlSheetBinding.inflate(LayoutInflater.from(context))
        dialog.setContentView(binding.root)

        dialog.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        dialog.behavior.skipCollapsed = true

        // 当面板内容已向下滚动（未在顶部）时，本次向下滑手势仅用于滚回顶部并稳稳刹停，
        // 绝不因惯性或继续下滑把整个控制台顺手关闭；松手后再从顶部下拉即可正常关闭。
        var lockDragForGesture = false
        @Suppress("ClickableViewAccessibility")
        binding.sheetRootScroll.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    lockDragForGesture = v.canScrollVertically(-1)
                    dialog.behavior.isDraggable = !lockDragForGesture
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (lockDragForGesture) {
                        lockDragForGesture = false
                        v.post { dialog.behavior.isDraggable = true }
                    }
                }
            }
            false
        }

        // Android 12+ 开启窗口背景微模糊，强化毛玻璃层次
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            dialog.window?.apply {
                addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
                attributes = attributes.apply {
                    blurBehindRadius = 28
                }
            }
        }

        binding.tvCurrentUrl.text = currentUrl
        binding.tvKernelBadge.text = statusBadgeText

        if (!AppThemeManager.supportsWallpaperColor()) {
            binding.pillThemeWallpaper.visibility = View.GONE
        }

        // 实时渲染当前主题配色到整个控制台
        fun applyPaletteToSheet() {
            val p = AppThemeManager.resolve(context, prefs.themeId)

            binding.sheetContainer.background = makeRoundedBg(
                fillColor = p.sheetGlassBg,
                strokeColor = p.sheetStroke,
                radiusDp = 24f,
                topOnly = true
            )
            binding.tvSheetTitle.setTextColor(p.textPrimary)
            binding.tvKernelBadge.setTextColor(p.accent)
            binding.tvKernelBadge.background = makeRoundedBg(p.pillBg, p.cardStroke, radiusDp = 99f)

            binding.cardUrlBar.background = makeRoundedBg(p.cardBg, p.cardStroke, radiusDp = 12f)
            binding.tvCurrentUrl.setTextColor(p.textSecondary)
            binding.tvCopyHint.setTextColor(p.accent)

            listOf(binding.btnBack, binding.btnRefresh, binding.btnHome, binding.btnOpenLink).forEach { btn ->
                btn.background = makeRoundedBg(p.cardBg, p.cardStroke, radiusDp = 12f)
                btn.setTextColor(p.textPrimary)
            }
            binding.btnVoiceInput.background = makeRoundedBg(p.pillSelectedBg, p.accent, radiusDp = 12f)
            binding.btnVoiceInput.setTextColor(p.accent)

            listOf(binding.tvGroupAppearance, binding.tvGroupSwitches, binding.tvGroupTools).forEach {
                it.setTextColor(p.textSecondary)
            }
            binding.tvLabelTheme.setTextColor(p.textPrimary)
            binding.tvLabelFont.setTextColor(p.textPrimary)
            binding.tvLabelAlertMode.setTextColor(p.textPrimary)

            binding.cardAppearance.background = makeRoundedBg(p.cardBg, p.cardStroke, radiusDp = 16f)
            binding.cardSwitches.background = makeRoundedBg(p.cardBg, p.cardStroke, radiusDp = 16f)
            binding.segmentTheme.background = makeRoundedBg(p.pillBg, p.cardStroke, radiusDp = 11f)
            binding.segmentFont.background = makeRoundedBg(p.pillBg, p.cardStroke, radiusDp = 11f)
            binding.segmentAlertMode.background = makeRoundedBg(p.pillBg, p.cardStroke, radiusDp = 11f)

            val themePills = mapOf(
                AppThemeManager.THEME_DSH_MIST to binding.pillThemeMist,
                AppThemeManager.THEME_AMOLED to binding.pillThemeAmoled,
                AppThemeManager.THEME_LIGHT to binding.pillThemeLight,
                AppThemeManager.THEME_WALLPAPER to binding.pillThemeWallpaper
            )
            themePills.forEach { (id, view) ->
                styleSegmentPill(view, prefs.themeId == id, p)
            }

            val fontPills = mapOf(
                AppThemeManager.FONT_COMPACT to binding.pillFontCompact,
                AppThemeManager.FONT_STANDARD to binding.pillFontStandard,
                AppThemeManager.FONT_COMFORTABLE to binding.pillFontComfortable
            )
            fontPills.forEach { (id, view) ->
                styleSegmentPill(view, prefs.fontScaleMode == id, p)
            }

            val alertPills = mapOf(
                AppPrefs.ALERT_MODE_OFF to binding.pillAlertOff,
                AppPrefs.ALERT_MODE_APPROVAL_ONLY to binding.pillAlertApproval,
                AppPrefs.ALERT_MODE_ALL to binding.pillAlertAll
            )
            alertPills.forEach { (mode, view) ->
                styleSegmentPill(view, prefs.alertMode == mode, p)
            }

            val switchTrack = ColorStateList(
                arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                intArrayOf(p.accent, p.pillBg)
            )
            val switchThumb = ColorStateList(
                arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                intArrayOf(p.onAccent, p.textSecondary)
            )
            listOf(
                binding.switchZhCn,
                binding.switchKeepAlive,
                binding.switchOverlayCapsule,
                binding.switchDesktopMode,
                binding.switchKeepScreenOn,
                binding.switchFabAutoDock
            ).forEach { sw ->
                sw.setTextColor(p.textPrimary)
                sw.trackTintList = switchTrack
                sw.thumbTintList = switchThumb
            }

            listOf(binding.div1, binding.div2, binding.div3, binding.divOverlay, binding.div4, binding.div5).forEach {
                it.setBackgroundColor(p.divider)
            }

            binding.btnUpdateDict.background = makeRoundedBg(p.cardBg, p.cardStroke, radiusDp = 12f)
            binding.btnUpdateDict.setTextColor(p.accent)

            binding.btnCheckUpdate.background = makeRoundedBg(p.pillSelectedBg, p.accent, radiusDp = 12f)
            binding.btnCheckUpdate.setTextColor(p.textPrimary)

            binding.btnTestAlert.background = makeRoundedBg(p.cardBg, p.cardStroke, radiusDp = 12f)
            binding.btnTestAlert.setTextColor(p.textPrimary)

            binding.btnBatteryOptimize.background = makeRoundedBg(p.cardBg, p.cardStroke, radiusDp = 12f)
            binding.btnBatteryOptimize.setTextColor(p.textPrimary)

            binding.btnHideFab.setTextColor(p.textSecondary)
            binding.tvFooterDot.setTextColor(p.textSecondary)
        }

        applyPaletteToSheet()

        // 初始化开关状态
        binding.switchZhCn.isChecked = prefs.zhCnEnabled
        binding.switchKeepAlive.isChecked = prefs.keepAliveEnabled
        binding.switchOverlayCapsule.isChecked = prefs.overlayCapsuleEnabled
        binding.switchDesktopMode.isChecked = prefs.desktopMode
        binding.switchKeepScreenOn.isChecked = prefs.keepScreenOn
        binding.switchFabAutoDock.isChecked = prefs.fabAutoEdgeDock
        binding.btnHideFab.text = if (prefs.fabHidden) "显示悬浮球" else "隐藏悬浮球"

        // 绑定交互
        bindPressable(binding.cardUrlBar) {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Antigravity URL", currentUrl))
            Toast.makeText(context, "已复制链接", Toast.LENGTH_SHORT).show()
            dialog.dismiss()
        }

        bindPressable(binding.btnBack) {
            dialog.dismiss()
            callbacks.onBack()
        }
        bindPressable(binding.btnRefresh) {
            dialog.dismiss()
            callbacks.onRefresh()
        }
        bindPressable(binding.btnHome) {
            dialog.dismiss()
            callbacks.onGoHome()
        }
        bindPressable(binding.btnOpenLink) {
            dialog.dismiss()
            showOpenLinkDialog()
        }
        bindPressable(binding.btnVoiceInput) {
            dialog.dismiss()
            binding.root.postDelayed({ callbacks.onVoiceInput() }, 120L)
        }

        fun selectTheme(themeId: String) {
            if (prefs.themeId == themeId) return
            prefs.themeId = themeId
            applyPaletteToSheet()
            callbacks.onThemeChanged(themeId)
        }
        bindPressable(binding.pillThemeMist) { selectTheme(AppThemeManager.THEME_DSH_MIST) }
        bindPressable(binding.pillThemeAmoled) { selectTheme(AppThemeManager.THEME_AMOLED) }
        bindPressable(binding.pillThemeLight) { selectTheme(AppThemeManager.THEME_LIGHT) }
        bindPressable(binding.pillThemeWallpaper) { selectTheme(AppThemeManager.THEME_WALLPAPER) }

        fun selectFont(mode: String) {
            if (prefs.fontScaleMode == mode) return
            prefs.fontScaleMode = mode
            applyPaletteToSheet()
            callbacks.onFontScaleChanged(mode)
        }
        bindPressable(binding.pillFontCompact) { selectFont(AppThemeManager.FONT_COMPACT) }
        bindPressable(binding.pillFontStandard) { selectFont(AppThemeManager.FONT_STANDARD) }
        bindPressable(binding.pillFontComfortable) { selectFont(AppThemeManager.FONT_COMFORTABLE) }

        fun selectAlertMode(mode: String) {
            if (prefs.alertMode == mode) return
            prefs.alertMode = mode
            applyPaletteToSheet()
            callbacks.onAlertModeChanged(mode)
        }
        bindPressable(binding.pillAlertOff) { selectAlertMode(AppPrefs.ALERT_MODE_OFF) }
        bindPressable(binding.pillAlertApproval) { selectAlertMode(AppPrefs.ALERT_MODE_APPROVAL_ONLY) }
        bindPressable(binding.pillAlertAll) { selectAlertMode(AppPrefs.ALERT_MODE_ALL) }

        var ignoringOverlaySwitch = false
        binding.switchOverlayCapsule.setOnCheckedChangeListener { buttonView, isChecked ->
            if (ignoringOverlaySwitch) return@setOnCheckedChangeListener
            val accepted = callbacks.onOverlayCapsuleToggled(isChecked)
            if (!accepted && isChecked) {
                ignoringOverlaySwitch = true
                buttonView.isChecked = false
                ignoringOverlaySwitch = false
            }
        }

        binding.switchZhCn.setOnCheckedChangeListener { _, isChecked ->
            prefs.zhCnEnabled = isChecked
            callbacks.onZhCnToggled(isChecked)
        }
        binding.switchKeepAlive.setOnCheckedChangeListener { _, isChecked ->
            prefs.keepAliveEnabled = isChecked
            callbacks.onKeepAliveToggled(isChecked)
        }
        binding.switchDesktopMode.setOnCheckedChangeListener { _, isChecked ->
            prefs.desktopMode = isChecked
            callbacks.onDesktopModeToggled(isChecked)
        }
        binding.switchKeepScreenOn.setOnCheckedChangeListener { _, isChecked ->
            prefs.keepScreenOn = isChecked
            callbacks.onKeepScreenOnToggled(isChecked)
        }
        binding.switchFabAutoDock.setOnCheckedChangeListener { _, isChecked ->
            prefs.fabAutoEdgeDock = isChecked
            callbacks.onFabAutoDockToggled(isChecked)
        }

        bindPressable(binding.btnUpdateDict) {
            dialog.dismiss()
            callbacks.onUpdateDict()
        }
        bindPressable(binding.btnCheckUpdate) {
            dialog.dismiss()
            callbacks.onCheckUpdate()
        }
        bindPressable(binding.btnTestAlert) {
            callbacks.onTestTaskAlert()
        }
        bindPressable(binding.btnBatteryOptimize) {
            dialog.dismiss()
            callbacks.onRequestBatteryWhitelist()
        }
        bindPressable(binding.btnHideFab) {
            dialog.dismiss()
            callbacks.onToggleFabVisibility()
        }
        bindPressable(binding.btnClearData) {
            dialog.dismiss()
            MaterialAlertDialogBuilder(context)
                .setTitle("清除登录态")
                .setMessage("清除后会退出当前账号并重新打开登录页，确认继续？")
                .setNegativeButton("取消", null)
                .setPositiveButton("清除") { _, _ ->
                    callbacks.onClearDataAndRelogin()
                }
                .show()
        }

        dialog.setOnDismissListener {
            callbacks.onSheetDismissed()
        }
        dialog.show()
    }

    private fun styleSegmentPill(view: TextView, selected: Boolean, p: AppThemeManager.ThemePalette) {
        if (selected) {
            view.background = makeRoundedBg(p.pillSelectedBg, p.accent, radiusDp = 8.5f, strokeWidthDp = 1f)
            view.setTextColor(p.textPrimary)
            view.paint.isFakeBoldText = true
        } else {
            view.background = null
            view.setTextColor(p.textSecondary)
            view.paint.isFakeBoldText = false
        }
    }

    private fun showOpenLinkDialog() {
        val input = EditText(context).apply {
            hint = "粘贴 https://antigravity.google.com/r/..."
            setPadding(48, 32, 48, 24)
            isSingleLine = true
        }

        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clipText = cm.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()?.trim()
        if (!clipText.isNullOrBlank() && clipText.startsWith("http")) {
            input.setText(clipText)
            input.setSelection(clipText.length)
        }

        MaterialAlertDialogBuilder(context)
            .setTitle("打开直达链接")
            .setMessage("输入远程会话链接或自定义网址")
            .setView(input)
            .setNegativeButton("取消", null)
            .setPositiveButton("前往") { _, _ ->
                var url = input.text.toString().trim()
                if (url.isNotEmpty()) {
                    if (!url.startsWith("http://") && !url.startsWith("https://")) {
                        url = "https://$url"
                    }
                    callbacks.onLoadCustomUrl(url)
                }
            }
            .show()
    }
}
