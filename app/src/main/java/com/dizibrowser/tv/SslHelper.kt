package com.dizibrowser.tv

import android.content.Context
import java.net.HttpURLConnection
import java.security.KeyStore
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * Eski Android TV cihazlarının sistem sertifika deposunda bulunmayan modern kök sertifikaları
 * (ISRG Root X2, ISRG Root X1, GTS Root R1/R4) sistem güven deposuyla birleştirerek
 * HttpsURLConnection için güvenli TLS doğrulaması sağlar.
 */
object SslHelper {

    @Volatile
    private var cachedSocketFactory: SSLSocketFactory? = null

    fun applyTo(conn: HttpURLConnection, context: Context) {
        if (conn is HttpsURLConnection) {
            val factory = getCompositeSocketFactory(context.applicationContext)
            if (factory != null) {
                conn.sslSocketFactory = factory
            }
        }
    }

    private fun getCompositeSocketFactory(appContext: Context): SSLSocketFactory? {
        cachedSocketFactory?.let { return it }
        synchronized(this) {
            cachedSocketFactory?.let { return it }
            return try {
                val systemTm = createSystemTrustManager()
                val extraTm = createExtraCaTrustManager(appContext)
                if (systemTm == null && extraTm == null) return null

                val combinedTm = object : X509TrustManager {
                    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                        if (systemTm != null) {
                            systemTm.checkClientTrusted(chain, authType)
                        } else {
                            extraTm?.checkClientTrusted(chain, authType)
                        }
                    }

                    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                        var firstErr: CertificateException? = null
                        if (systemTm != null) {
                            try {
                                systemTm.checkServerTrusted(chain, authType)
                                return
                            } catch (e: CertificateException) {
                                firstErr = e
                            }
                        }
                        if (extraTm != null) {
                            try {
                                extraTm.checkServerTrusted(chain, authType)
                                return
                            } catch (e: CertificateException) {
                                if (firstErr == null) firstErr = e
                            }
                        }
                        throw firstErr ?: CertificateException("No trust manager accepted server certificate")
                    }

                    override fun getAcceptedIssuers(): Array<X509Certificate> {
                        val list = ArrayList<X509Certificate>()
                        systemTm?.acceptedIssuers?.let { list.addAll(it) }
                        extraTm?.acceptedIssuers?.let { list.addAll(it) }
                        return list.toTypedArray()
                    }
                }

                val sslContext = SSLContext.getInstance("TLS")
                sslContext.init(null, arrayOf<TrustManager>(combinedTm), SecureRandom())
                sslContext.socketFactory.also { cachedSocketFactory = it }
            } catch (_: Exception) {
                null
            }
        }
    }

    private fun createSystemTrustManager(): X509TrustManager? {
        return try {
            val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
            tmf.init(null as KeyStore?)
            tmf.trustManagers.firstOrNull { it is X509TrustManager } as? X509TrustManager
        } catch (_: Exception) {
            null
        }
    }

    private fun createExtraCaTrustManager(appContext: Context): X509TrustManager? {
        return try {
            val ks = KeyStore.getInstance(KeyStore.getDefaultType())
            ks.load(null, null)
            val cf = CertificateFactory.getInstance("X.509")
            var idx = 0
            appContext.resources.openRawResource(R.raw.extra_root_cas).use { input ->
                val certs = cf.generateCertificates(input)
                for (cert in certs) {
                    ks.setCertificateEntry("extra_ca_${idx++}", cert)
                }
            }
            if (idx == 0) return null
            val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
            tmf.init(ks)
            tmf.trustManagers.firstOrNull { it is X509TrustManager } as? X509TrustManager
        } catch (_: Exception) {
            null
        }
    }
}
