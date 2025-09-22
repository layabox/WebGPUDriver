import { FrustumCulling } from "../../../../../d3/graphics/FrustumCulling";
import { Plane } from "../../../../../d3/math/Plane";
import { CameraCullInfo, ShadowCullInfo } from "../../../../../d3/shadowMap/ShadowSliceData";
import { Vector3 } from "../../../../../maths/Vector3";
import { FastSinglelist } from "../../../../../utils/SingletonList";
import { RenderListQueue } from "../../../../DriverCommon/RenderListQueue";
import { IRenderContext3D } from "../../../../DriverDesign/3DRenderPass/I3DRenderPass";
import { IModuleAgentResource } from "../../../../DriverDesign/3DRenderPass/IBatchModuleAgent";
import { WebGPUBaseRenderNode } from "../../WebGPUBaseRenderNode";
import { WebGPURenderElement3D } from "../../WebGPURenderElement3D";
import { OneBatchMark } from "./OneBatchMark";


export class SingleLeakList<T> {
    elements: Array<T> = [];



    leakIndexList: Array<number> = [];

    add(element: T): number {
        let index = this.elements.indexOf(element);
        if (index != -1 && this.leakIndexList.indexOf(index) == -1)
            return index;

        if (this.leakIndexList.length > 1) {
            index = this.leakIndexList.pop();
            this.elements[this.leakIndexList.pop()] = element;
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
}

export class WebGPUBatchQueue implements IModuleAgentResource {
    opaqueQueue: RenderListQueue;
    opaqueList: FastSinglelist<WebGPURenderElement3D>;
    transparentQueue: RenderListQueue;
    transparentList: FastSinglelist<WebGPURenderElement3D>;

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
    constructor() {

    }
    //初始化数据
    _initData() {
        this.allBatch = true;
        this.hasBatch = false;
        this.cullPassIndex = -1;
        this.batchRecoards = [];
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

        dataUint32[index + 28] = 1;//need Cull
        dataUint32[index + 29] = 0;//need Range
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


    /**
    * 相机裁剪
    * @param cameraCullInfo 相机裁剪信息
    * @param list 渲染节点列表
    * @param count 渲染节点数量（为什么不是list.length?）
    * @param opaqueList 不透明队列
    * @param transparent 透明队列
    * @param context 渲染上下文
    */
    static cullByCameraCullInfo(cameraCullInfo: CameraCullInfo, list: WebGPUBaseRenderNode[],
        count: number, opaqueList: RenderListQueue, transparent: RenderListQueue, context: IRenderContext3D) {
        const boundFrustum = cameraCullInfo.boundFrustum;
        const cullMask = cameraCullInfo.cullingMask;
        const staticMask = cameraCullInfo.staticMask;
        let render: WebGPUBaseRenderNode;
        let canPass: boolean;
        for (let i = 0; i < count; i++) {
            render = list[i];
            canPass = ((1 << render.layer) & cullMask) != 0 && (render.renderbitFlag == 0);
            canPass = canPass && ((render.staticMask & staticMask) != 0);
            if (canPass) {
                //needRender方案有问题, 会造成native和js的差异
                if (!cameraCullInfo.useOcclusionCulling || render._needRender(boundFrustum)) {
                    render.distanceForSort = Vector3.distanceSquared(render.bounds._imp.getCenter(), cameraCullInfo.position);
                    render._renderUpdatePre(context);
                    let element: WebGPURenderElement3D;
                    const elements = render.renderelements as WebGPURenderElement3D[];
                    let recoards = (render.customData as renderNodeCustomData).batchRecoards;
                    for (let j = 0, len = elements.length; j < len; j++) {
                        element = elements[j];
                        let recoard = recoards[j];
                        if (recoard.canBatch && recoard.batchMark.canBatch) {
                            continue;
                        }
                        if (element.materialRenderQueue > 2500)
                            transparent.addRenderElement(element);
                        else opaqueList.addRenderElement(element);
                    }
                }
            }
        }
    }

    /**
     * 方向光源裁剪
     * @param shadowCullInfo 
     * @param list 
     * @param count 
     * @param opaqueList 
     * @param context 
     */
    static cullDirectLightShadow(shadowCullInfo: ShadowCullInfo, list: WebGPUBaseRenderNode[],
        count: number, opaqueList: RenderListQueue, context: IRenderContext3D) {
        opaqueList.clear();
        for (let i = 0; i < count; i++) {
            const render = list[i];
            if (render.shadowCullPass()) {
                if (FrustumCulling.cullingRenderBounds(render.bounds, shadowCullInfo)) {
                    render.distanceForSort = Vector3.distanceSquared(render.bounds._imp.getCenter(), shadowCullInfo.position); //TODO:合并计算浪费,或者合并后取平均值
                    render._renderUpdatePre(context);
                    let element: WebGPURenderElement3D;
                    const elements = render.renderelements as WebGPURenderElement3D[];
                    let recoards = (render.customData as renderNodeCustomData).batchRecoards;
                    for (let j = 0, len = elements.length; j < len; j++) {
                        element = elements[j];
                        let recoard = recoards[j];
                        if (recoard.canBatch || recoard.batchMark.canBatch) {
                            continue;
                        }
                        if (element.materialRenderQueue < 2500)
                            opaqueList.addRenderElement(element);
                    }
                }
            }
        }
    }

    /**
     * 聚光灯裁剪
     * @param cameraCullInfo 
     * @param list 
     * @param count 
     * @param opaqueList 
     * @param context 
     */
    static cullSpotShadow(cameraCullInfo: CameraCullInfo, list: WebGPUBaseRenderNode[],
        count: number, opaqueList: RenderListQueue, context: IRenderContext3D) {
        opaqueList.clear();
        const boundFrustum = cameraCullInfo.boundFrustum;
        for (let i = 0; i < count; i++) {
            const render = list[i];
            render._renderUpdatePre(context);
            if (render.shadowCullPass()) {
                render.distanceForSort = Vector3.distanceSquared(render.bounds._imp.getCenter(), cameraCullInfo.position);
                if (render._needRender(boundFrustum)) {
                    let element: WebGPURenderElement3D;
                    const elements = render.renderelements as WebGPURenderElement3D[];
                    let recoards = (render.customData as renderNodeCustomData).batchRecoards;
                    for (let j = 0, len = elements.length; j < len; j++) {
                        element = elements[j];
                        let recoard = recoards[j];
                        if (recoard.canBatch || recoard.batchMark.canBatch) {
                            continue;
                        }
                        if (element.materialRenderQueue < 2500)
                            opaqueList.addRenderElement(element);
                    }
                }
            }
        }
    }
}

