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
        $out = Join-Path $PSScriptRoot "反重力远程控制-v1.1.1-arm64.apk"
        Copy-Item -Force $apk $out
        Write-Host "编译成功！APK 位置：$out"
    }
} else {
    Write-Error "编译失败，退出码：$LASTEXITCODE"
}
