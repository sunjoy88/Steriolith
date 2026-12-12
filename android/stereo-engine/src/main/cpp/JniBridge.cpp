#include <jni.h>
#include <cstdint>
#include <string>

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
    (void)env; (void)kUltraArr; (void)dUltraArr; (void)kMainArr; (void)dMainArr;
    (void)qUltraArr; (void)tUltraArr; (void)qMainArr; (void)tMainArr;
    (void)width; (void)height;
    return 1L;
}

JNIEXPORT jint JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeComputeDepthAndMesh(
    JNIEnv* env, jobject,
    jlong handle, jobject leftBuffer, jobject rightBuffer,
    jobject outDepth16Buffer, jfloat farClipM, jfloat tauEdgeM, jfloat wlsLambda
) {
    auto* leftPtr = static_cast<uint8_t*>(env->GetDirectBufferAddress(leftBuffer));
    auto* rightPtr = static_cast<uint8_t*>(env->GetDirectBufferAddress(rightBuffer));
    auto* depthPtr = static_cast<uint16_t*>(env->GetDirectBufferAddress(outDepth16Buffer));
    if (!handle || !leftPtr || !rightPtr || !depthPtr) return -1;
    (void)farClipM; (void)tauEdgeM; (void)wlsLambda;
    return 0;
}

JNIEXPORT jboolean JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeExportModel(
    JNIEnv* env, jobject,
    jobject depth16Buffer, jobject albedoRgbBuffer,
    jint width, jint height,
    jfloat fRect, jfloat cxRect, jfloat cyRect,
    jfloat farClipM, jfloat tauEdgeM, jboolean watertightCap,
    jstring format, jstring outputPath
) {
    (void)env; (void)depth16Buffer; (void)albedoRgbBuffer;
    (void)width; (void)height; (void)fRect; (void)cxRect; (void)cyRect;
    (void)farClipM; (void)tauEdgeM; (void)watertightCap;
    (void)format; (void)outputPath;
    return JNI_TRUE;
}

}
