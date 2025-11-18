import { Laya3DRender } from "../../../../../d3/RenderObjs/Laya3DRender";
import { CameraCullInfo } from "../../../../../d3/shadowMap/ShadowSliceData";
import { LayaGL } from "../../../../../layagl/LayaGL";
import { DrawType } from "../../../../../RenderEngine/RenderEnum/DrawType";
import { MeshTopology } from "../../../../../RenderEngine/RenderEnum/RenderPologyMode";
import { SingletonList } from "../../../../../utils/SingletonList";
import { Stat } from "../../../../../utils/Stat";
import { BatchCullMode } from "../../../../DriverDesign/3DRenderPass/IBatchModuleAgent";
import { BaseRenderType } from "../../../../RenderModuleData/Design/3D/I3DRenderModuleData";
import { WebGPUBufferState } from "../../../RenderDevice/WebGPUBufferState";
import { WebGPURenderGeometry } from "../../../RenderDevice/WebGPURenderGeometry";
import { WebGPUBaseRenderNode } from "../../WebGPUBaseRenderNode";
import { WebGPURenderContext3D } from "../../WebGPURenderContext3D";
import { WebGPURenderElement3D } from "../../WebGPURenderElement3D";
import { WebGPUMeshRenderBatchAgent } from "../WebGPUMeshRenderBatchAgent";
import { BatchCullPass } from "./BatchCullPass";
import { renderNodeCustomData, WebGPUInstanceStateInfo, WebGPUMeshInstanceUtil } from "./BatchDataUtil";
import { WebGPUMeshBathShaderInit } from "./WebGPUMeshBathShaderInit";
import { WebGPUMeshInstanceRenderElement } from "./WebGPUMeshInstanceRenderElement";

/**
 * 用来加速裁剪的数据结构
 */
class CullAdditionalInfo {
    //camera
    camCullRes: boolean = false;
    preCameraCullNode: WebGPUBaseRenderNode = null;

    //Dirlight
    dirCullRes: boolean = false;
    preDirCullNode: WebGPUBaseRenderNode = null;

    //Spotlight
    spotCullRes: boolean = false;
    preSpotCullNode: WebGPUBaseRenderNode = null;
}


export class OneBatchMark {
    private _instanceStateInfo: WebGPUInstanceStateInfo;
    _needCreateRenderElement = false;
    private _elementInfoArray: Uint32Array;//x renderNodeIdnex, y OneBatchIndex
    owner: BatchCullPass;
    agent: WebGPUMeshRenderBatchAgent;
    elementCount: number = 0;
    indexOfCullPass: number = -1;
    canBatch: boolean;
    batchRenderList: SingletonList<WebGPURenderElement3D>
    renderElement: WebGPUMeshInstanceRenderElement;
    renderGeometry: WebGPURenderGeometry;
    _Geo_IndexCount: number;
    _Geo_IndexOffset: number;
    _Geo_IndexOriOffset: number;
    renderNode: WebGPUBaseRenderNode;
    changeFlag: number = 0;

    changeOnCreate: boolean = false;

    needReSetElementIndexBuffer: boolean;

    renderLayer: number;
    castShadow: boolean = false;

    cullUpdateMark: number = 0;//用来判断是否裁剪成功
    stateChangeMask: number = -1;//用来判断OneBatch是否有删除和移动
    cullAdditionalInfo: CullAdditionalInfo;//用来加速cpu裁剪的结构体
    private _cacheUseNode: WebGPUBaseRenderNode;

    notifyChange(): void {
        this.stateChangeMask = Stat.loopCount;
    }

    constructor(owner: BatchCullPass, agent: WebGPUMeshRenderBatchAgent) {
        this.owner = owner;
        this.agent = agent;
        this.batchRenderList = new SingletonList();
        this.cullAdditionalInfo = new CullAdditionalInfo();
    }

    _createRenderElement() {
        let renderElement = this.batchRenderList.elements[0];
        renderElement.owner._renderUpdatePre(WebGPURenderContext3D._instance);
        if (!this.renderElement) {
            this.renderElement = new WebGPUMeshInstanceRenderElement();
            this._instanceStateInfo = { state: new WebGPUBufferState() };
            let geometry = this.renderGeometry = LayaGL.renderDeviceFactory.createRenderGeometryElement(MeshTopology.Triangles, DrawType.DrawElementIndirect) as WebGPURenderGeometry;
            geometry.indexFormat = renderElement.geometry.indexFormat;
            this._Geo_IndexCount = renderElement.geometry._drawElementInfo.elements[1];
            this._Geo_IndexOffset = renderElement.geometry._drawElementInfo.elements[0] / geometry.gpuIndexByte;
            this._Geo_IndexOriOffset = this._Geo_IndexOffset;
            this.castShadow = renderElement.owner.castShadow;
            this.renderLayer = renderElement.owner.layer;
        }
        this.renderElement.materialShaderData = renderElement.materialShaderData;
        this.renderElement.subShader = renderElement.subShader;
        this.renderElement.cullMode = renderElement.cullMode;

        this.renderElement.renderShaderData = renderElement.renderShaderData;

        this._changeBufferState(renderElement);
        this.renderElement.geometry = this.renderGeometry;
        this._cacheUseNode = renderElement.owner;
        let oldOwner = renderElement.owner.shaderData;
        this.renderNode = Laya3DRender.Render3DModuleDataFactory.createBaseRenderNode() as WebGPUBaseRenderNode;

        this.renderNode.shaderData = oldOwner;

        this.renderNode.setCommonUniformMap(renderElement.owner._commonUniformMap);
        this.renderNode.additionShaderData = renderElement.owner.additionShaderData;
        this.renderNode.setRenderelements([this.renderElement])
        this.renderElement.isRender = true;
        this.renderElement.renderShaderData = this.renderNode.shaderData;
        this.renderElement.materialRenderQueue = renderElement.materialRenderQueue + renderElement.materialShaderData._id * 10 + this.renderGeometry.bufferState._vertexBuffers[0].globalId / 10;

        this.owner.buffer_IndirectDrawBuffer[this.indexOfCullPass * 5] = this._Geo_IndexCount;
        this.owner.buffer_IndirectDrawBuffer[this.indexOfCullPass * 5 + 2] = this._Geo_IndexOffset;
        this.owner.bufferUpdate_IndirectDrawBuffer.x = Math.min(this.owner.bufferUpdate_IndirectDrawBuffer.x, this.indexOfCullPass);
        this.owner.bufferUpdate_IndirectDrawBuffer.y = Math.max(this.owner.bufferUpdate_IndirectDrawBuffer.y, this.indexOfCullPass);
        this.renderGeometry.clearRenderParams();
        this.renderGeometry.setIndirectDrawBuffer(this.owner.deviceBuffer_IndirectDrawBuffer, this.indexOfCullPass * 5 * 4);
        this.changeFlag = Stat.loopCount;
        this._needCreateRenderElement = false;

    }

    private _changeBufferState(renderElement: WebGPURenderElement3D) {
        this._instanceStateInfo.worldInstanceVB = this.owner.vertexBuffer_worldInstance;
        this._instanceStateInfo.lightmapScaleOffsetVB = this.owner.vertexBuffer_LightmapScaleOffset;
        WebGPUMeshInstanceUtil.getInstanceBufferState(this._instanceStateInfo, BaseRenderType.MeshRender, renderElement.geometry, this.renderGeometry, this);
        this.renderGeometry.bufferState = this._instanceStateInfo.state;
    }

    private _changeFlag() {
        if (this.changeOnCreate || this.owner._deviceBufferChange > this.changeFlag) {
            //重新绑定VertexBuffer
            this._changeBufferState(this.batchRenderList.elements[0]);
            if (this.owner._IndirectDrawBufferChange > this.changeFlag) {
                this.renderGeometry.clearRenderParams();
                this.renderGeometry.setIndirectDrawBuffer(this.owner.deviceBuffer_IndirectDrawBuffer, this.indexOfCullPass * 5 * 4);
            }
            this.changeFlag = Stat.loopCount;
            this.changeOnCreate = false;
        }
    }

    cullInsert(cullMode: BatchCullMode, cullData: any, isShadow: boolean) {

        if (isShadow && this.castShadow) {
            if (this.castShadow) {
                this._changeFlag();
                return true;//需要合并Bounds  
            }
            else
                return false
        } else {
            if (((1 << this.renderLayer) & (cullData as CameraCullInfo).cullingMask) != 0) {
                this._changeFlag();
                return true;//需要合并Bounds
            } else
                return false;
        }
    }

    _updateElementBuffer(count: number): void {
        if (this.needReSetElementIndexBuffer) {
            let currentElement = Math.ceil(this.elementCount / 100) * 100;
            if (!this._elementInfoArray || this._elementInfoArray.length < currentElement * 2)
                this._elementInfoArray = new Uint32Array(currentElement * 2);
            let elements = this.batchRenderList.elements;
            let index = 0;
            for (var i = 0, n = this.batchRenderList.length; i < n; i++) {
                this._elementInfoArray[index++] = (elements[i].owner.customData as renderNodeCustomData).cullPassIndex;
                this._elementInfoArray[index++] = this.indexOfCullPass;
            }
        }
        if (count * 2 + this._elementInfoArray.length > this.owner.buffer_renderElementsInfo.length) {
            this.owner.buffer_renderElementsInfo.set(this._elementInfoArray.slice(0, this.elementCount * 2), count * 2);
        } else {
            this.owner.buffer_renderElementsInfo.set(this._elementInfoArray, count * 2);
        }
    }


    addElement(element: WebGPURenderElement3D): void {
        //batch 自身的Bound
        this.batchRenderList.add(element);
        this.elementCount = this.batchRenderList.length;
        this.owner.needUpdateElemenetIndex = true;
        this.needReSetElementIndexBuffer = true;
        this.notifyChange();
        if (this.batchRenderList.length > 1 && !this.canBatch) {
            this.canBatch = true;
            this.owner.addOneBatchMark(this);
            this._needCreateRenderElement = true;
            this.owner._needCreateRenderElementBatch.add(this);
            this.agent._checkCPUCullList.add(this.batchRenderList.elements[0].owner);
        }
    }

    removeElement(element: WebGPURenderElement3D) {
        //batch 自身的Bound
        if (element.owner == this.cullAdditionalInfo.preCameraCullNode) {
            this.cullAdditionalInfo.preCameraCullNode = null;
            this.owner._cacheCameraPreCullList.remove(element.owner);
        }
        if (element.owner == this.cullAdditionalInfo.preDirCullNode) {
            this.cullAdditionalInfo.preDirCullNode = null;
            this.owner._cacheDirPreCullList.remove(element.owner);
        }
        this.batchRenderList.remove(element);
        this.elementCount = this.batchRenderList.length;
        this.owner.needUpdateElemenetIndex = true;
        this.needReSetElementIndexBuffer = true;
        this.notifyChange();
        if (element.owner == this._cacheUseNode) {
            if (this.batchRenderList.length > 0) {
                this._cacheUseNode = this.batchRenderList.elements[0].owner;
                this.renderNode.shaderData = this._cacheUseNode.shaderData;
                this.renderElement.renderShaderData = this._cacheUseNode.shaderData;
            } else {
                this._cacheUseNode = null;
                this.renderNode.shaderData = null;
                this.renderElement.renderShaderData = null;
            }
        }

        if (this.batchRenderList.length == 1 && this.canBatch) {
            this.canBatch = false;
            this.owner.removeOneBatchMark(this);
            this.agent._checkCPUCullList.add(this.batchRenderList.elements[0].owner);
            if (this.renderNode) {
                this.renderNode.shaderData.removeDefine(WebGPUMeshBathShaderInit.SHADERDEFINE_GPU_INSTANCE);
            }
        }
    }

    release() {
        this.batchRenderList.clear();
        this.batchRenderList = null;
        this.renderElement && this.renderElement.destroy();
        this.renderGeometry && this.renderGeometry.destroy();
        this.renderNode && this.renderNode.destroy();
        this._elementInfoArray = null;
        this._instanceStateInfo = null;
        this._cacheUseNode = null;
    }
}