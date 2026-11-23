import { FrustumCulling } from "../../../../../d3/graphics/FrustumCulling";
import { Plane } from "../../../../../d3/math/Plane";
import { CameraCullInfo, ShadowCullInfo } from "../../../../../d3/shadowMap/ShadowSliceData";
import { Vector2 } from "../../../../../maths/Vector2";
import { Vector3 } from "../../../../../maths/Vector3";
import { BufferTargetType, BufferUsage } from "../../../../../RenderEngine/RenderEnum/BufferTargetType";
import { IndexFormat } from "../../../../../RenderEngine/RenderEnum/IndexFormat";
import { FastSinglelist, SingletonList } from "../../../../../utils/SingletonList";
import { RenderListQueue } from "../../../../DriverCommon/RenderListQueue";
import { IRenderContext3D } from "../../../../DriverDesign/3DRenderPass/I3DRenderPass";
import { BatchCullMode, IModuleAgentResource } from "../../../../DriverDesign/3DRenderPass/IBatchModuleAgent";
import { BaseRenderType } from "../../../../RenderModuleData/Design/3D/I3DRenderModuleData";
import { WebGPUBufferState } from "../../../RenderDevice/WebGPUBufferState";
import { WebGPUIndexBuffer } from "../../../RenderDevice/WebGPUIndexBuffer";
import { WebGPURenderGeometry } from "../../../RenderDevice/WebGPURenderGeometry";
import { WebGPUVertexBuffer } from "../../../RenderDevice/WebGPUVertexBuffer";
import { WebGPUBaseRenderNode } from "../../WebGPUBaseRenderNode";
import { WebGPURenderElement3D } from "../../WebGPURenderElement3D";
import { WebGPUMeshBatchCPUCullNodeList, WebGPUMeshBatchCPUCullResult } from "../WebGPUMeshRenderBatchAgent";
import { OneBatchMark } from "./OneBatchMark";
/**
 * @zh WebGPU 实例化渲染相关的状态信息。
 * @en WebGPU instance rendering related state information.
 */
export interface WebGPUInstanceStateInfo {
    /**
     * @zh 当前实例化的缓冲状态。
     * @en The buffer state used for instancing.
     */
    state: WebGPUBufferState;
    /**
     * @zh 世界矩阵实例化顶点缓冲。
     * @en World matrix instance vertex buffer.
     */
    worldInstanceVB?: WebGPUVertexBuffer;
    /**
     * @zh 简单骨骼动画实例化顶点缓冲。
     * @en Simple skinning animator instance vertex buffer.
     */
    simpleAnimatorVB?: WebGPUVertexBuffer;
    /**
     * @zh 光照贴图缩放偏移量实例化顶点缓冲。
     * @en Lightmap scale/offset instance vertex buffer.
     */
    lightmapScaleOffsetVB?: WebGPUVertexBuffer;
}


/**
 * @zh WebGPU Mesh 实例化工具类，负责合并顶点/索引缓冲并设置实例化相关状态。
 * @en WebGPU mesh instancing utility class, responsible for merging vertex/index buffers and setting up instancing state.
 */
export class WebGPUMeshInstanceUtil {
    /**
     * @zh 是否合并成大缓冲区。
     * @en Whether to merge into a large buffer.
     */
    static mergeBigBuffer: boolean = true;
    private static _warnedNoCPUCopy: boolean = false;
    /**
     * @zh 获取并绑定实例化所需的缓冲状态。
     * @en Get and bind the buffer state needed for instanced rendering.
     * @param stateInfo 实例化状态信息。
     * @param renderType 渲染类型。
     * @param oriGeometry 原始几何体。
     * @param newGeometry 新几何体（用于合批/实例化）。
     * @param oneBatchMark 合批标记。
     * @param stateInfo Instance state info.
     * @param renderType Render type.
     * @param oriGeometry Original geometry.
     * @param newGeometry New geometry for batching/instancing.
     * @param oneBatchMark One-batch mark.
     */
    //最开始绑定InstanceBufferState
    static getInstanceBufferState(stateInfo: WebGPUInstanceStateInfo, renderType: number, oriGeometry: WebGPURenderGeometry, newGeometry: WebGPURenderGeometry, oneBatchMark: OneBatchMark) {

        if (!stateInfo.state)
            stateInfo.state = new WebGPUBufferState();
        const oriBufferState = oriGeometry.bufferState;
        let vertexArray: WebGPUVertexBuffer[];
        let indexBuffer: WebGPUIndexBuffer;
        // 合并大缓冲需要读取源缓冲的 CPU 副本（buffer 字段）。未保留（keepCPUData=false 或已 releaseCPUData）
        // 时回退为直接使用原缓冲，避免空指针；实例化仍然成立，只是不合并进大缓冲。
        const mergeVertex = oriBufferState._vertexBuffers[0];
        const mergeIndex = oriGeometry.bufferState._bindedIndexBuffer;
        const canMerge = WebGPUMeshInstanceUtil.mergeBigBuffer && !!(mergeVertex && mergeVertex.buffer && mergeIndex && mergeIndex.buffer);
        if (WebGPUMeshInstanceUtil.mergeBigBuffer && !canMerge && !WebGPUMeshInstanceUtil._warnedNoCPUCopy) {
            WebGPUMeshInstanceUtil._warnedNoCPUCopy = true;
            console.warn('WebGPU: GPU batch big-buffer merge skipped: source buffer CPU copy is not retained (keepCPUData=false or released). Falling back to original buffers.');
        }
        if (canMerge) {
            let v2 = Vector2.TEMP;
            let info = MergeMeshUtil.getMergeInfo(oriGeometry, newGeometry, v2);
            vertexArray = [info.vertexBuffer];
            indexBuffer = info.indexBuffer;
            oneBatchMark._Geo_IndexOffset = v2.x + oneBatchMark._Geo_IndexOriOffset;
        } else {
            vertexArray = oriBufferState._vertexBuffers.slice();
            indexBuffer = oriGeometry.bufferState._bindedIndexBuffer;
        }

        let worldMatVertex = stateInfo.worldInstanceVB;

        vertexArray.push(worldMatVertex);
        switch (renderType) {
            case BaseRenderType.MeshRender:
                let instanceLightMapVertexBuffer = stateInfo.lightmapScaleOffsetVB;
                vertexArray.push(instanceLightMapVertexBuffer);
                break;
            case BaseRenderType.SimpleSkinRender:
                let simpleAnimatorVertexBuffer = stateInfo.simpleAnimatorVB;
                vertexArray.push(simpleAnimatorVertexBuffer);
                break;
        }
        stateInfo.state.applyState(vertexArray, indexBuffer);
    }
}


export class SingleLeakList<T> {
    elements: Array<T> = [];



    leakIndexList: Array<number> = [];

    /**
     * @zh 添加元素并返回其索引。
     * @en Add an element and return its index.
     * @param element 要添加的元素。
     * @param element The element to add.
     */
    add(element: T): number {
        let index = this.elements.indexOf(element);
        if (index != -1 && this.leakIndexList.indexOf(index) == -1)
            return index;

        if (this.leakIndexList.length >= 1) {
            index = this.leakIndexList.pop();
            this.elements[index] = element;
        } else {
            index = this.elements.length;
            this.elements.push(element);
        }
        return index;
    }

    /**
     * @zh 删除元素并将其索引加入可复用列表。
     * @en Remove an element and push its index into the reusable list.
     * @param element 要删除的元素。
     * @param element The element to remove.
     */
    remove(element: T) {
        let index = this.elements.indexOf(element);
        if (index != -1 && this.leakIndexList.indexOf(index) == -1) {
            this.leakIndexList.push(index);
            this.elements[index] = null as any;
        }

    }

    /**
     * @zh 查找元素索引，若已回收返回 -1。
     * @en Find the index of an element, return -1 if it has been recycled.
     * @param element 要查找的元素。
     * @param element The element to find.
     */
    indexof(element: T) {
        let index = this.elements.indexOf(element);
        if (index != -1 && this.leakIndexList.indexOf(index) == -1)
            return index;
        else {
            return -1;
        }
    }

    /**
     * @zh 释放所有资源引用。
     * @en Release all references.
     */
    release() {
        this.elements = null;
        this.leakIndexList = null;
    }
}

/**
 * @zh WebGPU 合批渲染队列，包含不透明和透明渲染队列以及排序控制。
 * @en WebGPU batch rendering queue, containing opaque and transparent queues with sorting control.
 */
export class WebGPUBatchQueue implements IModuleAgentResource {
    /**
     * @zh 不透明渲染队列。
     * @en Opaque render queue.
     */
    opaqueQueue: RenderListQueue;
    /**
     * @zh 不透明渲染元素列表（内部使用）。
     * @en Opaque render element list (internal use).
     */
    opaqueList: FastSinglelist<WebGPURenderElement3D>;
    /**
     * @zh 透明渲染队列。
     * @en Transparent render queue.
     */
    transparentQueue: RenderListQueue;
    /**
     * @zh 透明渲染元素列表（内部使用）。
     * @en Transparent render element list (internal use).
     */
    transparentList: FastSinglelist<WebGPURenderElement3D>;
    /**
     * @zh 是否自定义不透明排序。
     * @en Whether to use custom opaque sorting.
     */
    opaqueCustomSort: boolean = true;
    /**
     * @zh 是否自定义透明排序。
     * @en Whether to use custom transparent sorting.
     */
    transCustomSort: boolean = false;

    /**
     * @zh 创建批次渲染队列。
     * @en Create a batch rendering queue.
     * @param createTransList 是否创建透明队列。
     * @param createTransList Whether to create a transparent queue.
     */
    constructor(createTransList: boolean) {
        this.opaqueQueue = new RenderListQueue(false)
        this.opaqueList = this.opaqueQueue.elements as FastSinglelist<WebGPURenderElement3D>;
        if (createTransList) {
            this.transparentQueue = new RenderListQueue(true);
            this.transparentList = this.transparentQueue.elements as FastSinglelist<WebGPURenderElement3D>;
        }
    }

    /**
     * @zh 清空队列中缓存的渲染元素列表。
     * @en Clear cached render element lists in the queues.
     */
    clearList() {
        this.opaqueList.length = 0;
        this.transparentList && (this.transparentList.length = 0);
    }

    /**
     * @zh 释放队列资源并销毁内部对象。
     * @en Release queue resources and destroy internal objects.
     */
    release() {
        if (this.transparentList) {
            this.transparentQueue.destroy();
            this.transparentList = null;
        }

        this.opaqueQueue.destroy();
        this.opaqueList = null;
    }
}


/**
 * @zh 渲染节点自定义数据，用于跟踪当前节点的合批状态及裁剪相关信息。
 * @en Custom data for a render node, tracking batching state and culling information.
 */
export class renderNodeCustomData {
    /**
     * @zh 是否所有渲染元素均参与合批。
     * @en Whether all render elements are batched.
     */
    allBatch: boolean;
    /**
     * @zh 是否存在已合批的元素。
     * @en Whether there are any batched elements.
     */
    hasBatch: boolean;
    /**
     * @zh 当前裁剪通道索引。
     * @en Current cull pass index.
     */
    cullPassIndex: number;
    /**
     * @zh 合批记录列表。
     * @en List of batch records.
     */
    batchRecoards: batchRecoard[];
    /**
     * @zh 裁剪掩码。
     * @en Culling mask.
     */
    cullMask: number;
    constructor() {

    }
    /**
     * @zh 初始化自身数据。
     * @en Initialize the custom data state.
     */
    _initData() {
        this.allBatch = true;
        this.hasBatch = false;
        this.cullPassIndex = -1;
        this.batchRecoards = [];
    }

    /**
     * @zh 判断是否需要重新进行裁剪。
     * @en Determine whether culling needs to be performed again.
     * @param updateMark 当前帧或更新标记。
     * @param updateMark Current frame or update mark.
     */
    needCull(updateMark: number): boolean {
        if (this.allBatch) {//如果全能合批，判断每一个是否都合批过
            for (var i = 0; i < this.batchRecoards.length; i++) {
                if (this.batchRecoards[i].batchMark.cullUpdateMark != updateMark)
                    return true
            }
            return false
        } else {
            return true;
        }
    }
}

/**
 * @zh 单个合批记录，用于缓存元素的合批状态。
 * @en A single batch record used to cache an element's batching state.
 */
export class batchRecoard {
    /**
     * @zh 当前元素是否可合批。
     * @en Whether the element can be batched.
     */
    canBatch: boolean;
    /**
     * @zh 合批标记信息。
     * @en Batching mark information.
     */
    batchMark: OneBatchMark;
    /**
     * @zh 对应的渲染元素。
     * @en The corresponding render element.
     */
    renderElement: WebGPURenderElement3D;
}

/**
 * @zh 用于填充 GPU 裁剪数据的帮助类。
 * @en Helper class for filling GPU culling data.
 */
export class WebGPUBatch_CullDataSet {

    /**
     * @zh 将裁剪平面数据写入指定的 Float32Array。
     * @en Write a culling plane into a Float32Array at the given index.
     * @param plane 需要写入的裁剪平面。
     * @param index 写入的起始位置索引（float 单位）。
     * @param data 目标数据数组。
     * @param plane The culling plane to write.
     * @param index The start index in the float array.
     * @param data The target float array.
     */
    static fillPlaneCullData(plane: Plane, index: number, data: Float32Array) {
        data[index] = plane.normal.x;
        data[index + 1] = plane.normal.y;
        data[index + 2] = plane.normal.z;
        data[index + 3] = plane.distance;
    }

    /**
     * @zh 使用相机裁剪信息填充裁剪数据（包含视锥体和相机位置）。
     * @en Fill culling data from camera cull info (frustum planes and camera position).
     * @param cameraCullInfo 相机裁剪信息。
     * @param index 写入的起始位置索引（float 单位）。
     * @param data 目标 float 数据数组。
     * @param dataUint32 目标 uint32 数据数组（用于标记）。
     * @param cameraCullInfo Camera cull info.
     * @param index The start index in the float array.
     * @param data Target float array.
     * @param dataUint32 Target uint32 array (for flags).
     */
    static fillCameraCullData(cameraCullInfo: CameraCullInfo, index: number, data: Float32Array, dataUint32: Uint32Array) {
        let boundFrustum = cameraCullInfo.boundFrustum;
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.near, index + 0, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.far, index + 4, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.left, index + 8, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.right, index + 12, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.top, index + 16, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.bottom, index + 20, data);
        let cameraPos = cameraCullInfo.position;
        data[index + 24] = cameraPos.x;
        data[index + 25] = cameraPos.y;
        data[index + 26] = cameraPos.z;

        dataUint32[index + 28] = 1;//need Cull
        dataUint32[index + 29] = 1;//need Range
        dataUint32[index + 30] = 0;//is shadow
        dataUint32[index + 31] = cameraCullInfo.cullingMask;//cullMask
    }

    /**
     * @zh 使用方向光裁剪信息填充裁剪数据（包含裁剪平面 + 光源位置 + 阴影标记）。
     * @en Fill culling data from directional light cull info (including planes, light position and shadow flag).
     * @param cullInfo 方向光裁剪信息。
     * @param index 写入的起始位置索引（float 单位）。
     * @param data 目标 float 数据数组。
     * @param dataUint32 目标 uint32 数据数组（用于标记）。
     * @param cullInfo Directional light cull info.
     * @param index The start index in the float array.
     * @param data Target float array.
     * @param dataUint32 Target uint32 array (for flags).
     */
    static fillDirCullData(cullInfo: ShadowCullInfo, index: number, data: Float32Array, dataUint32: Uint32Array) {
        let planes = cullInfo.cullPlanes;
        WebGPUBatch_CullDataSet.fillPlaneCullData(planes[0], index + 0, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(planes[1], index + 4, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(planes[2], index + 8, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(planes[3], index + 12, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(planes[4], index + 16, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(planes[5], index + 20, data);
        let cameraPos = cullInfo.cameraPosition;
        data[index + 24] = cameraPos.x;
        data[index + 25] = cameraPos.y;
        data[index + 26] = cameraPos.z;

        dataUint32[index + 28] = 1;//need Cull
        dataUint32[index + 29] = 1;//need Range
        dataUint32[index + 30] = 1;//1 is shadow /0 need cullMask
        dataUint32[index + 31] = 0;
    }

    /**
     * @zh 填充不进行裁剪的标记数据（用于跳过裁剪）。
     * @en Fill data indicating no culling should be performed (skip culling).
     * @param index 写入的起始位置索引（float 单位）。
     * @param dataUint32 目标 uint32 数据数组（用于标记）。
     * @param index The start index in the float array.
     * @param dataUint32 Target uint32 array (for flags).
     */
    static fillNOCullData(index: number, dataUint32: Uint32Array) {
        dataUint32[index + 28] = 0;//need Cull
        dataUint32[index + 29] = 0;//need Range
        dataUint32[index + 30] = 0;//1 is shadow /0 need cullMask
        dataUint32[index + 31] = 0;
    }

    /**
     * @zh 使用聚光灯裁剪信息填充裁剪数据（视锥体 + 相机位置 + 阴影标记）。
     * @en Fill culling data from spot light cull info (frustum + camera position + shadow flag).
     * @param spotCullInfo 聚光灯裁剪信息。
     * @param index 写入的起始位置索引（float 单位）。
     * @param data 目标 float 数据数组。
     * @param dataUint32 目标 uint32 数据数组（用于标记）。
     * @param spotCullInfo Spot light cull info.
     * @param index The start index in the float array.
     * @param data Target float array.
     * @param dataUint32 Target uint32 array (for flags).
     */
    static fillSpotCullData(spotCullInfo: CameraCullInfo, index: number, data: Float32Array, dataUint32: Uint32Array) {
        let boundFrustum = spotCullInfo.boundFrustum;
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.near, index + 0, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.far, index + 4, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.left, index + 8, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.right, index + 12, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.top, index + 16, data);
        WebGPUBatch_CullDataSet.fillPlaneCullData(boundFrustum.bottom, index + 20, data);
        let cameraPos = spotCullInfo.position;
        data[index + 24] = cameraPos.x;
        data[index + 25] = cameraPos.y;
        data[index + 26] = cameraPos.z;

        dataUint32[index + 28] = 1;//need Cull
        dataUint32[index + 29] = 0;//need Range
        dataUint32[index + 30] = 1;//is shadow
        dataUint32[index + 31] = 0;//cullMask
    }

    /**
     * @zh 通用相机裁剪逻辑（内部使用），根据相机视锥判断 RenderNode 是否可渲染，并将其元素分类到不透明/透明列表中。
     * @en Common camera culling logic (internal), determines whether a RenderNode is renderable by the camera frustum and sorts its render elements into opaque/transparent lists.
     * @param cameraCullInfo 相机裁剪信息。
     * @param count 要处理的节点数量。
     * @param context 渲染上下文。
     * @param list 待裁剪的节点列表。
     * @param opaqueList 结果不透明列表。
     * @param transparent 结果透明列表。
     * @param cullOutResoult 裁剪结果对象。
     * @param cameraCullInfo Camera cull info.
     * @param count Number of nodes to process.
     * @param context Render context.
     * @param list List of render nodes to cull.
     * @param opaqueList Result opaque list.
     * @param transparent Result transparent list.
     * @param cullOutResoult Culling result object.
     */
    static _commonCullByCameraCullInfo(cameraCullInfo: CameraCullInfo, count: number, context: IRenderContext3D, list: SingletonList<WebGPUBaseRenderNode>, opaqueList: SingletonList<WebGPURenderElement3D>, transparent: SingletonList<WebGPURenderElement3D>, cullOutResoult: WebGPUMeshBatchCPUCullResult) {
        const boundFrustum = cameraCullInfo.boundFrustum;
        const cullMask = cameraCullInfo.cullingMask;
        const staticMask = cameraCullInfo.staticMask;
        let render: WebGPUBaseRenderNode;
        let canPass: boolean;
        let updateMask = context.cameraUpdateMask;
        let listElements: Array<WebGPUBaseRenderNode> = list.elements;
        for (let i = 0; i < count; i++) {
            render = listElements[i];
            canPass = ((1 << render.layer) & cullMask) != 0 && (render.renderbitFlag == 0);
            let customData = render.customData as renderNodeCustomData;
            // if (canPass && customData.needCull(updateMask)) {
            if (canPass && render._needRender(boundFrustum)) {
                let distance = render.distanceForSort = Vector3.distanceSquared(render.bounds._imp.getCenter(), cameraCullInfo.position);
                if (render.visibalRangeBit == 0 || (distance > render.visibalMin && distance < render.visibalMax)) {
                    render._renderUpdatePre(context);
                    if (render.renderNodeType == BaseRenderType.SkinnedMeshRender) {
                        cullOutResoult.forwardNeedUpdateNode.add(render);
                    }
                    let element: WebGPURenderElement3D;
                    const elements = render.renderelements as WebGPURenderElement3D[];
                    let recoards = (render.customData as renderNodeCustomData).batchRecoards;
                    for (let j = 0, len = elements.length; j < len; j++) {
                        element = elements[j];
                        let recoard = recoards[j];
                        if (recoard.canBatch && recoard.batchMark.canBatch) {
                            recoard.batchMark.cullUpdateMark = updateMask;
                            // continue;
                        }
                        if (element.materialRenderQueue > 2500)
                            transparent.add(element);
                        else opaqueList.add(element);
                    }
                }
            }
            // }
        }
    }

    /**
     * @zh 使用相机裁剪信息进行合批裁剪（动态/静态/预合批）。
     * @en Perform batching culling using camera cull info (dynamic/static/one-batch pre-pass).
     * @param cameraCullInfo 相机裁剪信息。
     * @param cullNodeManager 裁剪节点管理器。
     * @param cullOutResoult 裁剪结果对象。
     * @param transparent 透明物体渲染队列。
     * @param context 渲染上下文。
     * @param cameraCullInfo Camera cull info.
     * @param cullNodeManager Cull node manager.
     * @param cullOutResoult Culling result object.
     * @param transparent Transparent render queue.
     * @param context Render context.
     */
    static cullByCameraCullInfo2(cameraCullInfo: CameraCullInfo, cullNodeManager: WebGPUMeshBatchCPUCullNodeList, cullOutResoult: WebGPUMeshBatchCPUCullResult, transparent: RenderListQueue, context: IRenderContext3D) {
        let list: SingletonList<WebGPUBaseRenderNode>;
        let opaqueRes: FastSinglelist<WebGPURenderElement3D>;
        let transRes: FastSinglelist<WebGPURenderElement3D>;
        //dynamic
        list = cullNodeManager._dynamicCullList;
        opaqueRes = cullOutResoult._dynamicCullResult;
        transRes = transparent.elements as FastSinglelist<WebGPURenderElement3D>;
        cullOutResoult.forwardNeedUpdateNode.clear();
        WebGPUBatch_CullDataSet._commonCullByCameraCullInfo(cameraCullInfo, list.length, context, list, opaqueRes, transRes, cullOutResoult);
        //static
        if (cullOutResoult.needCullStatic) {
            list = cullNodeManager._staticCullList;
            opaqueRes = cullOutResoult._staticOpaqueCullResult;
            opaqueRes.clear();
            transRes = cullOutResoult._staticTransCullResult;
            transRes.clear();
            WebGPUBatch_CullDataSet._commonCullByCameraCullInfo(cameraCullInfo, list.length, context, list, opaqueRes, transRes, cullOutResoult);
        }
        //oneBathPre
        list = cullNodeManager._oneBatchCullList;
        opaqueRes = cullOutResoult._tempList;
        transRes = cullOutResoult._tempList;
        WebGPUBatch_CullDataSet._commonCullByCameraCullInfo(cameraCullInfo, list.length, context, list, opaqueRes, transRes, cullOutResoult);
    }

    /**
     * @zh 通用方向光阴影裁剪逻辑（内部使用），判定哪些渲染节点需要参与阴影渲染。
     * @en Common directional light shadow culling logic (internal), determining which render nodes should participate in shadow rendering.
     */
    static _commonCullByDirectLightShadow(shadowCullInfo: ShadowCullInfo, list: SingletonList<WebGPUBaseRenderNode>, count: number, opaqueList: SingletonList<WebGPURenderElement3D>, context: IRenderContext3D, cullOutResoult: WebGPUMeshBatchCPUCullResult): void {
        let updateMask = context.cameraUpdateMask;
        let elements: Array<WebGPUBaseRenderNode> = list.elements;
        for (let i = 0; i < count; i++) {
            const render = elements[i];
            let customData = render.customData as renderNodeCustomData;
            customData.cullMask = updateMask;
            if (render.shadowCullPass()) {
                if (FrustumCulling.cullingRenderBounds(render.bounds, shadowCullInfo)) {
                    let distance = render.distanceForSort = Vector3.distanceSquared(render.bounds._imp.getCenter(), shadowCullInfo.cameraPosition);
                    if (render.visibalRangeBit == 0 || (distance > render.visibalMin && distance < render.visibalMax)) {
                        render._renderUpdatePre(context);
                        if (render.renderNodeType == BaseRenderType.SkinnedMeshRender) {
                            cullOutResoult.forwardNeedUpdateNode.add(render);
                        }
                        let element: WebGPURenderElement3D;
                        const elements = render.renderelements as WebGPURenderElement3D[];
                        let recoards = (render.customData as renderNodeCustomData).batchRecoards;
                        for (let j = 0, len = elements.length; j < len; j++) {
                            element = elements[j];
                            let recoard = recoards[j];
                            if (recoard.canBatch && recoard.batchMark.canBatch) {
                                recoard.batchMark.cullUpdateMark = updateMask;
                                continue;
                            }
                            if (element.materialRenderQueue < 2500)
                                opaqueList.add(element);
                        }
                    }
                }
            }
        }
    }

    /**
     * @zh 使用方向光阴影信息进行合批裁剪（动态/静态/预合批）。
     * @en Perform batching culling using directional light shadow info (dynamic/static/one-batch pre-pass).
     */
    static cullDirectLightShadow2(shadowCullInfo: ShadowCullInfo, cullNodeManager: WebGPUMeshBatchCPUCullNodeList, cullOutResoult: WebGPUMeshBatchCPUCullResult,
        context: IRenderContext3D) {
        let list: SingletonList<WebGPUBaseRenderNode>;
        let opaqueRes: FastSinglelist<WebGPURenderElement3D>;
        cullOutResoult.forwardNeedUpdateNode.clear();
        //dynamic
        list = cullNodeManager._dynamicCullList;
        opaqueRes = cullOutResoult._dynamicCullResult;
        WebGPUBatch_CullDataSet._commonCullByDirectLightShadow(shadowCullInfo, list, list.length, opaqueRes, context, cullOutResoult);
        //static
        if (cullOutResoult.needCullStatic) {
            list = cullNodeManager._staticCullList;
            opaqueRes = cullOutResoult._staticOpaqueCullResult;
            opaqueRes.clear();
            WebGPUBatch_CullDataSet._commonCullByDirectLightShadow(shadowCullInfo, list, list.length, opaqueRes, context, cullOutResoult);
        }
        //oneBathPre
        list = cullNodeManager._oneBatchCullList;
        opaqueRes = cullOutResoult._tempList;
        WebGPUBatch_CullDataSet._commonCullByDirectLightShadow(shadowCullInfo, list, list.length, opaqueRes, context, cullOutResoult);

    }

    /**
     * @zh 使用聚光灯阴影信息进行合批裁剪（动态/静态/预合批）。
     * @en Perform batching culling using spot light shadow info (dynamic/static/one-batch pre-pass).
     * @param spotCullInfo 聚光灯阴影裁剪信息。
     * @param cullNodeManager 裁剪节点管理器。
     * @param cullOutResoult 裁剪结果对象。
     * @param context 渲染上下文。
     * @param spotCullInfo Spot light shadow cull info.
     * @param cullNodeManager Cull node manager.
     * @param cullOutResoult Culling result object.
     * @param context Render context.
     */
    static cullSpotLightShadow2(spotCullInfo: CameraCullInfo, cullNodeManager: WebGPUMeshBatchCPUCullNodeList, cullOutResoult: WebGPUMeshBatchCPUCullResult, context: IRenderContext3D) {
        let list: SingletonList<WebGPUBaseRenderNode>;
        let opaqueRes: FastSinglelist<WebGPURenderElement3D>;
        cullOutResoult.forwardNeedUpdateNode.clear();
        //dynamic
        list = cullNodeManager._dynamicCullList;
        opaqueRes = cullOutResoult._dynamicCullResult;
        WebGPUBatch_CullDataSet.cullSpotShadow(spotCullInfo, list, list.length, opaqueRes, context, cullOutResoult);
        //static
        if (cullOutResoult.needCullStatic) {
            list = cullNodeManager._staticCullList;
            opaqueRes = cullOutResoult._staticOpaqueCullResult;
            opaqueRes.clear();
            WebGPUBatch_CullDataSet.cullSpotShadow(spotCullInfo, list, list.length, opaqueRes, context, cullOutResoult);
        }
        //oneBathPre
        list = cullNodeManager._oneBatchCullList;
        opaqueRes = cullOutResoult._tempList;
        WebGPUBatch_CullDataSet.cullSpotShadow(spotCullInfo, list, list.length, opaqueRes, context, cullOutResoult);
    }

    /**
     * @zh 快速执行一次合批裁剪，判断当前批次中的任何一个节点是否可通过裁剪条件（相机/主光/聚光）。
     * @en Quickly perform a single batch cull pass, checking whether any node in the batch passes culling conditions (camera/direct/spot).
     * @param batch 待裁剪的合批标记。
     * @param cullMode 裁剪模式（相机/主光/聚光）。
     * @param cullData 裁剪信息对象。
     * @param cullMask 裁剪掩码，用于避免重复裁剪。
     * @param cullInfoIndex 裁剪信息索引。
     * @param batch The batch mark to cull.
     * @param cullMode Culling mode (camera/direct/spot).
     * @param cullData The culling info object.
     * @param cullMask Culling mask used to avoid repeated culls.
     * @param cullInfoIndex Culling info index.
     */
    static quickOneMarkBatchCull(batch: OneBatchMark, cullMode: BatchCullMode, cullData: any, cullMask: number, cullInfoIndex: number): boolean {
        //for循环判断 batch里面的每一个RenderElement的owner 是否在视锥中
        // customData.cullMask = updateMask;
        let cullElement = batch.batchRenderList.elements;
        let cullLength = batch.batchRenderList.length;
        switch (cullMode) {
            case BatchCullMode.Camera:
                let cullInfo = cullData as CameraCullInfo;
                const boundFrustum = cullData.boundFrustum;
                for (var i = 0; i < cullLength; i++) {
                    let owner = cullElement[i].owner;
                    if (owner.customData.cullMask == cullMask)
                        continue;
                    else
                        owner.customData.cullMask = cullMask;
                    let distance = owner.distanceForSort = Vector3.distanceSquared(owner.bounds._imp.getCenter(), cullInfo.position);
                    if (owner.visibalRangeBit == 0 || (distance > owner.visibalMin && distance < owner.visibalMax)) {
                        if (owner._needRender(boundFrustum)) {
                            batch.cullUpdateMark = cullMask;
                            const elements = owner.renderelements as WebGPURenderElement3D[];
                            if (elements.length > 1) {
                                let recoards = (owner.customData as renderNodeCustomData).batchRecoards;
                                for (let j = 0, len = elements.length; j < len; j++) {
                                    let recoard = recoards[j];
                                    if (recoard.canBatch && recoard.batchMark.canBatch) {
                                        recoard.batchMark.cullUpdateMark = cullMask;
                                    }
                                }
                            }
                            //放到第一位,下次一次命中的概率很高

                            if (batch.cullAdditionalInfo.preCameraCullNode) {
                                batch.owner._cacheCameraPreCullList.remove(batch.cullAdditionalInfo.preCameraCullNode);
                            }
                            batch.cullAdditionalInfo.preCameraCullNode = cullElement[i].owner;
                            batch.owner._cacheCameraPreCullList.add(cullElement[i].owner)

                            return true;
                        }
                    }
                }
                break;
            case BatchCullMode.DirectLight:
                let dirCullInfo = cullData as ShadowCullInfo;

                for (var i = 0; i < cullLength; i++) {
                    let owner = cullElement[i].owner;
                    if (owner.customData.cullMask == cullMask)
                        continue;
                    else
                        owner.customData.cullMask = cullMask;
                    let distance = owner.distanceForSort = Vector3.distanceSquared(owner.bounds._imp.getCenter(), dirCullInfo.cameraPosition);
                    if (owner.visibalRangeBit == 0 || (distance > owner.visibalMin && distance < owner.visibalMax)) {
                        if (FrustumCulling.cullingRenderBounds(owner.bounds, dirCullInfo)) {
                            batch.cullUpdateMark = cullMask;
                            const elements = owner.renderelements as WebGPURenderElement3D[];
                            if (elements.length > 1) {
                                let recoards = (owner.customData as renderNodeCustomData).batchRecoards;
                                for (let j = 0, len = elements.length; j < len; j++) {
                                    let recoard = recoards[j];
                                    if (recoard.canBatch && recoard.batchMark.canBatch) {
                                        recoard.batchMark.cullUpdateMark = cullMask;
                                    }
                                }
                            }
                            //放到第二位 下次命中的概率很高

                            if (batch.cullAdditionalInfo.preDirCullNode) {
                                batch.owner._cacheDirPreCullList.remove(batch.cullAdditionalInfo.preDirCullNode);
                            }
                            batch.cullAdditionalInfo.preDirCullNode = cullElement[i].owner;
                            batch.owner._cacheDirPreCullList.add(cullElement[i].owner)

                            return true;
                        }
                    }
                }
                break;
            case BatchCullMode.Spot:
                let spotCullInfo = cullData as CameraCullInfo;
                const spotBoundFrustum = cullData.boundFrustum;
                for (var i = 0; i < cullLength; i++) {
                    let owner = cullElement[i].owner;
                    if (owner.customData.cullMask == cullMask)
                        continue;
                    else
                        owner.customData.cullMask = cullMask;

                    if (owner._needRender(spotBoundFrustum)) {
                        batch.cullUpdateMark = cullMask;
                        const elements = owner.renderelements as WebGPURenderElement3D[];
                        if (elements.length > 1) {
                            let recoards = (owner.customData as renderNodeCustomData).batchRecoards;
                            for (let j = 0, len = elements.length; j < len; j++) {
                                let recoard = recoards[j];
                                if (recoard.canBatch && recoard.batchMark.canBatch) {
                                    recoard.batchMark.cullUpdateMark = cullMask;
                                }
                            }
                        }
                        //放到第一位,下次一次命中的概率很高
                        if (batch.cullAdditionalInfo.preSpotCullNode) {
                            batch.owner._cacheSpotPreCullList.remove(batch.cullAdditionalInfo.preSpotCullNode);
                        }
                        batch.cullAdditionalInfo.preSpotCullNode = cullElement[i].owner;
                        batch.owner._cacheSpotPreCullList.add(cullElement[i].owner)

                        return true;
                    }
                }

                break;
        }
        return false;
    }

    /**
     * @zh 聚光灯裁剪（仅用于阴影合批），将符合条件的渲染元素加入不透明列表。
     * @en Spot light culling (for shadow batching), adding eligible render elements to the opaque list.
     * @param cameraCullInfo 聚光灯裁剪信息。
     * @param list 渲染节点列表。
     * @param count 节点数量。
     * @param opaqueList 输出的不透明渲染元素列表。
     * @param context 渲染上下文。
     * @param cullOutResoult 裁剪结果对象。
     * @param cameraCullInfo Spot light cull info.
     * @param list List of render nodes.
     * @param count Number of nodes.
     * @param opaqueList Output opaque render element list.
     * @param context Render context.
     * @param cullOutResoult Culling result object.
     */
    static cullSpotShadow(cameraCullInfo: CameraCullInfo, list: SingletonList<WebGPUBaseRenderNode>,
        count: number, opaqueList: FastSinglelist<WebGPURenderElement3D>, context: IRenderContext3D, cullOutResoult: WebGPUMeshBatchCPUCullResult) {
        opaqueList.clear();
        const boundFrustum = cameraCullInfo.boundFrustum;
        for (let i = 0; i < count; i++) {
            const render = list.elements[i];
            if (render.shadowCullPass()) {
                let distance = render.distanceForSort = Vector3.distanceSquared(render.bounds._imp.getCenter(), cameraCullInfo.position);
                if (render.visibalRangeBit == 0 || (distance > render.visibalMin && distance < render.visibalMax)) {
                    if (render._needRender(boundFrustum)) {
                        render._renderUpdatePre(context);
                        if (render.renderNodeType == BaseRenderType.SkinnedMeshRender) {
                            cullOutResoult.forwardNeedUpdateNode.add(render);
                        }

                        let element: WebGPURenderElement3D;
                        const elements = render.renderelements as WebGPURenderElement3D[];
                        let recoards = (render.customData as renderNodeCustomData).batchRecoards;
                        for (let j = 0, len = elements.length; j < len; j++) {
                            element = elements[j];
                            let recoard = recoards[j];
                            if (recoard.canBatch && recoard.batchMark.canBatch) {
                                continue;
                            }
                            if (element.materialRenderQueue < 2500)
                                opaqueList.add(element);
                        }
                    }
                }
            }
        }
    }
}


/**
 * @zh 用于合并多个 Mesh 的顶点/索引数据到一个大缓冲区，避免频繁创建/切换缓冲区。
 * @en Used to merge multiple mesh vertex/index data into a big buffer, reducing buffer churn.
 */
export class BatchMergeVertexInfo {
    /**
     * @zh 顶点缓冲扩展步长。
     * @en Vertex buffer extension step.
     */
    static VertexBufferExtendCount = 100000;
    /**
     * @zh 索引缓冲扩展步长。
     * @en Index buffer extension step.
     */
    static IndexBufferExtendCount = 100000;
    /**
     * @zh 大缓冲索引格式，统一使用 UInt32。
     * @en Index format for big buffers, always UInt32.
     */
    static indexFormat: IndexFormat = IndexFormat.UInt32;//大Buffer整体都用Uint32来取索引
    //key: vertex GlobalID,Value: vertex Start offset
    private _cacheVertexInfo: Map<number, number> = new Map();
    //key: index GlobalID,Value: index Start offset
    private _cacheIndexInfo: Map<number, number> = new Map();

    private _curVertexCount: number = 0;
    private _curIndexCount: number = 0;

    private _curMaxVertexCount: number = 0;
    private _curMaxIndexCount: number = 0;

    private _vertexData: Float32Array;
    private _indexData: Uint32Array;

    /**
     * @zh 合并后的顶点缓冲。
     * @en The merged vertex buffer.
     */
    vertexBuffer: WebGPUVertexBuffer;
    /**
     * @zh 合并后的索引缓冲。
     * @en The merged index buffer.
     */
    indexBuffer: WebGPUIndexBuffer;
    /**
     * @zh 顶点步长（Float 个数）。
     * @en Vertex stride (number of floats per vertex).
     */
    vertexStride: number;//一个顶点几个float

    /**
     * @zh 创建一个合并顶点信息对象。
     * @en Create a batch merge vertex info object.
     * @param vertexLength 初始顶点字节长度。
     * @param indexLength 初始索引字节长度。
     * @param oriVertex 原始顶点缓冲，用于获取顶点声明信息。
     * @param vertexLength Initial vertex buffer byte length.
     * @param indexLength Initial index buffer byte length.
     * @param oriVertex The original vertex buffer used to obtain vertex declaration.
     */
    constructor(vertexLength: number, indexLength: number, oriVertex: WebGPUVertexBuffer) {
        this.vertexStride = oriVertex.vertexDeclaration.vertexStride / 4;
        let needVertexCount = this._curMaxVertexCount = (((vertexLength / 4 / BatchMergeVertexInfo.VertexBufferExtendCount) | 0) + 1) * BatchMergeVertexInfo.VertexBufferExtendCount;
        let needIndexCount = this._curMaxIndexCount = (((indexLength / 4 / BatchMergeVertexInfo.IndexBufferExtendCount) | 0) + 1) * BatchMergeVertexInfo.IndexBufferExtendCount;
        this._vertexData = new Float32Array(needVertexCount * this.vertexStride);
        this._indexData = new Uint32Array(needIndexCount);
        this.vertexBuffer = new WebGPUVertexBuffer(BufferTargetType.ARRAY_BUFFER, BufferUsage.Dynamic);
        this.vertexBuffer.setDataLength(needVertexCount * this.vertexStride * 4);
        this.vertexBuffer.vertexDeclaration = oriVertex.vertexDeclaration;
        this.indexBuffer = new WebGPUIndexBuffer(BufferTargetType.ELEMENT_ARRAY_BUFFER, BufferUsage.Dynamic);
        this.indexBuffer._setIndexDataLength(needIndexCount * 4);
        this.indexBuffer.indexType = IndexFormat.UInt32;
    }

    /**
     * @zh 扩展索引缓冲区到至少指定元素个数。
     * @en Extend the index buffer to accommodate at least the specified number of indices.
     */
    private _extendIndexBuffer(count: number) {
        let needIndexCount = this._curMaxIndexCount = (((count / BatchMergeVertexInfo.IndexBufferExtendCount) | 0) + 1) * BatchMergeVertexInfo.IndexBufferExtendCount;
        this.indexBuffer._setIndexDataLength(needIndexCount * 4);
        let oldBuffer = this._indexData;
        this._indexData = new Uint32Array(needIndexCount);
        this._indexData.set(oldBuffer, 0);

    }

    /**
     * @zh 扩展顶点缓冲区到至少指定顶点个数。
     * @en Extend the vertex buffer to accommodate at least the specified number of vertices.
     */
    private _extendVertexBuffer(count: number) {
        let needVertexCount = this._curMaxVertexCount = (((count / BatchMergeVertexInfo.VertexBufferExtendCount) | 0) + 1) * BatchMergeVertexInfo.VertexBufferExtendCount;
        this.vertexBuffer.setDataLength(needVertexCount * this.vertexStride * 4);
        let oldBuffer = this._vertexData;
        this._vertexData = new Float32Array(needVertexCount * this.vertexStride);
        this._vertexData.set(oldBuffer, 0);

    }

    /**
     * @zh 向大缓冲区中添加一个 Mesh 的顶点/索引数据，并返回该 Mesh 在索引缓冲中的偏移。
     * @en Add a mesh's vertex/index data into the big buffer and return its index offset.
     * @param MergVertexBuffer 要合并的顶点缓冲。
     * @param MergeIndexBuffer 要合并的索引缓冲。
     * @param indexOffsetCount 输出索引偏移信息（x 分量为起始偏移）。
     * @param MergVertexBuffer The vertex buffer to merge.
     * @param MergeIndexBuffer The index buffer to merge.
     * @param indexOffsetCount Output index offset info (x component is start offset).
     */
    addMesh(MergVertexBuffer: WebGPUVertexBuffer, MergeIndexBuffer: WebGPUIndexBuffer, indexOffsetCount: Vector2): void {
        let needmergeVertex = false;
        let needMergeIndex = false;
        if (!this._cacheVertexInfo.has(MergVertexBuffer.globalId)) {
            needmergeVertex = true;
        }
        if (!this._cacheIndexInfo.has(MergeIndexBuffer.globalId)) {
            needMergeIndex = true;
        }
        if (!needmergeVertex && !needMergeIndex) {
            indexOffsetCount.x = this._cacheIndexInfo.get(MergeIndexBuffer.globalId);
            return;
        }
        // 仅未缓存（需要真正读取 CPU 副本）时才要求保留；已缓存的 mesh 之后即使释放也安全
        if (!MergVertexBuffer.buffer || !MergeIndexBuffer.buffer) {
            throw new Error('WebGPU BatchMergeVertexInfo.addMesh: source buffer CPU copy is not retained (keepCPUData=false or releaseCPUData() was called). Enable keepCPUData before upload to use big-buffer merge.');
        }
        if (needmergeVertex) {
            this._cacheVertexInfo.set(MergVertexBuffer.globalId, this._curVertexCount);
            let addVertexCount = MergVertexBuffer.buffer.byteLength / 4 / this.vertexStride;
            let needCount = this._curVertexCount + addVertexCount;
            let needExtendBuffer = false;
            if (needCount > this._curMaxVertexCount) {
                this._extendVertexBuffer(needCount);
                needExtendBuffer = true;
            }
            this._vertexData.set(new Float32Array(MergVertexBuffer.buffer), this._curVertexCount * this.vertexStride);
            if (needExtendBuffer) {
                this.vertexBuffer.setData(this._vertexData.buffer as ArrayBuffer, 0);
            } else {
                let vertexOffset = this._curVertexCount * this.vertexStride * 4;
                this.vertexBuffer.setData(this._vertexData.buffer as ArrayBuffer, vertexOffset, vertexOffset, addVertexCount * this.vertexStride * 4);
            }
            this._curVertexCount += addVertexCount;
        }

        if (needMergeIndex) {
            let vertexOffset = this._cacheVertexInfo.get(MergVertexBuffer.globalId);
            let indexByteScale = MergeIndexBuffer.indexType == IndexFormat.UInt16 ? 2 : 4;
            let addIndexCount = MergeIndexBuffer.getNativeBuffer()._byteLength / indexByteScale;
            let CopyIndexbuffer = IndexFormat.UInt16 ? new Uint16Array(MergeIndexBuffer.buffer, MergeIndexBuffer.bufferoffset) : new Uint32Array(MergeIndexBuffer.buffer, MergeIndexBuffer.bufferoffset);
            let needCount = this._curIndexCount + addIndexCount;
            let needExtendBuffer = false;
            if (needCount > this._curMaxIndexCount) {
                this._extendIndexBuffer(needCount);
                needExtendBuffer = true;
            }
            this._cacheIndexInfo.set(MergeIndexBuffer.globalId, this._curIndexCount);
            for (var i = 0; i < addIndexCount; i++) {
                this._indexData[this._curIndexCount + i] = CopyIndexbuffer[i] + vertexOffset;
            }
            if (needExtendBuffer) {
                this.indexBuffer.setData(this._indexData.buffer as ArrayBuffer, 0);
            } else {
                let indexoffset = this._curIndexCount * 4;
                this.indexBuffer.setData(this._indexData.buffer as ArrayBuffer, indexoffset, indexoffset, addIndexCount * 4);
            }
            this._curIndexCount += addIndexCount;
        }
        indexOffsetCount.x = this._cacheIndexInfo.get(MergeIndexBuffer.globalId);
        return null;
    }
}

/**
 * @zh 合并 Mesh 缓冲的工具类，主要用于 MeshRender 的顶点/索引合并。
 * @en Utility class for merging Mesh buffers, primarily used for MeshRender vertex/index merging.
 */
export class MergeMeshUtil {
    /**
     * @zh key: state cache ID，value: BatchMergeVertexInfo。
     * @en key: state cache ID, value: BatchMergeVertexInfo.
     */
    static vertexStateMap: Map<number, BatchMergeVertexInfo> = new Map();
    //这个只针对MeshRender的MeshBuffer合并
    /**
     * @zh 获取（或创建）用于合并的 BatchMergeVertexInfo，并附加到当前 Mesh 的缓存状态。
     * @en Get (or create) a BatchMergeVertexInfo for merging, and attach it to the mesh state cache.
     * @param mergeGeometry 需要合并的源几何体。
     * @param newGeoemtty 目标几何体，会被修改为使用 Uint32 索引格式。
     * @param outIndexOffsetCount 输出索引偏移，用于更新索引偏移量。
     * @param mergeGeometry Source geometry to merge.
     * @param newGeoemtty The target geometry, will be modified to use Uint32 index format.
     * @param outIndexOffsetCount Output index offset for updating offsets.
     */
    static getMergeInfo(mergeGeometry: WebGPURenderGeometry, newGeoemtty: WebGPURenderGeometry, outIndexOffsetCount: Vector2): BatchMergeVertexInfo {
        let stateInfo = mergeGeometry.getStateCacheID();
        let mergeVertex = mergeGeometry._bufferState._vertexBuffers[0];
        let mergeIndex = mergeGeometry._bufferState._bindedIndexBuffer;
        // 已进入合并路径说明源缓冲保留了 CPU 副本：保持 keepCPUData，之后重新上传仍会保留，避免合批中途失效
        mergeVertex.keepCPUData = true;
        mergeIndex.keepCPUData = true;
        let mergeInfo: BatchMergeVertexInfo;
        let indexByteScale = 1;
        if (mergeGeometry.indexFormat == IndexFormat.UInt16) {
            indexByteScale = 2;
        }
        mergeInfo = MergeMeshUtil.vertexStateMap.get(stateInfo);
        if (!mergeInfo) {
            mergeInfo = new BatchMergeVertexInfo(mergeVertex.getNativeBuffer()._size, mergeIndex.getNativeBuffer()._size * indexByteScale, mergeVertex);
            MergeMeshUtil.vertexStateMap.set(stateInfo, mergeInfo);
        } else {
            mergeInfo = MergeMeshUtil.vertexStateMap.get(stateInfo);
        }
        mergeInfo.addMesh(mergeVertex, mergeIndex, outIndexOffsetCount);
        newGeoemtty.indexFormat = IndexFormat.UInt32;
        return mergeInfo;
    }

    /**
     * @zh 获取（或创建）用于合并的 BatchMergeVertexInfo（无实例化），并附加到当前 Mesh 的缓存状态。
     * @en Get (or create) a BatchMergeVertexInfo for merging (no instancing), and attach it to the mesh state cache.
     * @param mergeGeometry 需要合并的源几何体。
     * @param outIndexOffsetCount 输出索引偏移，用于更新索引偏移量。
     * @param mergeGeometry Source geometry to merge.
     * @param outIndexOffsetCount Output index offset for updating offsets.
     */
    static getMergeInfoNoIns(mergeGeometry: WebGPURenderGeometry, outIndexOffsetCount: Vector2) {
        let stateInfo = mergeGeometry.getStateCacheID();
        let mergeVertex = mergeGeometry._bufferState._vertexBuffers[0];
        let mergeIndex = mergeGeometry._bufferState._bindedIndexBuffer;
        // 已进入合并路径说明源缓冲保留了 CPU 副本：保持 keepCPUData，之后重新上传仍会保留，避免合批中途失效
        mergeVertex.keepCPUData = true;
        mergeIndex.keepCPUData = true;
        let mergeInfo: BatchMergeVertexInfo;
        let indexByteScale = 1;
        if (mergeGeometry.indexFormat == IndexFormat.UInt16) {
            indexByteScale = 2;
        }
        mergeInfo = MergeMeshUtil.vertexStateMap.get(stateInfo);
        if (!mergeInfo) {
            mergeInfo = new BatchMergeVertexInfo(mergeVertex.getNativeBuffer()._size, mergeIndex.getNativeBuffer()._size * indexByteScale, mergeVertex);
            MergeMeshUtil.vertexStateMap.set(stateInfo, mergeInfo);
        } else {
            mergeInfo = MergeMeshUtil.vertexStateMap.get(stateInfo);
        }
        mergeInfo.addMesh(mergeVertex, mergeIndex, outIndexOffsetCount);
        return mergeInfo;
    }

}

/**
 * @zh 批次渲染元素排序工具，提供内存友好的原地快速排序。
 * @en Sorting utilities for batch render elements, providing in-place quicksort.
 */
export class BatchAgentSortUtil {
    /**
     * @zh 分区元素数量小于该阈值时改用插入排序。
     * @en Ranges smaller than this threshold are sorted with insertion sort.
     */
    private static readonly _INSERTION_THRESHOLD: number = 16;

    /**
     * @zh 按 `materialRenderQueue` 原地排序 - 更节省内存，时间复杂度 O(n log n)。
     * @en Sorts in place by `materialRenderQueue` - memory efficient, O(n log n) complexity.
     * @param arr 要排序的元素数组。
     * @param low 排序起始索引。
     * @param high 排序结束索引。
     * @param arr Array of elements to sort.
     * @param low Starting index for sort.
     * @param high Ending index for sort.
     */
    static quickSortInPlace(arr: WebGPURenderElement3D[], low: number = 0, high: number = arr.length - 1): void {
        BatchAgentSortUtil._sort(arr, low, high, BatchAgentSortUtil.getPivot1);
    }

    /**
     * @zh 按 `getPivot2` 原地排序，在渲染队列之外进一步按几何与材质分组 - 时间复杂度 O(n log n)。
     * @en Sorts in place by `getPivot2`, grouping by geometry and material beyond the render queue - O(n log n) complexity.
     * @param arr 要排序的元素数组。
     * @param low 排序起始索引。
     * @param high 排序结束索引。
     * @param arr Array of elements to sort.
     * @param low Starting index for sort.
     * @param high Ending index for sort.
     */
    static quickSortInPlace2(arr: WebGPURenderElement3D[], low: number = 0, high: number = arr.length - 1): void {
        BatchAgentSortUtil._sort(arr, low, high, BatchAgentSortUtil.getPivot2);
    }

    /**
     * @zh 计算排序 pivot 值。
     * @en Compute the pivot value for sorting.
     * @param arr 用于计算 pivot 的渲染元素。
     */
    private static getPivot1(arr: WebGPURenderElement3D): number {
        return arr.materialRenderQueue;
    }

    /**
     * @zh 计算排序 pivot 值。
     * @en Compute the pivot value for sorting.
     * @param arr 用于计算 pivot 的渲染元素。
     */
    private static getPivot2(arr: WebGPURenderElement3D): number {
        return arr.materialRenderQueue + arr.geometry._bufferState.stateCacheID + arr.materialId;
    }

    /**
     * @zh 三路划分快速排序。等值元素一趟归入中段，因此渲染队列大量重复时退化为 O(n)；
     * 每轮只递归较小的一侧，较大的一侧就地迭代，递归深度不超过 O(log n)。
     * @en Three-way partition quicksort. Equal keys collapse into the middle segment in a single pass,
     * so heavily duplicated render queues degrade to O(n); only the smaller side recurses while the
     * larger side iterates in place, bounding recursion depth to O(log n).
     * @param arr 待排序数组。
     * @param low 排序起始索引。
     * @param high 排序结束索引。
     * @param keyOf 排序键的计算方式。
     */
    private static _sort(arr: WebGPURenderElement3D[], low: number, high: number, keyOf: (element: WebGPURenderElement3D) => number): void {
        while (low < high) {
            if (high - low < BatchAgentSortUtil._INSERTION_THRESHOLD) {
                BatchAgentSortUtil._insertionSort(arr, low, high, keyOf);
                return;
            }

            const pivot = keyOf(arr[BatchAgentSortUtil._medianOfThree(arr, low, high, keyOf)]);

            // 划分为 [low, lt) < pivot、[lt, gt] == pivot、(gt, high] > pivot
            let lt = low, i = low, gt = high;
            while (i <= gt) {
                const key = keyOf(arr[i]);
                if (key < pivot) {
                    const temp = arr[i];
                    arr[i] = arr[lt];
                    arr[lt] = temp;
                    lt++;
                    i++;
                } else if (key > pivot) {
                    const temp = arr[i];
                    arr[i] = arr[gt];
                    arr[gt] = temp;
                    gt--;
                } else i++;
            }

            if (lt - low < high - gt) {
                BatchAgentSortUtil._sort(arr, low, lt - 1, keyOf);
                low = gt + 1;
            } else {
                BatchAgentSortUtil._sort(arr, gt + 1, high, keyOf);
                high = lt - 1;
            }
        }
    }

    /**
     * @zh 取首、中、尾三个元素排序键的中位数索引，避免已排序输入退化。
     * @en Returns the index of the median key among the first, middle and last elements, avoiding degradation on sorted input.
     * @param arr 待排序数组。
     * @param low 分区起始索引。
     * @param high 分区结束索引。
     * @param keyOf 排序键的计算方式。
     */
    private static _medianOfThree(arr: WebGPURenderElement3D[], low: number, high: number, keyOf: (element: WebGPURenderElement3D) => number): number {
        const mid = low + ((high - low) >> 1);
        const a = keyOf(arr[low]), b = keyOf(arr[mid]), c = keyOf(arr[high]);
        if (a < b) {
            if (b < c) return mid;
            return a < c ? high : low;
        }
        if (a < c) return low;
        return b < c ? high : mid;
    }

    /**
     * @zh 对小分区做插入排序。
     * @en Insertion sort for small ranges.
     * @param arr 待排序数组。
     * @param low 分区起始索引。
     * @param high 分区结束索引。
     * @param keyOf 排序键的计算方式。
     */
    private static _insertionSort(arr: WebGPURenderElement3D[], low: number, high: number, keyOf: (element: WebGPURenderElement3D) => number): void {
        for (let i = low + 1; i <= high; i++) {
            const current = arr[i];
            const key = keyOf(current);
            let j = i - 1;
            while (j >= low && keyOf(arr[j]) > key) {
                arr[j + 1] = arr[j];
                j--;
            }
            arr[j + 1] = current;
        }
    }
}
