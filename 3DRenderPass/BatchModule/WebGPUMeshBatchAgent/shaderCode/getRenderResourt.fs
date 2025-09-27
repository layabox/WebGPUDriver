
struct IndirectArgs {
    drawCount: u32,
    instanceCount: atomic<u32>,//instance渲染几个
    reserved0: u32,
    reserved1: u32,
    instanceoffset: u32,
}
struct gpu_instanceData{
    insWorldMat: mat4x4<f32>,
    lightMapUV: vec4<f32>,
    customData: vec4<f32>,
}

struct worldInsInfo{
    
    WorldMat:mat4x4<f32>,
    worldCustom:vec4<f32>,
}


@group(0) @binding(0) var<uniform> u_getResultParamsArray:array<vec4u,2>;//x batchCount  y ELementCount z cullBit

@group(1) @binding(0) var<storage, read_write> indirectArgs: array<IndirectArgs>;
@group(1) @binding(1) var<storage,read> batchPosBuffer:array<u32>;
@group(1) @binding(2) var<storage, read> cullResourt: array<u32>;

@group(1) @binding(3) var<storage, read> elementsInfoBuffer: array<vec2u>; //(x:RenderNodeIdnex,yOneBatchStart)
@group(1) @binding(4) var<storage, read> instanceDatas:array<gpu_instanceData>;

@group(1) @binding(5) var<storage, read_write> worldinsDatas: array<worldInsInfo>;
@group(1) @binding(6) var<storage, read_write> lightmapOffsetDatas:array<vec4f>;

@compute @workgroup_size(64)
fn clearComputeMain(@builtin(global_invocation_id) gloablId: vec3u) {
    let instanceIndex = gloablId.x;
    let batchCount = u_getResultParamsArray[0].x;
    if(instanceIndex>=batchCount){
        return;
    }
    atomicStore(&indirectArgs[instanceIndex].instanceCount, 0u);
    indirectArgs[instanceIndex].instanceoffset = batchPosBuffer[instanceIndex];//instanceOffset
}


@compute @workgroup_size(64)
fn getCullResoultComputeMain(@builtin(global_invocation_id) gloablId: vec3u) {
    
     let instanceIndex = gloablId.x;
    let elementCount = u_getResultParamsArray[0].y;
    if(instanceIndex>=elementCount){
        return;
    }
    let cullbit = 1u<<u_getResultParamsArray[0].z;
    let elementinfo = elementsInfoBuffer[instanceIndex];
    let nodeIndex = elementinfo.x;
    let batchIndex = elementinfo.y;
    let cull = cullResourt[nodeIndex];
    if((cullbit & cull)>0){
        let culledIndex = atomicAdd(&indirectArgs[batchIndex].instanceCount, 1u);
        let batchStart = batchPosBuffer[batchIndex];
        let insdataPosIndex = culledIndex+batchStart;
        let nodeInfo = instanceDatas[nodeIndex];
          
        worldinsDatas[insdataPosIndex].WorldMat = nodeInfo.insWorldMat;
        worldinsDatas[insdataPosIndex].worldCustom = nodeInfo.customData;
        lightmapOffsetDatas[insdataPosIndex] = nodeInfo.lightMapUV;
    }
}
