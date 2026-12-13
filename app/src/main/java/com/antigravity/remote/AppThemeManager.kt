package com.antigravity.remote

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

/**
 * 克制精致的多主题与壁纸动态取色引擎（借鉴 dsh-Go 低彩度中性色 + 强调色体系）：
 * - dsh_mist：雾蓝极夜（默认）
 * - amoled_black：纯黑省电
 * - eye_light：护眼浅纸
 * - wallpaper：Android 12+ 动态读取壁纸强调色并推导整套低彩度中性深色面
 */
object AppThemeManager {
    const val THEME_DSH_MIST = "dsh_mist"
    const val THEME_AMOLED = "amoled_black"
    const val THEME_LIGHT = "eye_light"
    const val THEME_WALLPAPER = "wallpaper"

    const val FONT_COMPACT = "compact"
    const val FONT_STANDARD = "standard"
    const val FONT_COMFORTABLE = "comfortable"

    data class ThemePalette(
        val id: String,
        val displayName: String,
        val isLight: Boolean,
        val windowBg: Int,
        val sheetGlassBg: Int,
        val sheetStroke: Int,
        val cardBg: Int,
        val cardStroke: Int,
        val pillBg: Int,
        val pillSelectedBg: Int,
        val accent: Int,
        val onAccent: Int,
        val textPrimary: Int,
        val textSecondary: Int,
        val divider: Int,
        val webBgHex: String,
        val webSurfaceHex: String,
        val webBorderHex: String,
        val webAccentHex: String
    )

    fun supportsWallpaperColor(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

    fun resolve(context: Context, themeId: String): ThemePalette {
        return when (themeId) {
            THEME_AMOLED -> ThemePalette(
                id = THEME_AMOLED,
                displayName = "纯黑",
                isLight = false,
                windowBg = Color.parseColor("#000000"),
                sheetGlassBg = Color.parseColor("#EB0B0D10"),
                sheetStroke = Color.parseColor("#2A3038"),
                cardBg = Color.parseColor("#CC14171C"),
                cardStroke = Color.parseColor("#242A32"),
                pillBg = Color.parseColor("#181C22"),
                pillSelectedBg = Color.parseColor("#283945"),
                accent = Color.parseColor("#56D4DD"),
                onAccent = Color.parseColor("#061C20"),
                textPrimary = Color.parseColor("#F2F6FA"),
                textSecondary = Color.parseColor("#8C96A3"),
                divider = Color.parseColor("#20252C"),
                webBgHex = "#000000",
                webSurfaceHex = "#0E1115",
                webBorderHex = "#20262E",
                webAccentHex = "#56D4DD"
            )
            THEME_LIGHT -> ThemePalette(
                id = THEME_LIGHT,
                displayName = "浅纸",
                isLight = true,
                windowBg = Color.parseColor("#F4F6F9"),
                sheetGlassBg = Color.parseColor("#F2F7F9FC"),
                sheetStroke = Color.parseColor("#DCE2EB"),
                cardBg = Color.parseColor("#E6FFFFFF"),
                cardStroke = Color.parseColor("#E2E7EF"),
                pillBg = Color.parseColor("#EAEFF6"),
                pillSelectedBg = Color.parseColor("#D6E4F8"),
                accent = Color.parseColor("#2B6CB0"),
                onAccent = Color.parseColor("#FFFFFF"),
                textPrimary = Color.parseColor("#18202B"),
                textSecondary = Color.parseColor("#5C697A"),
                divider = Color.parseColor("#E5E9F0"),
                webBgHex = "#F5F7FA",
                webSurfaceHex = "#FFFFFF",
                webBorderHex = "#DFE5EE",
                webAccentHex = "#2B6CB0"
            )
            THEME_WALLPAPER -> buildWallpaperPalette(context)
            else -> ThemePalette(
                id = THEME_DSH_MIST,
                displayName = "雾蓝",
                isLight = false,
                windowBg = Color.parseColor("#0D1118"),
                sheetGlassBg = Color.parseColor("#EB131924"),
                sheetStroke = Color.parseColor("#2A3649"),
                cardBg = Color.parseColor("#CC1A2230"),
                cardStroke = Color.parseColor("#263245"),
                pillBg = Color.parseColor("#1E2736"),
                pillSelectedBg = Color.parseColor("#293C59"),
                accent = Color.parseColor("#7AA8F8"),
                onAccent = Color.parseColor("#0D1B33"),
                textPrimary = Color.parseColor("#EEF3FA"),
                textSecondary = Color.parseColor("#8D9BB0"),
                divider = Color.parseColor("#242F40"),
                webBgHex = "#0B1322",
                webSurfaceHex = "#142036",
                webBorderHex = "#273A59",
                webAccentHex = "#7AA8F8"
            )
        }
    }

    private fun buildWallpaperPalette(context: Context): ThemePalette {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return resolve(context, THEME_DSH_MIST)
        }
        val rawAccent = try {
            ContextCompat.getColor(context, android.R.color.system_accent1_300)
        } catch (_: Exception) {
            Color.parseColor("#7AA8F8")
        }

        // 借鉴 dsh-Go：提取色相，将强调色控制在柔和耐看的范围，中性底面保持极低彩度
        val hsl = FloatArray(3)
        ColorUtils.colorToHSL(rawAccent, hsl)
        val hue = hsl[0]
        val accentSat = hsl[1].coerceIn(0.32f, 0.72f)
        val accentLight = hsl[2].coerceIn(0.64f, 0.78f)
        val accent = ColorUtils.HSLToColor(floatArrayOf(hue, accentSat, accentLight))
        val onAccent = ColorUtils.HSLToColor(floatArrayOf(hue, 0.35f, 0.14f))

        val neutralSat = (accentSat * 0.36f).coerceIn(0.14f, 0.28f)
        val windowBg = ColorUtils.HSLToColor(floatArrayOf(hue, neutralSat, 0.08f))
        val sheetBase = ColorUtils.HSLToColor(floatArrayOf(hue, neutralSat, 0.135f))
        val cardBase = ColorUtils.HSLToColor(floatArrayOf(hue, neutralSat, 0.145f))
        val stroke = ColorUtils.HSLToColor(floatArrayOf(hue, neutralSat * 1.2f, 0.22f))
        val pillBg = ColorUtils.HSLToColor(floatArrayOf(hue, neutralSat, 0.165f))
        val pillSelectedBg = ColorUtils.HSLToColor(floatArrayOf(hue, (accentSat * 0.45f).coerceAtMost(0.38f), 0.25f))
        val divider = ColorUtils.HSLToColor(floatArrayOf(hue, neutralSat, 0.19f))
        val textPrimary = ColorUtils.HSLToColor(floatArrayOf(hue, 0.14f, 0.94f))
        val textSecondary = ColorUtils.HSLToColor(floatArrayOf(hue, 0.12f, 0.62f))

        return ThemePalette(
            id = THEME_WALLPAPER,
            displayName = "壁纸",
            isLight = false,
            windowBg = windowBg,
            sheetGlassBg = ColorUtils.setAlphaComponent(sheetBase, 236),
            sheetStroke = stroke,
            cardBg = ColorUtils.setAlphaComponent(cardBase, 206),
            cardStroke = stroke,
            pillBg = pillBg,
            pillSelectedBg = pillSelectedBg,
            accent = accent,
            onAccent = onAccent,
            textPrimary = textPrimary,
            textSecondary = textSecondary,
            divider = divider,
            webBgHex = colorToHex(windowBg),
            webSurfaceHex = colorToHex(sheetBase),
            webBorderHex = colorToHex(stroke),
            webAccentHex = colorToHex(accent)
        )
    }

    fun applyToWindow(activity: Activity, palette: ThemePalette) {
        val window = activity.window
        window.decorView.setBackgroundColor(palette.windowBg)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = palette.isLight
        controller.isAppearanceLightNavigationBars = palette.isLight
    }

    fun toWebPayload(palette: ThemePalette, fontScaleMode: String): JSONObject {
        val fontSizePx = when (fontScaleMode) {
            FONT_COMPACT -> 14
            FONT_COMFORTABLE -> 17
            else -> 15.5
        }
        val surfaceHighHex = when (palette.id) {
            THEME_AMOLED -> "#161A21"
            THEME_LIGHT -> "#EAEFF6"
            THEME_WALLPAPER -> colorToHex(palette.pillBg)
            else -> "#1C2942"
        }
        val surfaceHighestHex = when (palette.id) {
            THEME_AMOLED -> "#1E242D"
            THEME_LIGHT -> "#DFE6F0"
            THEME_WALLPAPER -> colorToHex(palette.pillSelectedBg)
            else -> "#243452"
        }
        val accentContainerHex = when (palette.id) {
            THEME_AMOLED -> "#13363C"
            THEME_LIGHT -> "#D6E4F8"
            THEME_WALLPAPER -> colorToHex(palette.pillSelectedBg)
            else -> "#1C355E"
        }
        return JSONObject().apply {
            put("themeId", palette.id)
            put("isLight", palette.isLight)
            put("bg", palette.webBgHex)
            put("surface", palette.webSurfaceHex)
            put("surfaceHigh", surfaceHighHex)
            put("surfaceHighest", surfaceHighestHex)
            put("border", palette.webBorderHex)
            put("textPrimary", colorToHex(palette.textPrimary))
            put("textSecondary", colorToHex(palette.textSecondary))
            put("accent", palette.webAccentHex)
            put("onAccent", colorToHex(palette.onAccent))
            put("accentContainer", accentContainerHex)
            put("fontScaleMode", fontScaleMode)
            put("fontSizePx", fontSizePx)
        }
    }

    private fun colorToHex(color: Int): String = String.format("#%06X", 0xFFFFFF and color)
}
