package com.dizibrowser.tv

import android.app.Application
import androidx.webkit.WebViewCompat

class DiziApplication : Application() {

    companion object {
        const val REAL_PACKAGE_NAME = "com.dizibrowser.tv"
        const val SPOOFED_BROWSER_PACKAGE = "com.tcl.browser"

        @Volatile
        var spoofPackageNameForWebView: Boolean = false

        @Volatile
        var activeSpoofPackage: String = SPOOFED_BROWSER_PACKAGE

        fun initInstalledSpoofPackage(app: Application) {
            val prev = spoofPackageNameForWebView
            spoofPackageNameForWebView = false
            try {
                val pm = app.packageManager
                val candidates = LinkedHashSet<String>()
                try {
                    val wvPkg = WebViewCompat.getCurrentWebViewPackage(app)?.packageName
                    if (!wvPkg.isNullOrBlank() && wvPkg != REAL_PACKAGE_NAME) {
                        candidates.add(wvPkg)
                    }
                } catch (_: Exception) {}
                candidates.add("com.tcl.browser")
                candidates.add("com.android.chrome")
                candidates.add("com.google.android.webview")
                candidates.add("com.android.webview")
                candidates.add("com.android.tv.settings")
                candidates.add("android")

                for (pkg in candidates) {
                    try {
                        pm.getPackageInfo(pkg, 0)
                        activeSpoofPackage = pkg
                        return
                    } catch (_: Exception) {}
                }
                activeSpoofPackage = SPOOFED_BROWSER_PACKAGE
            } catch (_: Exception) {
                activeSpoofPackage = SPOOFED_BROWSER_PACKAGE
            } finally {
                spoofPackageNameForWebView = prev
            }
        }

        fun resolvePackageName(defaultPkg: String): String {
            if (!spoofPackageNameForWebView) return defaultPkg
            return try {
                val trace = Throwable().stackTrace
                for (el in trace) {
                    val cls = el.className
                    val method = el.methodName
                    if (cls.contains("PackageManager") ||
                        cls.contains("FileProvider") ||
                        cls.contains("AppUpdater") ||
                        method == "getCurrentVersionCode" ||
                        method == "getCurrentVersionName"
                    ) {
                        return defaultPkg
                    }
                }
                for (el in trace) {
                    val cls = el.className
                    val method = el.methodName
                    if (cls == "com.dizibrowser.tv.DiziApplication" ||
                        cls == "com.dizibrowser.tv.DiziApplication\$Companion" ||
                        cls == "com.dizibrowser.tv.MainActivity" ||
                        cls == "android.content.ContextWrapper" ||
                        cls == "android.content.Context" ||
                        cls == "android.view.ContextThemeWrapper" ||
                        cls == "android.app.Activity" ||
                        cls == "java.lang.Thread"
                    ) {
                        continue
                    }
                    // İlk gerçek çağırıcı Android çerçevesi veya uygulama sınıflarıysa gerçek paket adını koru
                    // (AppOps / Binder / WebViewFactory / IPC SecurityException önlenir)
                    if (cls.startsWith("android.") ||
                        cls.startsWith("androidx.") ||
                        cls.startsWith("com.android.internal.") ||
                        cls.startsWith("java.") ||
                        cls.startsWith("javax.") ||
                        cls.startsWith("dalvik.") ||
                        cls.startsWith("com.dizibrowser.tv.")
                    ) {
                        return defaultPkg
                    }
                    // Chromium / WebView iç sınıfları (BuildInfo, AwSettings, WV.* R8 sınıfları dahil):
                    // Cihazda kesinlikle kurulu olan güvenli paket adını döndürerek hem X-Requested-With sızıntısını
                    // hem de NameNotFoundException çökmesini önle!
                    if (cls.contains("AwSettings") ||
                        cls.contains("BuildInfo") ||
                        method.contains("AllowListHeader") ||
                        cls.startsWith("WV.") ||
                        cls.startsWith("org.chromium.") ||
                        cls.startsWith("com.android.webview.") ||
                        cls.startsWith("com.google.android.webview.")
                    ) {
                        return activeSpoofPackage
                    }
                    return defaultPkg
                }
                defaultPkg
            } catch (_: Exception) {
                defaultPkg
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        initInstalledSpoofPackage(this)
    }

    override fun getPackageName(): String {
        return resolvePackageName(super.getPackageName())
    }
}
