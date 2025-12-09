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
export interface WebGPUInstanceStateInfo {
    state: WebGPUBufferState;
    worldInstanceVB?: WebGPUVertexBuffer;
    simpleAnimatorVB?: WebGPUVertexBuffer;
    lightmapScaleOffsetVB?: WebGPUVertexBuffer;
}


export class WebGPUMeshInstanceUtil {
    static mergeBigBuffer: boolean = true;
    //最开始绑定InstanceBufferState
    static getInstanceBufferState(stateInfo: WebGPUInstanceStateInfo, renderType: number, oriGeometry: WebGPURenderGeometry, newGeometry: WebGPURenderGeometry, oneBatchMark: OneBatchMark) {

        if (!stateInfo.state)
            stateInfo.state = new WebGPUBufferState();
        const oriBufferState = oriGeometry.bufferState;
        let vertexArray: WebGPUVertexBuffer[];
        let indexBuffer: WebGPUIndexBuffer;
        if (WebGPUMeshInstanceUtil.mergeBigBuffer) {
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

    remove(element: T) {
        let index = this.elements.indexOf(element);
        if (index != -1 && this.leakIndexList.indexOf(index) == -1) {
            this.leakIndexList.push(index);
            this.elements[index] = null as any;
        }

    }

    indexof(element: T) {
        let index = this.elements.indexOf(element);
        if (index != -1 && this.leakIndexList.indexOf(index) == -1)
            return index;
        else {
            return -1;
        }
    }

    release() {
        this.elements = null;
        this.leakIndexList = null;
    }
}

export class WebGPUBatchQueue implements IModuleAgentResource {
    opaqueQueue: RenderListQueue;
    opaqueList: FastSinglelist<WebGPURenderElement3D>;
    transparentQueue: RenderListQueue;
    transparentList: FastSinglelist<WebGPURenderElement3D>;
    opaqueCustomSort: boolean = true;
    transCustomSort: boolean = false;

    constructor(createTransList: boolean) {
        this.opaqueQueue = new RenderListQueue(false)
        this.opaqueList = this.opaqueQueue.elements as FastSinglelist<WebGPURenderElement3D>;
        if (createTransList) {
            this.transparentQueue = new RenderListQueue(true);
            this.transparentList = this.transparentQueue.elements as FastSinglelist<WebGPURenderElement3D>;
        }
    }

    clearList() {
        this.opaqueList.length = 0;
        this.transparentList && (this.transparentList.length = 0);
    }

    release() {
        if (this.transparentList) {
            this.transparentQueue.destroy();
            this.transparentList = null;
        }

        this.opaqueQueue.destroy();
        this.opaqueList = null;
    }
}


export class renderNodeCustomData {
    allBatch: boolean;
    hasBatch: boolean;
    cullPassIndex: number;
    batchRecoards: batchRecoard[];
    cullMask: number;
    constructor() {

    }
    //初始化数据
    _initData() {
        this.allBatch = true;
        this.hasBatch = false;
        this.cullPassIndex = -1;
        this.batchRecoards = [];
    }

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

export class batchRecoard {
    canBatch: boolean;
    batchMark: OneBatchMark;
    renderElement: WebGPURenderElement3D;
}


export class WebGPUBatch_CullDataSet {

    static fillPlaneCullData(plane: Plane, index: number, data: Float32Array) {
        data[index] = plane.normal.x;
        data[index + 1] = plane.normal.y;
        data[index + 2] = plane.normal.z;
        data[index + 3] = plane.distance;
    }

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

    static fillNOCullData(index: number, dataUint32: Uint32Array) {
        dataUint32[index + 28] = 0;//need Cull
        dataUint32[index + 29] = 0;//need Range
        dataUint32[index + 30] = 0;//1 is shadow /0 need cullMask
        dataUint32[index + 31] = 0;
    }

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
     * @param cameraCullInfo
     * @param lists
     * @param opaqueList
     * @param transparent
     * @param context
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
      * 方向光源裁剪
      * @param shadowCullInfo
      * @param lists
      * @param opaqueList
      * @param context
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
     * 聚光灯裁剪
     * @param cameraCullInfo 
     * @param list 
     * @param count 
     * @param opaqueList 
     * @param context 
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

export class BatchMergeVertexInfo {
    static VertexBufferExtendCount = 100000;
    static IndexBufferExtendCount = 100000;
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

    vertexBuffer: WebGPUVertexBuffer;
    indexBuffer: WebGPUIndexBuffer;
    vertexStride: number;//一个顶点几个float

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

    private _extendIndexBuffer(count: number) {
        let needIndexCount = this._curMaxIndexCount = (((count / BatchMergeVertexInfo.IndexBufferExtendCount) | 0) + 1) * BatchMergeVertexInfo.IndexBufferExtendCount;
        this.indexBuffer._setIndexDataLength(needIndexCount * 4);
        let oldBuffer = this._indexData;
        this._indexData = new Uint32Array(needIndexCount);
        this._indexData.set(oldBuffer, 0);

    }

    private _extendVertexBuffer(count: number) {
        let needVertexCount = this._curMaxVertexCount = (((count / BatchMergeVertexInfo.VertexBufferExtendCount) | 0) + 1) * BatchMergeVertexInfo.VertexBufferExtendCount;
        this.vertexBuffer.setDataLength(needVertexCount * this.vertexStride * 4);
        let oldBuffer = this._vertexData;
        this._vertexData = new Float32Array(needVertexCount * this.vertexStride);
        this._vertexData.set(oldBuffer, 0);

    }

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
            let addIndexCount = MergeIndexBuffer.getNativeBuffer()._size / indexByteScale;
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
export class MergeMeshUtil {
    static vertexStateMap: Map<number, BatchMergeVertexInfo> = new Map();
    //这个只针对MeshRender的MeshBuffer合并
    static getMergeInfo(mergeGeometry: WebGPURenderGeometry, newGeoemtty: WebGPURenderGeometry, outIndexOffsetCount: Vector2): BatchMergeVertexInfo {
        let stateInfo = mergeGeometry.getStateCacheID();
        let mergeVertex = mergeGeometry._bufferState._vertexBuffers[0];
        let mergeIndex = mergeGeometry._bufferState._bindedIndexBuffer;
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

    static getMergeInfoNoIns(mergeGeometry: WebGPURenderGeometry, outIndexOffsetCount: Vector2) {
        let stateInfo = mergeGeometry.getStateCacheID();
        let mergeVertex = mergeGeometry._bufferState._vertexBuffers[0];
        let mergeIndex = mergeGeometry._bufferState._bindedIndexBuffer;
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

export class BatchAgentSortUtil {
    /**
     * 原地快速排序 - 更节省内存，时间复杂度O(n log n)
     */
    static quickSortInPlace(arr: WebGPURenderElement3D[], low: number = 0, high: number = arr.length - 1): void {
        if (low < high) {
            const pivotIndex = this.partition(arr, low, high);
            this.quickSortInPlace(arr, low, pivotIndex - 1);
            this.quickSortInPlace(arr, pivotIndex + 1, high);
        }
    }

    private static partition(arr: WebGPURenderElement3D[], low: number, high: number): number {
        const pivot = arr[high].materialRenderQueue;
        let i = low - 1;

        for (let j = low; j < high; j++) {
            if (arr[j].materialRenderQueue <= pivot) {
                i++;
                [arr[i], arr[j]] = [arr[j], arr[i]]; // 交换元素
            }
        }

        [arr[i + 1], arr[high]] = [arr[high], arr[i + 1]];
        return i + 1;
    }


    /**
    * 原地快速排序 - 更节省内存，时间复杂度O(n log n)
    */
    static quickSortInPlace2(arr: WebGPURenderElement3D[], low: number = 0, high: number = arr.length - 1): void {
        if (low < high) {
            const pivotIndex = this.partition(arr, low, high);
            this.quickSortInPlace(arr, low, pivotIndex - 1);
            this.quickSortInPlace(arr, pivotIndex + 1, high);
        }
    }

    private static partition2(arr: WebGPURenderElement3D[], low: number, high: number): number {

        const pivot = BatchAgentSortUtil.getPivot2(arr[high]);
        let i = low - 1;

        for (let j = low; j < high; j++) {
            if (BatchAgentSortUtil.getPivot2(arr[j]) <= pivot) {
                i++;
                [arr[i], arr[j]] = [arr[j], arr[i]]; // 交换元素
            }
        }

        [arr[i + 1], arr[high]] = [arr[high], arr[i + 1]];
        return i + 1;
    }

    private static getPivot2(arr: WebGPURenderElement3D) {
        return arr.materialRenderQueue + arr.geometry._bufferState.stateCacheID + arr.materialId;
    }
}

