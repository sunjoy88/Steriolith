#include <opencv2/core.hpp>
#include <vector>
#include <cmath>
#include <cstdint>
#include <algorithm>

struct SteriolithMesh {
    std::vector<float> positions;
    std::vector<float> normals;
    std::vector<float> uvs;
    std::vector<uint32_t> indices;
};

SteriolithMesh buildSilhouetteAwareMesh(
    const cv::Mat& depthMm16,
    float fRect,
    float cxRect,
    float cyRect,
    float farClipM,
    float tauEdgeM
) {
    const int W = depthMm16.cols;
    const int H = depthMm16.rows;
    std::vector<int32_t> pixelToVert(W * H, -1);
    SteriolithMesh mesh;

    int32_t nextIdx = 0;
    for (int v = 0; v < H; ++v) {
        const uint16_t* row = depthMm16.ptr<uint16_t>(v);
        for (int u = 0; u < W; ++u) {
            float z = static_cast<float>(row[u]) * 0.001f;
            if (z >= 0.25f && z <= farClipM) {
                pixelToVert[v * W + u] = nextIdx++;
                mesh.positions.push_back((u - cxRect) * z / fRect);
                mesh.positions.push_back(-(v - cyRect) * z / fRect);
                mesh.positions.push_back(-z);
                mesh.uvs.push_back(static_cast<float>(u) / static_cast<float>(W - 1));
                mesh.uvs.push_back(static_cast<float>(v) / static_cast<float>(H - 1));
            }
        }
    }

    for (int v = 0; v < H - 1; ++v) {
        const uint16_t* r0 = depthMm16.ptr<uint16_t>(v);
        const uint16_t* r1 = depthMm16.ptr<uint16_t>(v + 1);
        for (int u = 0; u < W - 1; ++u) {
            int32_t v00 = pixelToVert[v * W + u];
            int32_t v10 = pixelToVert[v * W + u + 1];
            int32_t v01 = pixelToVert[(v + 1) * W + u];
            int32_t v11 = pixelToVert[(v + 1) * W + u + 1];
            if (v00 < 0 || v10 < 0 || v01 < 0 || v11 < 0) continue;

            float z00 = r0[u] * 0.001f, z10 = r0[u + 1] * 0.001f;
            float z01 = r1[u] * 0.001f, z11 = r1[u + 1] * 0.001f;

            if (std::max({std::abs(z00 - z01), std::abs(z01 - z10), std::abs(z10 - z00)}) < tauEdgeM) {
                mesh.indices.push_back(v00);
                mesh.indices.push_back(v01);
                mesh.indices.push_back(v10);
            }
            if (std::max({std::abs(z10 - z01), std::abs(z01 - z11), std::abs(z11 - z10)}) < tauEdgeM) {
                mesh.indices.push_back(v10);
                mesh.indices.push_back(v01);
                mesh.indices.push_back(v11);
            }
        }
    }

    mesh.normals.assign(mesh.positions.size(), 0.0f);
    for (size_t t = 0; t + 2 < mesh.indices.size(); t += 3) {
        uint32_t ia = mesh.indices[t] * 3, ib = mesh.indices[t + 1] * 3, ic = mesh.indices[t + 2] * 3;
        float abx = mesh.positions[ib] - mesh.positions[ia];
        float aby = mesh.positions[ib + 1] - mesh.positions[ia + 1];
        float abz = mesh.positions[ib + 2] - mesh.positions[ia + 2];
        float acx = mesh.positions[ic] - mesh.positions[ia];
        float acy = mesh.positions[ic + 1] - mesh.positions[ia + 1];
        float acz = mesh.positions[ic + 2] - mesh.positions[ia + 2];
        float nx = aby * acz - abz * acy;
        float ny = abz * acx - abx * acz;
        float nz = abx * acy - aby * acx;
        for (uint32_t idx : {ia, ib, ic}) {
            mesh.normals[idx] += nx;
            mesh.normals[idx + 1] += ny;
            mesh.normals[idx + 2] += nz;
        }
    }
    for (size_t i = 0; i + 2 < mesh.normals.size(); i += 3) {
        float l = std::sqrt(mesh.normals[i]*mesh.normals[i] + mesh.normals[i+1]*mesh.normals[i+1] + mesh.normals[i+2]*mesh.normals[i+2]);
        if (l > 1e-8f) { mesh.normals[i] /= l; mesh.normals[i+1] /= l; mesh.normals[i+2] /= l; }
    }
    return mesh;
}
