import { BaseRender, propertyChangeFlag } from "../../../../d3/core/render/BaseRender";
import { CameraCullInfo, ShadowCullInfo } from "../../../../d3/shadowMap/ShadowSliceData";
import { FastSinglelist, SingletonList } from "../../../../utils/SingletonList";
import { BatchCullMode, IBatchModuleAgent, IModuleAgentResource } from "../../../DriverDesign/3DRenderPass/IBatchModuleAgent";
import { WebGPUBaseRenderNode } from "../WebGPUBaseRenderNode";
import { WebGPURenderContext3D } from "../WebGPURenderContext3D";
import { WebGPURenderElement3D } from "../WebGPURenderElement3D";
import { BatchCullPass } from "./WebGPUMeshBatchAgent/BatchCullPass";
import { batchRecoard, renderNodeCustomData, WebGPUBatch_CullDataSet, WebGPUBatchQueue } from "./WebGPUMeshBatchAgent/BatchDataUtil";
import { OneBatchMark } from "./WebGPUMeshBatchAgent/OneBatchMark";

const _totalCullArray: Array<SingletonList<WebGPUBaseRenderNode>> = [];

export class WebGPUMeshRenderBatchAgent implements IBatchModuleAgent {
    static mergeBigBuffer: boolean = false;
    //RenderList
    protected _list: SingletonList<BaseRender>;
    protected _baseRenderList: SingletonList<WebGPUBaseRenderNode>;
    protected _batchOpaqueMarks: any[];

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

    _cpuCullList: SingletonList<WebGPUBaseRenderNode>;

    _gpuCUllPass: BatchCullPass;

    //改变了renderelement的BatchMark
    protected _changeElementBatchMark: SingletonList<WebGPUBaseRenderNode> = new SingletonList();
    //改变了instance的数据
    protected _changeInstanceData: SingletonList<WebGPUBaseRenderNode> = new SingletonList();

    private _updateMark = 0;

    constructor() {
        this._cameraCullInfo = [];
        this._dirShadowCullInfo = [];
        this._spotCullInfo = [];
        this._batchOpaqueMarks = [];
        this._list = new SingletonList();
        this._baseRenderList = new SingletonList();
        this._mainBatchQueue = new FastSinglelist();
        this._shadowBatchQueue = new FastSinglelist();
        this._spotBatchQueue = new FastSinglelist();
        this._cpuCullList = new SingletonList();
        this._gpuCUllPass = new BatchCullPass();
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
        const data = this._batchOpaqueMarks[renderId] || (this._batchOpaqueMarks[renderId] = {});
        let batchmark = data[giId] || (data[giId] = new OneBatchMark(this._gpuCUllPass, this));
        return batchmark;
    }

    protected _canBatch(element: WebGPURenderElement3D) {
        return element.materialRenderQueue < 2500 && element.canDynamicBatch && element.subShader._owner._enableInstancing;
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
        if (this._updateMark == context.sceneUpdataMask)
            return;
        this._updateMark = context.sceneUpdataMask;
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
        return true;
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
                break;
            case propertyChangeFlag.transform:
            case propertyChangeFlag.lightmapData:
            case propertyChangeFlag.RenderCustomData:
                //更新数据
                if ((baseRenerNode.customData as renderNodeCustomData).hasBatch) {
                    this._changeInstanceData.add(baseRenerNode);
                }
                break;
        }
    }

    setCullCamera(cameraCullInfo: CameraCullInfo[]): void {
        if (cameraCullInfo.length > this._mainBatchQueue.length) {
            let createCount = cameraCullInfo.length - this._mainBatchQueue.length;
            for (var i = 0; i < createCount; i++) {
                this._mainBatchQueue.add(new WebGPUBatchQueue(true));
            }
        } else {
            this._mainBatchQueue.length = cameraCullInfo.length;
        }
        this._cameraCullInfo = cameraCullInfo;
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
    }


    appendRenderElement(cullMode: BatchCullMode, cullInfoIndex: number, context: WebGPURenderContext3D): IModuleAgentResource {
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
                _totalCullArray.push(this._cpuCullList);
                _totalCullArray.push(this._gpuCUllPass._cacheCameraPreCullList);
                WebGPUBatch_CullDataSet.cullByCameraCullInfo2(cullInfo, _totalCullArray, moduleBatchQueue.opaqueQueue, moduleBatchQueue.transparentQueue, context);
                break;
            case BatchCullMode.DirectLight:
                cullInfo = this._dirShadowCullInfo[cullInfoIndex];
                moduleBatchQueue = this._shadowBatchQueue.elements[cullInfoIndex];
                moduleBatchQueue.clearList();
                // WebGPUBatch_CullDataSet.cullDirectLightShadow1(cullInfo, this._cpuCullList.elements, this._cpuCullList.length, moduleBatchQueue.opaqueQueue, context);
                // 遍历cpu cull list与gpu缓存的list
                _totalCullArray.push(this._cpuCullList);
                _totalCullArray.push(this._gpuCUllPass._cacheDirPreCullList);
                WebGPUBatch_CullDataSet.cullDirectLightShadow2(cullInfo, _totalCullArray, moduleBatchQueue.opaqueQueue, context);
                break;
            case BatchCullMode.Spot:
                cullInfo = this._spotCullInfo[cullInfoIndex];
                moduleBatchQueue = this._spotBatchQueue.elements[cullInfoIndex];
                moduleBatchQueue.clearList();
                WebGPUBatch_CullDataSet.cullSpotShadow(cullInfo, this._cpuCullList.elements, this._cpuCullList.length, moduleBatchQueue.opaqueQueue, context);
                break;
        }
        _totalCullArray.length = 0;
        moduleBatchQueue.opaqueQueue.sort();
        this._gpuCUllPass.appendRenderELement(cullMode, cullInfoIndex, moduleBatchQueue, cullInfo, context);

        return moduleBatchQueue;
    }
    release(): void {
        this._cameraCullInfo = null;
        this._dirShadowCullInfo = null;
        this._spotCullInfo = null;

        this._gpuCUllPass.release();
        this._gpuCUllPass = null;

        for (var i of this._batchOpaqueMarks) {
            for (var j of this._batchOpaqueMarks[i]) {
                (this._batchOpaqueMarks[i] as OneBatchMark).release();
            }
        }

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