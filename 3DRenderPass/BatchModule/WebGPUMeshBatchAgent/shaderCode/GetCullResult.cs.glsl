#include "CullResourceCommon.glsl"

layout(local_size_x = 64, local_size_y = 1, local_size_z = 1) in;

void main()
{
    uint instanceIndex = gl_GlobalInvocationID.x;
    uint elementCount = u_getResultParamsArray[0].y;

    if (instanceIndex >= elementCount) {
        return;
    }

    uint cullbit = 1u << u_getResultParamsArray[0].z;

    uvec2 elementinfo = elementsInfoBuffer[instanceIndex];
    uint nodeIndex = elementinfo.x;
    uint batchIndex = elementinfo.y;

    uint cull = cullResourt[nodeIndex];

    if ((cullbit & cull) > 0u) {
        // WGSL: atomicAdd(&indirectArgs[batchIndex].instanceCount, 1u);
        // GLSL: atomicAdd 返回加之前的值，正好对应 WGSL 的行为
        uint culledIndex = atomicAdd(indirectArgs[batchIndex].instanceCount, 1u);

        uint batchStart = batchPosBuffer[batchIndex];
        uint insdataPosIndex = culledIndex + batchStart;

        // 数据拷贝
        // 注意：GLSL 中通常需要逐字段赋值，除非结构体定义完全一致且对齐相同
        worldinsDatas[insdataPosIndex].WorldMat = instanceDatas[nodeIndex].insWorldMat;
        worldinsDatas[insdataPosIndex].worldCustom = instanceDatas[nodeIndex].customData;
        lightmapOffsetDatas[insdataPosIndex] = instanceDatas[nodeIndex].lightMapUV;

#ifdef SIMPLEBONE
        simpleSkinInsDatas[insdataPosIndex] = instanceDatas[nodeIndex].simpleSkinParam;
#endif // SIMPLEBONE
    }
}
