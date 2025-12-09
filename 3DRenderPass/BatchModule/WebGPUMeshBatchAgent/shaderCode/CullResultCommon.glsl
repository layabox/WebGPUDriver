
struct IndirectArgs {
    uint drawCount;
    uint instanceCount; // instance渲染几个
    uint reserved0;
    uint reserved1;
    uint instanceoffset;
};

struct gpu_instanceData {
    mat4 insWorldMat;
    vec4 lightMapUV;
    vec4 customData;
#ifdef SIMPLEBONE
    vec4 simpleSkinParam;
#endif // SIMPLEBONE
};

struct worldInsInfo {

    mat4 WorldMat;
    vec4 worldCustom;
};

buffer IndirectArgsBuffer
{
    IndirectArgs indirectArgs[];
};

readonly buffer BatchPosBuffer
{
    uint batchPosBuffer[];
};

readonly buffer CullResourtBuffer
{
    uint cullResourt[];
};

readonly buffer ElementsInfoBuffer
{
    uvec2 elementsInfoBuffer[]; // x: RenderNodeIdnex, y: OneBatchStart
};

readonly buffer InstanceDatasBuffer
{
    gpu_instanceData instanceDatas[];
};

buffer WorldInsDatasBuffer
{
    worldInsInfo worldinsDatas[];
};

buffer LightmapOffsetDatasBuffer
{
    vec4 lightmapOffsetDatas[];
};

buffer SimpleSkinInsDatasBuffer
{
    vec4 simpleSkinInsDatas[];
};
