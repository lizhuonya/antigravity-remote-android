$toolRoot = "F:\AndroidToolchain"
$env:JAVA_HOME = Join-Path $toolRoot "jdk-17"
$env:ANDROID_HOME = Join-Path $toolRoot "android-sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$gradleBin = Join-Path $toolRoot "gradle-8.7\bin\gradle.bat"

Write-Host "开始编译反重力远程控制 APK..."
& $gradleBin assembleRelease --no-daemon
if ($LASTEXITCODE -eq 0) {
    $apk = Join-Path $PSScriptRoot "app\build\outputs\apk\release\app-release.apk"
    if (Test-Path $apk) {
        $out = Join-Path $PSScriptRoot "反重力远程控制-v2.1.1-arm64.apk"
        Copy-Item -Force $apk $out
        Write-Host "编译成功！APK 位置：$out"

        # 自动清理历史旧版 APK（仅保留最新 3 个用于生成最近两版的多基线增量补丁，避免跳版本兜底下载整包）
        Get-ChildItem -Path $PSScriptRoot -Filter "AntigravityRemote-*-arm64.apk" -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
        $oldApks = Get-ChildItem -Path $PSScriptRoot -Filter "反重力远程控制-v*-arm64.apk" -File -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending |
            Select-Object -Skip 3
        if ($oldApks) {
            $oldApks | Remove-Item -Force -ErrorAction SilentlyContinue
            Write-Host ("已自动清理 {0} 个历史旧版 APK" -f $oldApks.Count)
        }
    }
} else {
    Write-Error "编译失败，退出码：$LASTEXITCODE"
}
