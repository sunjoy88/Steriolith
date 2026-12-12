#include "SteriolithEngine.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <unordered_set>
#include <vector>

static inline uint64_t packEdge(int32_t a, int32_t b) {
    return (static_cast<uint64_t>(static_cast<uint32_t>(a)) << 32) |
           static_cast<uint64_t>(static_cast<uint32_t>(b));
}

SteriolithMesh buildSilhouetteAwareMesh(
    const uint16_t* depthMm16,
    const uint8_t* albedoRgba,
    int width,
    int height,
    float fRect,
    float cxRect,
    float cyRect,
    float farClipM,
    float tauEdgeM,
    float wlsWeight,
    bool watertightCap
) {
    SteriolithMesh mesh;
    const int total = width * height;
    if (total <= 0 || !depthMm16 || !albedoRgba) return mesh;

    std::vector<float> zMeters(total, 0.0f);
    for (int i = 0; i < total; ++i) {
        zMeters[i] = (depthMm16[i] > 0) ? (static_cast<float>(depthMm16[i]) * 0.001f) : 0.0f;
    }

    // Optional live WLS edge-preserving depth smoothing on cached depth map
    if (wlsWeight > 0.04f) {
        std::vector<float> smoothed = zMeters;
        const float sigmaL = 0.08f + wlsWeight * 0.06f;
        const float invTwoSigmaL2 = 1.0f / (2.0f * sigmaL * sigmaL);
        const float invTwoSigmaD2 = 1.0f / (2.0f * 0.045f * 0.045f);

        for (int y = 1; y < height - 1; ++y) {
            for (int x = 1; x < width - 1; ++x) {
                int cIdx = y * width + x;
                float cz = zMeters[cIdx];
                if (cz <= 0.0f) continue;

                const uint8_t* cRgb = albedoRgba + cIdx * 4;
                float cl = (0.299f * cRgb[0] + 0.587f * cRgb[1] + 0.114f * cRgb[2]) / 255.0f;
                float sumZ = cz;
                float sumW = 1.0f;

                for (int dy = -1; dy <= 1; ++dy) {
                    for (int dx = -1; dx <= 1; ++dx) {
                        if (dx == 0 && dy == 0) continue;
                        int nIdx = (y + dy) * width + (x + dx);
                        float nz = zMeters[nIdx];
                        if (nz <= 0.0f) continue;
                        float dz = nz - cz;
                        if (std::abs(dz) > 0.07f) continue;
                        const uint8_t* nRgb = albedoRgba + nIdx * 4;
                        float nl = (0.299f * nRgb[0] + 0.587f * nRgb[1] + 0.114f * nRgb[2]) / 255.0f;
                        float dl = nl - cl;
                        float w = std::exp(-(dl * dl) * invTwoSigmaL2 - (dz * dz) * invTwoSigmaD2) * wlsWeight;
                        sumZ += nz * w;
                        sumW += w;
                    }
                }
                smoothed[cIdx] = sumZ / sumW;
            }
        }
        zMeters.swap(smoothed);
    }

    // Back-project valid vertices in right-handed Y-up coordinates
    std::vector<int32_t> pixelToVert(total, -1);
    int32_t validCount = 0;
    double zSum = 0.0;
    float minZGl = 1e9f;

    for (int v = 0; v < height; ++v) {
        for (int u = 0; u < width; ++u) {
            int idx = v * width + u;
            float z = zMeters[idx];
            if (z >= 0.25f && z <= farClipM) {
                pixelToVert[idx] = validCount++;
                zSum += z;

                float x = (static_cast<float>(u) - cxRect) * z / fRect;
                float y = -(static_cast<float>(v) - cyRect) * z / fRect;
                float zGl = -z;
                if (zGl < minZGl) minZGl = zGl;

                mesh.positions.push_back(x);
                mesh.positions.push_back(y);
                mesh.positions.push_back(zGl);

                mesh.uvs.push_back(static_cast<float>(u) / static_cast<float>(std::max(1, width - 1)));
                mesh.uvs.push_back(static_cast<float>(v) / static_cast<float>(std::max(1, height - 1)));

                const uint8_t* rgb = albedoRgba + idx * 4;
                mesh.colors.push_back(rgb[0] / 255.0f);
                mesh.colors.push_back(rgb[1] / 255.0f);
                mesh.colors.push_back(rgb[2] / 255.0f);

                float dn = std::clamp((z - 0.3f) / 1.7f, 0.0f, 1.0f);
                mesh.depthNorm.push_back(dn);
            }
        }
    }

    if (validCount == 0) return mesh;

    // Re-center Z around mean depth while preserving exact 1:1 metric scale (1 unit = 1 meter)
    float zCenter = static_cast<float>(-(zSum / validCount));
    for (int32_t i = 0; i < validCount; ++i) {
        mesh.positions[i * 3 + 2] -= zCenter;
    }
    minZGl -= zCenter;

    // Silhouette-aware 2x2 quad triangulation
    for (int v = 0; v < height - 1; ++v) {
        int r0 = v * width;
        int r1 = (v + 1) * width;
        for (int u = 0; u < width - 1; ++u) {
            int32_t v00 = pixelToVert[r0 + u];
            int32_t v10 = pixelToVert[r0 + u + 1];
            int32_t v01 = pixelToVert[r1 + u];
            int32_t v11 = pixelToVert[r1 + u + 1];
            if (v00 < 0 || v10 < 0 || v01 < 0 || v11 < 0) continue;

            float z00 = zMeters[r0 + u];
            float z10 = zMeters[r0 + u + 1];
            float z01 = zMeters[r1 + u];
            float z11 = zMeters[r1 + u + 1];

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

    // Optional watertight back-plate extrusion for manifold 3D printing (.stl)
    if (watertightCap && mesh.indices.size() >= 3) {
        float backPlaneZ = std::max(-farClipM - zCenter, minZGl - 0.035f);
        size_t frontTriCount = mesh.indices.size() / 3;

        std::unordered_set<uint64_t> directedEdges;
        directedEdges.reserve(frontTriCount * 3);
        for (size_t t = 0; t < frontTriCount; ++t) {
            int32_t a = mesh.indices[t * 3];
            int32_t b = mesh.indices[t * 3 + 1];
            int32_t c = mesh.indices[t * 3 + 2];
            directedEdges.insert(packEdge(a, b));
            directedEdges.insert(packEdge(b, c));
            directedEdges.insert(packEdge(c, a));
        }

        std::vector<std::pair<int32_t, int32_t>> boundaryEdges;
        for (size_t t = 0; t < frontTriCount; ++t) {
            int32_t a = mesh.indices[t * 3];
            int32_t b = mesh.indices[t * 3 + 1];
            int32_t c = mesh.indices[t * 3 + 2];
            if (!directedEdges.count(packEdge(b, a))) boundaryEdges.emplace_back(a, b);
            if (!directedEdges.count(packEdge(c, b))) boundaryEdges.emplace_back(b, c);
            if (!directedEdges.count(packEdge(a, c))) boundaryEdges.emplace_back(c, a);
        }

        // Duplicate front vertices to rear cap at backPlaneZ
        mesh.positions.reserve(validCount * 6);
        mesh.uvs.reserve(validCount * 4);
        mesh.colors.reserve(validCount * 6);
        mesh.depthNorm.reserve(validCount * 2);

        for (int32_t i = 0; i < validCount; ++i) {
            mesh.positions.push_back(mesh.positions[i * 3]);
            mesh.positions.push_back(mesh.positions[i * 3 + 1]);
            mesh.positions.push_back(backPlaneZ);

            mesh.uvs.push_back(mesh.uvs[i * 2]);
            mesh.uvs.push_back(mesh.uvs[i * 2 + 1]);

            mesh.colors.push_back(0.22f);
            mesh.colors.push_back(0.25f);
            mesh.colors.push_back(0.31f);
            mesh.depthNorm.push_back(1.0f);
        }

        // Rear cap triangles (reversed winding)
        for (size_t t = 0; t < frontTriCount; ++t) {
            int32_t a = mesh.indices[t * 3] + validCount;
            int32_t b = mesh.indices[t * 3 + 1] + validCount;
            int32_t c = mesh.indices[t * 3 + 2] + validCount;
            mesh.indices.push_back(a);
            mesh.indices.push_back(c);
            mesh.indices.push_back(b);
        }

        // Side wall quads stitching boundary edges to rear cap
        for (const auto& edge : boundaryEdges) {
            int32_t a = edge.first;
            int32_t b = edge.second;
            int32_t aBack = a + validCount;
            int32_t bBack = b + validCount;

            mesh.indices.push_back(a);
            mesh.indices.push_back(aBack);
            mesh.indices.push_back(b);

            mesh.indices.push_back(b);
            mesh.indices.push_back(aBack);
            mesh.indices.push_back(bBack);
        }
    }

    // Compute smooth per-vertex normals from adjacent valid faces
    mesh.normals.assign(mesh.positions.size(), 0.0f);
    for (size_t t = 0; t + 2 < mesh.indices.size(); t += 3) {
        size_t ia = static_cast<size_t>(mesh.indices[t]) * 3;
        size_t ib = static_cast<size_t>(mesh.indices[t + 1]) * 3;
        size_t ic = static_cast<size_t>(mesh.indices[t + 2]) * 3;

        float abx = mesh.positions[ib] - mesh.positions[ia];
        float aby = mesh.positions[ib + 1] - mesh.positions[ia + 1];
        float abz = mesh.positions[ib + 2] - mesh.positions[ia + 2];

        float acx = mesh.positions[ic] - mesh.positions[ia];
        float acy = mesh.positions[ic + 1] - mesh.positions[ia + 1];
        float acz = mesh.positions[ic + 2] - mesh.positions[ia + 2];

        float nx = aby * acz - abz * acy;
        float ny = abz * acx - abx * acz;
        float nz = abx * acy - aby * acx;

        mesh.normals[ia] += nx; mesh.normals[ia + 1] += ny; mesh.normals[ia + 2] += nz;
        mesh.normals[ib] += nx; mesh.normals[ib + 1] += ny; mesh.normals[ib + 2] += nz;
        mesh.normals[ic] += nx; mesh.normals[ic + 1] += ny; mesh.normals[ic + 2] += nz;
    }

    for (size_t i = 0; i + 2 < mesh.normals.size(); i += 3) {
        float l = std::sqrt(
            mesh.normals[i] * mesh.normals[i] +
            mesh.normals[i + 1] * mesh.normals[i + 1] +
            mesh.normals[i + 2] * mesh.normals[i + 2]
        );
        if (l > 1e-8f) {
            mesh.normals[i] /= l;
            mesh.normals[i + 1] /= l;
            mesh.normals[i + 2] /= l;
        } else {
            mesh.normals[i] = 0.0f;
            mesh.normals[i + 1] = 0.0f;
            mesh.normals[i + 2] = 1.0f;
        }
    }

    return mesh;
}
