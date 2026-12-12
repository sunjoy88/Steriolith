#include "SteriolithEngine.h"
#include <jni.h>
#include <cstdint>
#include <cstring>
#include <memory>

struct StereoSessionHandle {
    StereoRectifier rectifier;
    DepthEstimator estimator;
};

static cv::Mat buildCameraMatrix(const float k[5]) {
    return (cv::Mat_<double>(3, 3) <<
        static_cast<double>(k[0]), static_cast<double>(k[4]), static_cast<double>(k[2]),
        0.0,                       static_cast<double>(k[1]), static_cast<double>(k[3]),
        0.0,                       0.0,                       1.0
    );
}

static cv::Mat buildDistMatrix(const float d[5]) {
    return (cv::Mat_<double>(1, 5) <<
        static_cast<double>(d[0]),
        static_cast<double>(d[1]),
        static_cast<double>(d[2]),
        static_cast<double>(d[3]),
        static_cast<double>(d[4])
    );
}

extern "C" {

JNIEXPORT jlong JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeInitRectifier(
    JNIEnv* env, jobject,
    jfloatArray kUltraArr, jfloatArray dUltraArr,
    jfloatArray kMainArr, jfloatArray dMainArr,
    jfloatArray qUltraArr, jfloatArray tUltraArr,
    jfloatArray qMainArr, jfloatArray tMainArr,
    jint width, jint height
) {
    float kU[5] = {800, 800, width * 0.5f, height * 0.5f, 0};
    float dU[5] = {0, 0, 0, 0, 0};
    float kM[5] = {900, 900, width * 0.5f, height * 0.5f, 0};
    float dM[5] = {0, 0, 0, 0, 0};
    float qU[4] = {0, 0, 0, 1};
    float tU[3] = {0, 0, 0};
    float qM[4] = {0, 0, 0, 1};
    float tM[3] = {0.0184f, 0, 0};

    if (kUltraArr && env->GetArrayLength(kUltraArr) >= 5) env->GetFloatArrayRegion(kUltraArr, 0, 5, kU);
    if (dUltraArr && env->GetArrayLength(dUltraArr) >= 5) env->GetFloatArrayRegion(dUltraArr, 0, 5, dU);
    if (kMainArr && env->GetArrayLength(kMainArr) >= 5) env->GetFloatArrayRegion(kMainArr, 0, 5, kM);
    if (dMainArr && env->GetArrayLength(dMainArr) >= 5) env->GetFloatArrayRegion(dMainArr, 0, 5, dM);
    if (qUltraArr && env->GetArrayLength(qUltraArr) >= 4) env->GetFloatArrayRegion(qUltraArr, 0, 4, qU);
    if (tUltraArr && env->GetArrayLength(tUltraArr) >= 3) env->GetFloatArrayRegion(tUltraArr, 0, 3, tU);
    if (qMainArr && env->GetArrayLength(qMainArr) >= 4) env->GetFloatArrayRegion(qMainArr, 0, 4, qM);
    if (tMainArr && env->GetArrayLength(tMainArr) >= 3) env->GetFloatArrayRegion(tMainArr, 0, 3, tM);

    auto* session = new StereoSessionHandle();
    session->rectifier.init(
        buildCameraMatrix(kU), buildDistMatrix(dU),
        buildCameraMatrix(kM), buildDistMatrix(dM),
        qU, tU, qM, tM,
        cv::Size(width, height)
    );
    return reinterpret_cast<jlong>(session);
}

JNIEXPORT void JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeReleaseRectifier(
    JNIEnv*, jobject, jlong handle
) {
    auto* session = reinterpret_cast<StereoSessionHandle*>(handle);
    delete session;
}

JNIEXPORT jfloatArray JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeGetRectifiedCalibration(
    JNIEnv* env, jobject, jlong handle
) {
    jfloatArray out = env->NewFloatArray(4);
    float vals[4] = {900.0f, 320.0f, 240.0f, 0.0184f};
    if (handle != 0) {
        auto* session = reinterpret_cast<StereoSessionHandle*>(handle);
        vals[0] = static_cast<float>(session->rectifier.fRect);
        vals[1] = static_cast<float>(session->rectifier.cxRect);
        vals[2] = static_cast<float>(session->rectifier.cyRect);
        vals[3] = static_cast<float>(session->rectifier.baselineM);
    }
    env->SetFloatArrayRegion(out, 0, 4, vals);
    return out;
}

JNIEXPORT jfloat JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeProcessStereoFrame(
    JNIEnv* env, jobject,
    jlong handle,
    jbyteArray rawUltraRgbaArr,
    jbyteArray rawMainRgbaArr,
    jbyteArray outLeftRectRgbaArr,
    jbyteArray outRightRectRgbaArr,
    jshortArray outDepthMm16Arr,
    jbyteArray outConfidenceArr,
    jint width, jint height,
    jfloat wlsWeight
) {
    if (handle == 0 || !rawUltraRgbaArr || !rawMainRgbaArr) return 0.0f;
    auto* session = reinterpret_cast<StereoSessionHandle*>(handle);

    const int rgbaBytes = width * height * 4;
    cv::Mat rawUltra(height, width, CV_8UC4);
    cv::Mat rawMain(height, width, CV_8UC4);

    env->GetByteArrayRegion(rawUltraRgbaArr, 0, rgbaBytes, reinterpret_cast<jbyte*>(rawUltra.data));
    env->GetByteArrayRegion(rawMainRgbaArr, 0, rgbaBytes, reinterpret_cast<jbyte*>(rawMain.data));

    cv::Mat leftRect, rightRect;
    session->rectifier.remapPair(rawUltra, rawMain, leftRect, rightRect);

    cv::Mat depthMm16, confidence8;
    float centerM = session->estimator.computeMetricDepthAndConfidence(
        leftRect, rightRect,
        session->rectifier.fRect,
        session->rectifier.baselineM,
        wlsWeight,
        depthMm16,
        confidence8
    );

    if (outLeftRectRgbaArr) {
        env->SetByteArrayRegion(outLeftRectRgbaArr, 0, rgbaBytes, reinterpret_cast<const jbyte*>(leftRect.data));
    }
    if (outRightRectRgbaArr) {
        env->SetByteArrayRegion(outRightRectRgbaArr, 0, rgbaBytes, reinterpret_cast<const jbyte*>(rightRect.data));
    }
    if (outDepthMm16Arr) {
        env->SetShortArrayRegion(outDepthMm16Arr, 0, width * height, reinterpret_cast<const jshort*>(depthMm16.data));
    }
    if (outConfidenceArr) {
        env->SetByteArrayRegion(outConfidenceArr, 0, width * height, reinterpret_cast<const jbyte*>(confidence8.data));
    }
    return centerM;
}

JNIEXPORT jobject JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeBuildMesh(
    JNIEnv* env, jobject,
    jshortArray depthMm16Arr,
    jbyteArray albedoRgbaArr,
    jint width, jint height,
    jfloat fRect, jfloat cxRect, jfloat cyRect,
    jfloat farClipM, jfloat tauEdgeM, jfloat wlsWeight,
    jboolean watertightCap
) {
    const int pixels = width * height;
    std::vector<uint16_t> depthBuf(pixels);
    std::vector<uint8_t> albedoBuf(pixels * 4);

    env->GetShortArrayRegion(depthMm16Arr, 0, pixels, reinterpret_cast<jshort*>(depthBuf.data()));
    env->GetByteArrayRegion(albedoRgbaArr, 0, pixels * 4, reinterpret_cast<jbyte*>(albedoBuf.data()));

    SteriolithMesh mesh = buildSilhouetteAwareMesh(
        depthBuf.data(),
        albedoBuf.data(),
        width,
        height,
        fRect,
        cxRect,
        cyRect,
        farClipM,
        tauEdgeM,
        wlsWeight,
        watertightCap == JNI_TRUE
    );

    jclass resultCls = env->FindClass("com/steriolith/stereo/NativeMeshResult");
    jmethodID ctor = env->GetMethodID(resultCls, "<init>", "([F[F[F[F[F[I)V");

    jfloatArray posArr = env->NewFloatArray(static_cast<jsize>(mesh.positions.size()));
    jfloatArray normArr = env->NewFloatArray(static_cast<jsize>(mesh.normals.size()));
    jfloatArray uvArr = env->NewFloatArray(static_cast<jsize>(mesh.uvs.size()));
    jfloatArray colArr = env->NewFloatArray(static_cast<jsize>(mesh.colors.size()));
    jfloatArray depthNormArr = env->NewFloatArray(static_cast<jsize>(mesh.depthNorm.size()));
    jintArray idxArr = env->NewIntArray(static_cast<jsize>(mesh.indices.size()));

    if (!mesh.positions.empty()) env->SetFloatArrayRegion(posArr, 0, static_cast<jsize>(mesh.positions.size()), mesh.positions.data());
    if (!mesh.normals.empty()) env->SetFloatArrayRegion(normArr, 0, static_cast<jsize>(mesh.normals.size()), mesh.normals.data());
    if (!mesh.uvs.empty()) env->SetFloatArrayRegion(uvArr, 0, static_cast<jsize>(mesh.uvs.size()), mesh.uvs.data());
    if (!mesh.colors.empty()) env->SetFloatArrayRegion(colArr, 0, static_cast<jsize>(mesh.colors.size()), mesh.colors.data());
    if (!mesh.depthNorm.empty()) env->SetFloatArrayRegion(depthNormArr, 0, static_cast<jsize>(mesh.depthNorm.size()), mesh.depthNorm.data());
    if (!mesh.indices.empty()) env->SetIntArrayRegion(idxArr, 0, static_cast<jsize>(mesh.indices.size()), mesh.indices.data());

    return env->NewObject(resultCls, ctor, posArr, normArr, uvArr, colArr, depthNormArr, idxArr);
}

}
