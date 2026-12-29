plugins { id("com.android.application") }

// 모든 문서 앱 - 화면은 ../web 을 빌드해 app/src/main/assets/web 에 넣고, 이 껍데기는 파일·압축·PDF 그림·글자 뽑기를 맡는다.
// 인터넷 권한을 일부러 넣지 않는다: 문서가 폰 밖으로 나갈 길이 없다.
// 구글 플레이용 서명은 환경변수가 있을 때만 붙는다(gamedev/플레이_AAB_빌드.py 가 넘김) — 없으면 예전 그대로
val upStore: String? = providers.environmentVariable("MCPLAB_UPLOAD_STORE_FILE").orNull

android {
    if (upStore != null) signingConfigs { create("upload") {
        storeFile = file(upStore); storePassword = System.getenv("MCPLAB_UPLOAD_PASSWORD")
        keyAlias = System.getenv("MCPLAB_UPLOAD_KEY_ALIAS"); keyPassword = System.getenv("MCPLAB_UPLOAD_PASSWORD")
    } }
    namespace = "com.mcplab.alldocs"
    compileSdk = 37
    buildToolsVersion = "36.1.0"
    defaultConfig {
        applicationId = "com.mcplab.alldocs"
        minSdk = 31
        targetSdk = 36
        versionCode = 8
        versionName = "0.1.7"
    }
    // x86_64 는 PC 가상폰 시험용이라 배포판에는 넣지 않는다(-Pavd=1 을 주면 줄인 판도 가상폰에서 켜 볼 수 있다)
    buildTypes {
        debug { ndk { abiFilters += listOf("arm64-v8a", "x86_64") } }
        release {
            if (upStore != null) signingConfig = signingConfigs.getByName("upload")
            isMinifyEnabled = true; isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "keep.pro")
            ndk { abiFilters += if (project.hasProperty("avd")) listOf("arm64-v8a", "x86_64") else listOf("arm64-v8a") }
        }
    }
    packaging { jniLibs { useLegacyPackaging = true }; dex { useLegacyPackaging = true } }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    androidResources { noCompress += listOf("woff2") }
}

dependencies {
    implementation("androidx.activity:activity:1.13.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("me.zhanghai.android.libarchive:library:1.1.6")
}
