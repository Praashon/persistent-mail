import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.google.services) apply false
}

// Firebase is optional: without this file the app builds and runs with notifications turned off.
val fcmEnabled = file("google-services.json").exists()
if (fcmEnabled) {
    apply(plugin = libs.plugins.google.services.get().pluginId)
}

fun env(name: String): String? = System.getenv(name)?.ifBlank { null }

// Release signing is optional too: without all four values, the release APK is left unsigned.
val signing = listOf("ANDROID_KEYSTORE_PATH", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD")
    .mapNotNull(::env)
    .takeIf { it.size == 4 }

android {
    namespace = "com.prashon.persistentmail"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.prashon.persistentmail"
        minSdk = 26
        targetSdk = 35
        versionCode = env("PM_VERSION_CODE")?.toInt() ?: 1
        versionName = env("PM_VERSION_NAME") ?: "1.0.0"
        buildConfigField("boolean", "FCM_ENABLED", fcmEnabled.toString())
    }

    signingConfigs {
        signing?.let { (path, password, alias, aliasPassword) ->
            create("release") {
                storeFile = file(path)
                storePassword = password
                keyAlias = alias
                keyPassword = aliasPassword
            }
        }
    }

    buildTypes {
        release {
            // Tink, Room, and kotlinx.serialization use reflection, which shrinking can break.
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(platform(libs.firebase.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.androidx.camera.view)
    implementation(libs.androidx.compose.icons)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.datastore)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.room.ktx)
    implementation(libs.androidx.room.runtime)
    implementation(libs.firebase.messaging)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    implementation(libs.tink.android)
    implementation(libs.zxing.core)
    ksp(libs.androidx.room.compiler)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
