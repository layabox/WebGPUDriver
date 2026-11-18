import { BaseRender, propertyChangeFlag } from "../../../../d3/core/render/BaseRender";
import { StaticFlag } from "../../../../d3/core/Sprite3D";
import { BoundSphere } from "../../../../d3/math/BoundSphere";
import { CameraCullInfo, ShadowCullInfo } from "../../../../d3/shadowMap/ShadowSliceData";
import { Vector3 } from "../../../../maths/Vector3";
import { FastSinglelist, SingletonList } from "../../../../utils/SingletonList";
import { Stat } from "../../../../utils/Stat";
import { RenderListQueue } from "../../../DriverCommon/RenderListQueue";
import { BatchCullMode, IBatchModuleAgent, IModuleAgentResource } from "../../../DriverDesign/3DRenderPass/IBatchModuleAgent";
import { BaseRenderType } from "../../../RenderModuleData/Design/3D/I3DRenderModuleData";
import { WebBaseRenderNode } from "../../../RenderModuleData/WebModuleData/3D/WebBaseRenderNode";
import { WebGPUBaseRenderNode } from "../WebGPUBaseRenderNode";
import { WebGPURenderContext3D } from "../WebGPURenderContext3D";
import { WebGPURenderElement3D } from "../WebGPURenderElement3D";
import { BatchCullPass } from "./WebGPUMeshBatchAgent/BatchCullPass";
import { BatchAgentSortUtil, batchRecoard, renderNodeCustomData, WebGPUBatch_CullDataSet, WebGPUBatchQueue } from "./WebGPUMeshBatchAgent/BatchDataUtil";
import { OneBatchMark } from "./WebGPUMeshBatchAgent/OneBatchMark";


export class WebGPUMeshBatchCPUCullNodeList {
    _dynamicCullList: SingletonList<WebGPUBaseRenderNode>;

    _staticCullList: SingletonList<WebGPUBaseRenderNode>;
    _staticChangeMask: number;

    _oneBatchCullList: SingletonList<WebGPUBaseRenderNode>;//临时传入 好cpu裁剪
    _tempCullList: SingletonList<WebGPUBaseRenderNode>;
    constructor() {
        this._dynamicCullList = new SingletonList();
        this._staticCullList = new SingletonList();
        this._tempCullList = new SingletonList();
    }

    add(node: WebGPUBaseRenderNode) {
        if (node.staticMask != StaticFlag.StaticBatch) {
            this._dynamicCullList.add(node);
        } else {
            this._staticCullList.add(node);
            this._staticChangeMask = Stat.loopCount;
        }
    }

    remove(node: WebGPUBaseRenderNode) {
        if (node.staticMask != StaticFlag.StaticBatch) {
            this._dynamicCullList.remove(node);
        } else {
            this._staticCullList.remove(node);
            this._staticChangeMask = Stat.loopCount;
        }
    }

    clear() {
        this._dynamicCullList.clear();
        this._staticCullList.clear();
        this._oneBatchCullList = null;
    }
}

export class WebGPUMeshBatchCPUCullResult {

    _dynamicCullResult: FastSinglelist<WebGPURenderElement3D> = new FastSinglelist<WebGPURenderElement3D>();
    _staticOpaqueCullResult: FastSinglelist<WebGPURenderElement3D> = new FastSinglelist<WebGPURenderElement3D>();
    _staticTransCullResult: FastSinglelist<WebGPURenderElement3D> = new FastSinglelist<WebGPURenderElement3D>();
    _tempList: FastSinglelist<WebGPURenderElement3D> = new FastSinglelist<WebGPURenderElement3D>();
    forwardNeedUpdateNode: FastSinglelist<WebGPUBaseRenderNode> = new FastSinglelist<WebGPUBaseRenderNode>();
    needCullStatic: boolean = true;

    mergeResoult(queue: RenderListQueue, trans: RenderListQueue) {
        if (this.needCullStatic) {
            BatchAgentSortUtil.quickSortInPlace2(this._staticOpaqueCullResult.elements, 0, this._staticOpaqueCullResult.length - 1);
        }
        BatchAgentSortUtil.quickSortInPlace2(this._dynamicCullResult.elements, 0, this._dynamicCullResult.length - 1);
        queue.clear();
        let elements = this._staticOpaqueCullResult.elements;
        for (var i = 0, n = this._staticOpaqueCullResult.length; i < n; i++) {
            queue.addRenderElement(elements[i]);
        }
        elements = this._dynamicCullResult.elements;
        for (var i = 0, n = this._dynamicCullResult.length; i < n; i++) {
            queue.addRenderElement(elements[i]);
        }

        if (trans) {
            // trans.clear();
            elements = this._staticTransCullResult.elements;
            for (var i = 0, n = this._staticTransCullResult.length; i < n; i++) {
                trans.addRenderElement(elements[i]);
            }
        }
    }

    clear() {
        this._dynamicCullResult.clear();
        this._staticOpaqueCullResult.clear();
        this._staticTransCullResult.clear();
        this.needCullStatic = true;
    }
}

export class WebGPUMeshRenderBatchAgent implements IBatchModuleAgent {
    static mergeBigBuffer: boolean = false;
    //RenderList
    protected _list: SingletonList<BaseRender>;
    protected _baseRenderList: SingletonList<WebGPUBaseRenderNode>;
    protected _batchOpaqueMarks: Map<number, any>;

    //cullInfo
    //裁剪信息以及合批信息
    private _cameraCullInfo: CameraCullInfo[];
    _mainBatchQueue: FastSinglelist<WebGPUBatchQueue>;

    //裁剪信息以及合批信息
    private _dirShadowCullInfo: ShadowCullInfo[];
    _shadowBatchQueue: FastSinglelist<WebGPUBatchQueue>;

    //裁剪信息以及合批信息
    private _spotCullInfo: CameraCullInfo[];
    _spotBatchQueue: FastSinglelist<WebGPUBatchQueue>;

    _cpuCullList: WebGPUMeshBatchCPUCullNodeList;
    private _cpuCameraCullResult: WebGPUMeshBatchCPUCullResult = new WebGPUMeshBatchCPUCullResult();//用来记录和缓存渲染结果
    private _cpuDirCullResoult: WebGPUMeshBatchCPUCullResult = new WebGPUMeshBatchCPUCullResult();
    _gpuCUllPass: BatchCullPass;
    private _cpuSpotCullResoult: WebGPUMeshBatchCPUCullResult = new WebGPUMeshBatchCPUCullResult();

    //改变了renderelement的BatchMark
    protected _changeElementBatchMark: SingletonList<WebGPUBaseRenderNode> = new SingletonList();
    //改变了instance的数据
    protected _changeInstanceData: FastSinglelist<WebGPUBaseRenderNode> = new SingletonList();

    private _updateMark = 0;

    private _renderType: BaseRenderType;

    constructor(renderType: BaseRenderType = BaseRenderType.MeshRender) {
        this._renderType = renderType;

        this._cameraCullInfo = [];
        this._dirShadowCullInfo = [];
        this._spotCullInfo = [];
        this._batchOpaqueMarks = new Map();
        this._list = new SingletonList();
        this._baseRenderList = new SingletonList();
        this._mainBatchQueue = new FastSinglelist();
        this._shadowBatchQueue = new FastSinglelist();
        this._spotBatchQueue = new FastSinglelist();
        this._cpuCullList = new WebGPUMeshBatchCPUCullNodeList();
        this._gpuCUllPass = new BatchCullPass(renderType);
    }

    protected _getBatchMark(element: WebGPURenderElement3D): OneBatchMark {
        const renderNode = element.owner;
        const geometry = element.geometry;

        const invertFrontFace = element.transform ? element.transform._isFrontFaceInvert : false;
        const invertFrontFaceFlag = invertFrontFace ? 1 : 0;
        const receiveShadowFlag = renderNode.receiveShadow ? 1 : 0;
        //@ts-ignore
        const geometryFlag = geometry._id;
        const materialFlag = element.materialId;

        const renderId = (materialFlag << 17) + (geometryFlag << 2) + (invertFrontFaceFlag << 1) + (receiveShadowFlag);
        const reflectFlag = (renderNode.probeReflection ? renderNode.probeReflection._id : -1) + 1;
        const lightmapFlag = renderNode.lightmapIndex + 1;
        const lightProbeFlag = (renderNode.volumetricGI ? renderNode.volumetricGI._id : -1) + 1;
        const giId = (reflectFlag << 10) + (lightmapFlag << 20) + lightProbeFlag;
        if (!this._batchOpaqueMarks.has(renderId)) {
            this._batchOpaqueMarks.set(renderId, {});
        }
        const data = this._batchOpaqueMarks.get(renderId);
        let batchmark = data[giId] || (data[giId] = new OneBatchMark(this._gpuCUllPass, this, invertFrontFace));
        return batchmark;
    }

    protected _canBatch(element: WebGPURenderElement3D) {
        return element.materialRenderQueue < 2500 && element.canDynamicBatch && element.subShader?._owner._enableInstancing;
    }

    protected _addBatchMark(renderNode: WebGPUBaseRenderNode) {
        let elements = renderNode.renderelements;
        let customData = new renderNodeCustomData();
        customData._initData();
        renderNode.customData = customData;
        for (var i = 0; i < elements.length; i++) {
            let recoard = new batchRecoard();
            customData.batchRecoards.push(recoard);
            let element = elements[i] as WebGPURenderElement3D;
            recoard.renderElement = element;
            if (this._canBatch(element)) {
                recoard.canBatch = true;
                let batchMark = this._getBatchMark(element);
                batchMark.addElement(element);
                customData.hasBatch = true;
                recoard.batchMark = batchMark;
            } else {
                recoard.canBatch = false;
                recoard.batchMark = null;
                customData.allBatch = false;
            }
        }
        if (customData.hasBatch) {
            this._gpuCUllPass.addNode(renderNode);
            this._changeInstanceData.add(renderNode);
        }
        this._checkCPUCullList.add(renderNode);
    }

    protected _removeBatchMark(renderNode: WebGPUBaseRenderNode) {
        let customData = renderNode.customData as renderNodeCustomData;
        if (customData.hasBatch) {
            this._gpuCUllPass.removeNode(renderNode);
        }

        let batchRecoards = customData.batchRecoards;
        for (var i = 0; i < batchRecoards.length; i++) {
            let recoard = batchRecoards[i];
            if (recoard.canBatch) {
                recoard.batchMark.removeElement(recoard.renderElement);
            }
        }
        this._checkCPUCullList.add(renderNode);

    }

    protected _changeBatchMark(renderNode: WebGPUBaseRenderNode) {
        let customData = renderNode.customData as renderNodeCustomData;
        let batchRecoards = customData.batchRecoards;
        //删除旧的关联
        for (var i = 0; i < batchRecoards.length; i++) {
            let recoard = batchRecoards[i];
            if (recoard.canBatch) {
                recoard.batchMark.removeElement(recoard.renderElement);
            }
        }
        customData.batchRecoards = batchRecoards = [];
        let elements = renderNode.renderelements;
        customData.allBatch = true;
        customData.hasBatch = false;
        for (var i = 0; i < elements.length; i++) {
            let recoard = new batchRecoard();
            batchRecoards.push(recoard);
            let element = elements[i] as WebGPURenderElement3D;
            recoard.renderElement = element;
            if (this._canBatch(element)) {
                recoard.canBatch = true;
                let batchMark = this._getBatchMark(element);
                batchMark.addElement(element);
                customData.hasBatch = true;
                recoard.batchMark = batchMark;
            } else {
                recoard.canBatch = false;
                recoard.batchMark = null;
                customData.allBatch = false;
            }
        }


        if (customData.hasBatch) {
            this._gpuCUllPass.addNode(renderNode);
            this._changeInstanceData.add(renderNode);
        }
        else if (this._gpuCUllPass.hasNode(renderNode)) {
            this._gpuCUllPass.removeNode(renderNode);
        }
        this._checkCPUCullList.add(renderNode);
    }

    //检查是否需要
    _checkCPUCullList: SingletonList<WebGPUBaseRenderNode> = new SingletonList();
    //检测变化的RenderNode 是否需要cpu Cull
    _checkBaseRenderNodeCullMode() {
        let elements = this._checkCPUCullList.elements;
        for (var i = 0; i < this._checkCPUCullList.length; i++) {
            let node = elements[i];
            let customData = node.customData as renderNodeCustomData;
            let needcpuList = false;
            if (this._baseRenderList.indexof(node) == -1) {
                needcpuList = false;
            } else {
                for (var j = 0; j < customData.batchRecoards.length; j++) {
                    let recoards = customData.batchRecoards[j];
                    if (!recoards.canBatch || !recoards.batchMark.canBatch) {
                        needcpuList = true;
                    }
                }
            }
            if (needcpuList) {
                this._cpuCullList.add(node);
            } else {
                this._cpuCullList.remove(node);
            }

        }

        this._checkCPUCullList.length = 0;;
    }

    protected _cullpassRun(context: WebGPURenderContext3D) {
        // if (this._updateMark == context.sceneUpdateMask)
        //     return;
        this._updateMark = context.sceneUpdateMask;
        this._checkBaseRenderNodeCullMode();
        let elemnts = this._changeElementBatchMark.elements;
        let length = this._changeElementBatchMark.length;
        for (var i = 0; i < length; i++) {
            this._changeBatchMark(elemnts[i]);//先处理增加删除
        }
        this._changeElementBatchMark.length = 0;

        //数据更新
        length = this._changeInstanceData.length;//再处理数据更新
        if (length > 0) {
            this._gpuCUllPass.updateData(this._changeInstanceData);
        }
        this._changeInstanceData.length = 0;

        this._gpuCUllPass.setCullingCamera(this._cameraCullInfo, this._dirShadowCullInfo, this._spotCullInfo);
        //裁剪
        this._gpuCUllPass.applyComputeCull();
    }

    create(): void {

    }

    addRenderNode(object: BaseRender): boolean {
        if (this._list.indexof(object) != -1) {
            return true;
        }
        this._list.add(object);
        let baseNode = object._baseRenderNode as WebGPUBaseRenderNode;
        this._baseRenderList.add(baseNode);
        //添加到Batch系统中
        this._addBatchMark(baseNode);
        return true;
    }

    removeRenderNode(object: BaseRender): boolean {
        if (this._list.indexof(object) == -1) {
            return true;
        }
        this._list.remove(object);
        let baseNode = object._baseRenderNode as WebGPUBaseRenderNode;
        this._baseRenderList.remove(baseNode);
        //从数据中删除
        this._removeBatchMark(baseNode);
        this._changeElementBatchMark.remove(baseNode);
        this._changeInstanceData.remove(baseNode);
        this._canKipCull = Stat.loopCount;
        return true;
    }

    private _isFrontFaceBatchChanged(renderNode: WebGPUBaseRenderNode): boolean {
        const batchRecoards = (renderNode.customData as renderNodeCustomData).batchRecoards;
        for (let i = 0, n = batchRecoards.length; i < n; i++) {
            const recoard = batchRecoards[i];
            if (!recoard.canBatch) {
                continue;
            }
            const transform = recoard.renderElement.transform;
            const invertFrontFace = transform ? transform._isFrontFaceInvert : false;
            if (recoard.batchMark.invertFrontFace !== invertFrontFace) {
                return true;
            }
        }
        return false;
    }

    updateProperty(object: BaseRender, property: string | number): void {
        let baseRenerNode = object._baseRenderNode as WebGPUBaseRenderNode;
        switch (property) {
            case propertyChangeFlag.castShadow:
            case propertyChangeFlag.receiveShadow:
            case propertyChangeFlag.volumGI:
            case propertyChangeFlag.lightmap:
            case propertyChangeFlag.reflection:
                this._changeElementBatchMark.add(baseRenerNode);
                this._canKipCull = Stat.loopCount;
                break;
            case propertyChangeFlag.invertY:
                if (this._isFrontFaceBatchChanged(baseRenerNode)) {
                    this._changeElementBatchMark.add(baseRenerNode);
                    this._canKipCull = Stat.loopCount;
                }
                break;
            case propertyChangeFlag.transform:
            case propertyChangeFlag.lightmapData:
            case propertyChangeFlag.RenderCustomData:
            case propertyChangeFlag.VisibalRange:
            case propertyChangeFlag.SimpleSkineParam:
                //更新数据
                if ((baseRenerNode.customData as renderNodeCustomData).hasBatch) {
                    this._changeInstanceData.add(baseRenerNode);
                }
                if (property === propertyChangeFlag.transform && baseRenerNode.staticMask === StaticFlag.StaticBatch) {
                    this._cpuCullList._staticChangeMask = Stat.loopCount;
                }
                break;
        }
    }

    private _cacheInfo: CameraCullInfo & { id?: number };
    _cameraChangeMask: number;

    private _isCameraChange(cameraCullInfo: CameraCullInfo & { id?: number }) {
        if (!this._cacheInfo) {
            this._cacheInfo = new CameraCullInfo();
            this._cacheInfo.position = new Vector3();
        }
        else if (!this._cacheInfo.position.equal(cameraCullInfo.position) || !this._cacheInfo.boundFrustum.equalsBoundFrustum(cameraCullInfo.boundFrustum) || this._cacheInfo.cullingMask != cameraCullInfo.cullingMask) {
            //if change
            this._cameraChangeMask = Stat.loopCount;
            cameraCullInfo.boundFrustum.cloneTo(this._cacheInfo.boundFrustum);
            this._cacheInfo.cullingMask = cameraCullInfo.cullingMask;
            cameraCullInfo.position.cloneTo(this._cacheInfo.position);
            this._cacheInfo.staticMask = cameraCullInfo.staticMask;
            this._cacheInfo.useOcclusionCulling = cameraCullInfo.useOcclusionCulling;
        }

        if (this._cacheInfo.id !== cameraCullInfo.id) {
            this._cacheInfo.id = cameraCullInfo.id;
            this._canKipCull = Stat.loopCount;
        }
    }

    private _cacheDirCullInfo: ShadowCullInfo;
    _dirCullChangeMask: number;
    private _isDirCullChange(shadowCullInfo: ShadowCullInfo) {
        if (!this._cacheDirCullInfo) {
            this._cacheDirCullInfo = new ShadowCullInfo();
            this._cacheDirCullInfo.position = new Vector3();
            this._cacheDirCullInfo.direction = new Vector3();
            this._cacheDirCullInfo.cullSphere = new BoundSphere();
        } else if (!this._cacheDirCullInfo.position.equal(shadowCullInfo.position) || !this._cacheDirCullInfo.direction.equal(shadowCullInfo.direction)) {
            //if change
            this._dirCullChangeMask = Stat.loopCount;
            this._cacheDirCullInfo.cullPlaneCount = shadowCullInfo.cullPlaneCount;
            this._cacheDirCullInfo.cullPlanes = shadowCullInfo.cullPlanes;
            shadowCullInfo.cullSphere.cloneTo(this._cacheDirCullInfo.cullSphere);
            shadowCullInfo.position.cloneTo(this._cacheDirCullInfo.position);
            shadowCullInfo.direction.cloneTo(this._cacheDirCullInfo.direction);
        }
    }

    private _cacheSpotCullInfo: CameraCullInfo;
    _spotCullChangeMask: number;
    private _isSpotCullChange(spotCullInfo: CameraCullInfo) {
        if (!this._cacheSpotCullInfo) {
            this._cacheSpotCullInfo = new CameraCullInfo();
            this._cacheSpotCullInfo.position = new Vector3();
        }
        else if (!this._cacheSpotCullInfo.position.equal(spotCullInfo.position) || !this._cacheSpotCullInfo.boundFrustum.equalsBoundFrustum(spotCullInfo.boundFrustum) || this._cacheSpotCullInfo.cullingMask != spotCullInfo.cullingMask) {
            //if change
            this._spotCullChangeMask = Stat.loopCount;
            spotCullInfo.boundFrustum.cloneTo(this._cacheSpotCullInfo.boundFrustum);
            this._cacheSpotCullInfo.cullingMask = spotCullInfo.cullingMask;
            spotCullInfo.position.cloneTo(this._cacheSpotCullInfo.position);
            this._cacheSpotCullInfo.staticMask = spotCullInfo.staticMask;
            this._cacheSpotCullInfo.useOcclusionCulling = spotCullInfo.useOcclusionCulling;
        }
    }

    setCullCamera(cameraCullInfo: Array<CameraCullInfo & { id: number }>): void {
        if (cameraCullInfo.length > this._mainBatchQueue.length) {
            let createCount = cameraCullInfo.length - this._mainBatchQueue.length;
            for (var i = 0; i < createCount; i++) {
                this._mainBatchQueue.add(new WebGPUBatchQueue(true));
            }
        } else {
            this._mainBatchQueue.length = cameraCullInfo.length;
        }
        this._cameraCullInfo = cameraCullInfo;
        this._isCameraChange(cameraCullInfo[0]);
    }

    setDirLightCullInfo(directLightCullInfo: ShadowCullInfo[]): void {
        if (directLightCullInfo.length > this._shadowBatchQueue.length) {
            let createCount = directLightCullInfo.length - this._shadowBatchQueue.length;
            for (var i = 0; i < createCount; i++) {
                this._shadowBatchQueue.add(new WebGPUBatchQueue(false));
            }
        } else {
            this._shadowBatchQueue.length = directLightCullInfo.length;
        }
        this._dirShadowCullInfo = directLightCullInfo;
        this._isDirCullChange(directLightCullInfo[0]);
    }

    setSpotCullingDir(spotCullInfo: CameraCullInfo[]): void {
        if (spotCullInfo.length > this._spotBatchQueue.length) {
            let createCount = spotCullInfo.length - this._spotBatchQueue.length;
            for (var i = 0; i < createCount; i++) {
                this._spotBatchQueue.add(new WebGPUBatchQueue(false));
            }
        } else {
            this._spotBatchQueue.length = spotCullInfo.length;
        }
        this._spotCullInfo = spotCullInfo;
        this._isSpotCullChange(spotCullInfo[0]);
    }
    private _kipCullCount: number = 3;
    private _canKipCull: number = -1;

    appendRenderElement(cullMode: BatchCullMode, cullInfoIndex: number, context: WebGPURenderContext3D): IModuleAgentResource {
        // Refresh all passes when nodes changed between frames.
        // 帧间节点变化时，刷新本帧各通道的剔除结果。
        if (this._checkCPUCullList.length > 0)
            this._canKipCull = Stat.loopCount;
        if (Stat.loopCount % 3 != 0 && this._canKipCull != Stat.loopCount) {
            // 跳过了一次 camera 更新， 顺延至下一次
            if (this._cameraChangeMask == Stat.loopCount) {
                this._cameraChangeMask += 1;
            }
            if (this._dirCullChangeMask == Stat.loopCount) {
                this._dirCullChangeMask += 1;
            }
            if (this._spotCullChangeMask == Stat.loopCount) {
                this._spotCullChangeMask += 1;
            }
            return this.appendRenderElementUseForward(cullMode, cullInfoIndex, context);
        }
        if (this._list.length > 0 || this._checkCPUCullList.length > 0) {
            this._cullpassRun(context);
        }
        let moduleBatchQueue: WebGPUBatchQueue;
        let cullInfo;
        //先处理CPU Cull
        switch (cullMode) {
            case BatchCullMode.Camera:
                cullInfo = this._cameraCullInfo[cullInfoIndex];
                moduleBatchQueue = this._mainBatchQueue.elements[cullInfoIndex];
                moduleBatchQueue.clearList();
                // WebGPUBatch_CullDataSet.cullByCameraCullInfo1(cullInfo, this._cpuCullList.elements, this._cpuCullList.length, moduleBatchQueue.opaqueQueue, moduleBatchQueue.transparentQueue, context);
                // 遍历cpu cull list与gpu缓存的list

                this._cpuCameraCullResult.needCullStatic = true;

                if (this._cameraChangeMask == Stat.loopCount)//这帧更新了位置
                {
                    this._cpuCameraCullResult.clear();
                    this._cpuCullList._oneBatchCullList = this._gpuCUllPass._cacheCameraPreCullList;
                } else {//如果没有更新位置  只需要检测dynamic和改变了的oneBatch
                    this._cpuCameraCullResult.needCullStatic = this._cpuCullList._staticChangeMask == Stat.loopCount;
                    this._cpuCameraCullResult._dynamicCullResult.clear();
                    this._cpuCullList._tempCullList.clear();
                    this._cpuCullList._oneBatchCullList = this._cpuCullList._tempCullList;
                    let batchMarks = this._gpuCUllPass.oneBatchMarks;
                    for (var i = 0; i < batchMarks.elements.length; i++) {
                        let batchmark = batchMarks.elements[i];
                        if (batchmark) {
                            if (batchmark.stateChangeMask == Stat.loopCount && (batchmark.cullAdditionalInfo.preCameraCullNode != null)) {
                                this._cpuCullList._oneBatchCullList.add(batchmark.cullAdditionalInfo.preCameraCullNode);
                            }
                        }
                    }
                }
                //裁剪
                WebGPUBatch_CullDataSet.cullByCameraCullInfo2(cullInfo, this._cpuCullList, this._cpuCameraCullResult, moduleBatchQueue.transparentQueue, context);
                //组织queue
                this._cpuCameraCullResult.mergeResoult(moduleBatchQueue.opaqueQueue, moduleBatchQueue.transparentQueue);
                break;
            case BatchCullMode.DirectLight:
                cullInfo = this._dirShadowCullInfo[cullInfoIndex];
                moduleBatchQueue = this._shadowBatchQueue.elements[cullInfoIndex];
                moduleBatchQueue.clearList();
                this._cpuDirCullResoult.needCullStatic = true;
                // WebGPUBatch_CullDataSet.cullDirectLightShadow1(cullInfo, this._cpuCullList.elements, this._cpuCullList.length, moduleBatchQueue.opaqueQueue, context);
                // 遍历cpu cull list与gpu缓存的list
                if (this._dirCullChangeMask == Stat.loopCount)//这帧更新了位置 
                {
                    this._cpuDirCullResoult.clear();
                    this._cpuCullList._oneBatchCullList = this._gpuCUllPass._cacheDirPreCullList;
                } else {//如果没有更新位置  只需要检测dynamic和改变了的oneBatch
                    this._cpuDirCullResoult.needCullStatic = this._cpuCullList._staticChangeMask == Stat.loopCount;
                    this._cpuDirCullResoult._dynamicCullResult.clear();
                    this._cpuCullList._tempCullList.clear();
                    this._cpuCullList._oneBatchCullList = this._cpuCullList._tempCullList;
                    let batchMarks = this._gpuCUllPass.oneBatchMarks;
                    for (var i = 0; i < batchMarks.elements.length; i++) {
                        let batchmark = batchMarks.elements[i];
                        if (batchmark) {
                            if (batchmark.stateChangeMask == Stat.loopCount && (batchmark.cullAdditionalInfo.preDirCullNode != null)) {
                                this._cpuCullList._oneBatchCullList.add(batchmark.cullAdditionalInfo.preDirCullNode);
                            }
                        }
                    }
                }
                //裁剪
                WebGPUBatch_CullDataSet.cullDirectLightShadow2(cullInfo, this._cpuCullList, this._cpuDirCullResoult, context);
                //组织queue
                this._cpuDirCullResoult.mergeResoult(moduleBatchQueue.opaqueQueue, null);
                break;
            case BatchCullMode.Spot:
                cullInfo = this._spotCullInfo[cullInfoIndex];
                moduleBatchQueue = this._spotBatchQueue.elements[cullInfoIndex];
                moduleBatchQueue.clearList();
                this._cpuSpotCullResoult.needCullStatic = true;
                if (this._spotCullChangeMask == Stat.loopCount) {
                    this._cpuSpotCullResoult.clear();
                    this._cpuCullList._oneBatchCullList = this._gpuCUllPass._cacheSpotPreCullList;
                }
                else {
                    this._cpuSpotCullResoult.needCullStatic = this._cpuCullList._staticChangeMask == Stat.loopCount;
                    this._cpuSpotCullResoult._dynamicCullResult.clear();
                    this._cpuCullList._tempCullList.clear();
                    this._cpuCullList._oneBatchCullList = this._cpuCullList._tempCullList;
                    let batchMarks = this._gpuCUllPass.oneBatchMarks;
                    for (var i = 0; i < batchMarks.elements.length; i++) {
                        let batchmark = batchMarks.elements[i];
                        if (batchmark) {
                            if (batchmark.stateChangeMask == Stat.loopCount && (batchmark.cullAdditionalInfo.preSpotCullNode != null)) {
                                this._cpuCullList._oneBatchCullList.add(batchmark.cullAdditionalInfo.preSpotCullNode);
                            }
                        }
                    }
                }
                WebGPUBatch_CullDataSet.cullSpotLightShadow2(cullInfo, this._cpuCullList, this._cpuSpotCullResoult, context);
                this._cpuSpotCullResoult.mergeResoult(moduleBatchQueue.opaqueQueue, null);
                break;
        }

        this._gpuCUllPass.appendRenderELement(cullMode, cullInfoIndex, moduleBatchQueue, cullInfo, context, this);

        return moduleBatchQueue;
    }

    appendRenderElementUseForward(cullMode: BatchCullMode, cullInfoIndex: number, context: WebGPURenderContext3D): IModuleAgentResource {
        if (this._list.length > 0 || this._checkCPUCullList.length > 0) {
            if (this._updateMark == context.sceneUpdateMask) {
                this._updateMark = context.sceneUpdateMask;
                //数据更新
                let length = this._changeInstanceData.length;//再处理数据更新
                if (length > 0) {
                    this._gpuCUllPass.updateData(this._changeInstanceData);
                }
                this._changeInstanceData.length = 0;
            }
        }
        let moduleBatchQueue: WebGPUBatchQueue;
        let resoult: WebGPUMeshBatchCPUCullResult;
        switch (cullMode) {
            case BatchCullMode.Camera:
                moduleBatchQueue = this._mainBatchQueue.elements[cullInfoIndex];
                resoult = this._cpuCameraCullResult;
                break;

            case BatchCullMode.DirectLight:
                moduleBatchQueue = this._shadowBatchQueue.elements[cullInfoIndex];
                resoult = this._cpuDirCullResoult;
                break;
            case BatchCullMode.Spot:
                moduleBatchQueue = this._spotBatchQueue.elements[cullInfoIndex];
                resoult = this._cpuSpotCullResoult;
                break;
            default:
                break;
        }
        this._gpuCUllPass.applyGetResoultCull(cullMode, cullInfoIndex, this);
        {
            let opaqueQueue = resoult._dynamicCullResult;
            let queElement = opaqueQueue.elements;
            let queLength = opaqueQueue.elements.length;
            for (var i = 0; i < queLength; i++) {
                (queElement[i].owner as WebGPUBaseRenderNode)._renderUpdatePre(context);
            }
            // 更新透明队列元素（renderQueue>2500 不在 _dynamicCullResult 中，跳帧时需要单独更新 transform）
            let transList = moduleBatchQueue.transparentList;
            if (transList) {
                for (var i = 0, n = transList.length; i < n; i++) {
                    (transList.elements[i].owner as WebGPUBaseRenderNode)._renderUpdatePre(context);
                }
            }
        }

        return moduleBatchQueue;
    }

    release(): void {
        this._cameraCullInfo = null;
        this._dirShadowCullInfo = null;
        this._spotCullInfo = null;

        this._gpuCUllPass.release();
        this._gpuCUllPass = null;

        this._batchOpaqueMarks.forEach((value, key) => {
            for (let j in value) {
                (value[j] as OneBatchMark).release();
            }
        });
        this._batchOpaqueMarks.clear();

        this._list.clear();
        this._list = null;

        this._baseRenderList.clear();
        this._baseRenderList = null;

        this._mainBatchQueue.clear();
        this._shadowBatchQueue.clear();
        this._spotBatchQueue.clear();

        this._cpuCullList.clear();
        this._cpuCullList = null;

        this._changeElementBatchMark.clear();
        this._changeElementBatchMark = null;

        this._changeInstanceData.clear();
        this._changeInstanceData = null;
    }
}
