//裁剪Plane的数据
struct Plane {
    normal: vec3<f32>,  // 法向量 (a, b, c)
    distance: f32,      // 距离 d
}

//otherData: x:need Cull y:need Range z: is shadow w:cullMask
struct oneCull{
    plans:array<Plane,6>,
    cullPos:vec4<f32>,
    otherData:vec4<u32>
}

struct insCullData{
    min: vec4<f32>,//x,y,z 表示min,w 是距离最小值,小于w裁剪失败
    max: vec4<f32>,//x,y,z 表示max,w 是距离最大值,大于w裁剪失败
    layer_CastShadow_other: vec4<u32>//x renderLayer y castShadow z null w null
}

struct cullBatchUniform0{
    cullPlanes:array<oneCull, 6>,
    u_computeMaxID:u32
}

@group(0) @binding(0) var<uniform> ubo0: cullBatchUniform0;


@group(1) @binding(0) var<storage, read> cullInfoDatas: array<insCullData>;
@group(1) @binding(1) var<storage,read_write> cullResourt:array<u32>;

fn isPatchRenderLayer(ins:insCullData,cull:oneCull) -> bool{
    let needCheckRenderLayer = cull.otherData.z<1u;
    if(needCheckRenderLayer){
        //检测cameralayer
       return (cull.otherData.w & (1u<<ins.layer_CastShadow_other.x))>0u;
    }else{
        //检测shadowLayer
        return ins.layer_CastShadow_other.y>0u;
    }
}

fn distanceToPlane(point: vec3<f32>, plane: Plane) -> f32 {
    return dot(plane.normal, point) + plane.distance;
}

// 检查AABB是否与平面相交或在平面正面
fn isAABBInFrontOfPlane(aabb: insCullData, plane: Plane) -> bool {
    // 计算AABB的中心点
    let center = (aabb.min.xyz + aabb.max.xyz) * 0.5;
    
    // 计算AABB的半尺寸
    let halfSize = (aabb.max.xyz - aabb.min.xyz) * 0.5;
    
    // 计算AABB在平面法向量上的投影半径
    let projectionRadius = dot(abs(plane.normal), halfSize);
    
    // 计算中心点到平面的距离
    let distanceToCenter = distanceToPlane(center, plane);
    
    // 如果距离大于负的投影半径,则AABB至少部分在平面正面
    return distanceToCenter > -projectionRadius;
}

// 计算点到AABB的最近距离
fn distance_point_to_aabb(point: vec3<f32>, aabb_min: vec3<f32>, aabb_max: vec3<f32>) -> f32 {
    // 计算点到AABB表面的最近点
    let closest_point = clamp(point, aabb_min, aabb_max);
    
    // 如果点在AABB内部,返回0
    // 否则返回点到AABB表面的距离
    let diff = point - closest_point;
    return length(diff);
}

fn isRangeVisible(aabb: insCullData,culldata:oneCull) -> bool{
    if(culldata.otherData.z>0u || culldata.otherData.y< 1u){//shadow 不判断range  不需要判断Range的时候不用判断Range LOD
        return true;
    }
    let distance = distance_point_to_aabb(culldata.cullPos.xyz,aabb.min.xyz,aabb.max.xyz);
    return distance >= aabb.min.w && distance <= aabb.max.w;
}

fn isAABBVisible(aabb: insCullData,cullData:oneCull) -> bool {
    // 遍历所有cull planes
    for (var i = 0u; i < 6u; i = i + 1u) {
        // 如果AABB完全在任何一个平面的背面,则被剔除
        let cullPlane = cullData.plans[i];
        if (!isAABBInFrontOfPlane(aabb, cullPlane)) {
            return false;
        }
    }
    return true;
}


@compute @workgroup_size(64)
fn computeMain(@builtin(global_invocation_id) gloablId: vec3u) {
     let instanceIndex = gloablId.x;
     if(instanceIndex>=ubo0.u_computeMaxID)
     {
        return;
     }
     let _inscullInfo = cullInfoDatas[instanceIndex];
     var _bitValue = 0u;
     for(var i = 0u; i < 6u; i = i + 1u){
        let _bit = 1u<<i;
        let _cullInfo = ubo0.cullPlanes[i];//oneCull
        if(_cullInfo.otherData.x<1u){
            continue;
        }
        if(!isPatchRenderLayer(_inscullInfo,_cullInfo)){
            continue;
        }
        if(!isRangeVisible(_inscullInfo,_cullInfo)){
            continue;
        }
        if(!isAABBVisible(_inscullInfo,_cullInfo)){
            continue;
        }
        _bitValue =_bitValue + _bit;
     }
     cullResourt[instanceIndex] = _bitValue;
}