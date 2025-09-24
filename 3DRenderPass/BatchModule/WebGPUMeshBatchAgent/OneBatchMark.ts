import { Bounds } from "../../../../../d3/math/Bounds";
import { Laya3DRender } from "../../../../../d3/RenderObjs/Laya3DRender";
import { CameraCullInfo } from "../../../../../d3/shadowMap/ShadowSliceData";
import { LayaGL } from "../../../../../layagl/LayaGL";
import { Vector4 } from "../../../../../maths/Vector4";
import { DrawType } from "../../../../../RenderEngine/RenderEnum/DrawType";
import { MeshTopology } from "../../../../../RenderEngine/RenderEnum/RenderPologyMode";
import { Shader3D } from "../../../../../RenderEngine/RenderShader/Shader3D";
import { SingletonList } from "../../../../../utils/SingletonList";
import { Stat } from "../../../../../utils/Stat";
import { CullMode } from "../../../../DriverDesign/3DRenderPass/IBatchModuleAgent";
import { WebGPUBufferState } from "../../../RenderDevice/WebGPUBufferState";
import { WebGPURenderGeometry } from "../../../RenderDevice/WebGPURenderGeometry";
import { WebGPUBaseRenderNode } from "../../WebGPUBaseRenderNode";
import { WebGPURenderContext3D } from "../../WebGPURenderContext3D";
import { WebGPURenderElement3D } from "../../WebGPURenderElement3D";
import { WebGPUMeshRenderBatchAgent } from "../WebGPUMeshRenderBatchAgent";
import { BatchCullPass } from "./BatchCullPass";
import { renderNodeCustomData } from "./BatchDataUtil";
import { WebGPUMeshBathShaderInit } from "./WebGPUMeshBathShaderInit";

export class OneBatchMark {
    owner: BatchCullPass;
    agent: WebGPUMeshRenderBatchAgent;
    elementCount: number = 0;
    indexOfCullPass: number = -1;
    canBatch: boolean;

    batchRenderList: SingletonList<WebGPURenderElement3D>
    renderElement: WebGPURenderElement3D;
    renderGeometry: WebGPURenderGeometry;
    private _Geo_IndexCount: number;
    private _Geo_IndexOffset: number;
    renderNode: WebGPUBaseRenderNode;
    changeFlag: number = 0;
    private _elementInfoArray: Uint32Array;//x renderNodeIdnex, y OneBatchIndex
    needReSetElementIndexBuffer: boolean;

    batchBoundBox: Bounds = new Bounds();//裁剪
    renderLayer: number;
    castShadow: boolean = false;

    private _needCreateRenderElement = false;
    constructor(owner: BatchCullPass, agent: WebGPUMeshRenderBatchAgent) {
        this.owner = owner;
        this.agent = agent;
        this.batchRenderList = new SingletonList();
    }

    private _createRenderElement() {
        let renderElement = this.batchRenderList.elements[0];
        renderElement.owner._renderUpdatePre(WebGPURenderContext3D._instance);
        if (!this.renderElement) {
            this.renderElement = Laya3DRender.Render3DPassFactory.createRenderElement3D() as WebGPURenderElement3D;
            //geometry bind

            let geometry = this.renderGeometry = LayaGL.renderDeviceFactory.createRenderGeometryElement(MeshTopology.Triangles, DrawType.DrawElementIndirect) as WebGPURenderGeometry;
            geometry.bufferState = renderElement.geometry.bufferState as WebGPUBufferState;
            geometry.indexFormat = renderElement.geometry.indexFormat;

            this.renderElement.geometry = this.renderGeometry as WebGPURenderGeometry;
            this._Geo_IndexCount = renderElement.geometry._drawElementInfo.elements[1];
            this._Geo_IndexOffset = renderElement.geometry._drawElementInfo.elements[0] / geometry.gpuIndexByte;
            this.castShadow = renderElement.owner.castShadow;

        }
        this.renderElement.materialShaderData = renderElement.materialShaderData;
        this.renderElement.subShader = renderElement.subShader;
        this.renderElement.cullMode = renderElement.cullMode;
        this.renderElement.materialRenderQueue = renderElement.materialRenderQueue;
        this.renderElement.renderShaderData = renderElement.renderShaderData;

        //IndirectDraw Set


        //createBaseRenderNode
        let oldOwner = renderElement.owner.shaderData;
        this.renderNode = Laya3DRender.Render3DModuleDataFactory.createBaseRenderNode() as WebGPUBaseRenderNode;
        this.renderNode.shaderData = oldOwner;

        let commandArray: string[] = ["StorageInstanceBatch"];
        commandArray = commandArray.concat(renderElement.owner._commonUniformMap);
        this.renderNode.setCommonUniformMap(commandArray);
        this.renderNode.additionShaderData = renderElement.owner.additionShaderData;
        this.renderNode.setRenderelements([this.renderElement])
        this.renderNode.shaderData.addDefine(WebGPUMeshBathShaderInit.SHADERDEFINE_GPU_INSTANCE);
        this.renderElement.isRender = true;
        this.renderElement.renderShaderData = this.renderNode.shaderData;
        this.owner.buffer_IndirectDrawBuffer[this.indexOfCullPass * 5] = this._Geo_IndexCount;
        this.owner.buffer_IndirectDrawBuffer[this.indexOfCullPass * 5 + 2] = this._Geo_IndexOffset;
        this.owner.bufferUpdate_IndirectDrawBuffer.x = Math.min(this.owner.bufferUpdate_IndirectDrawBuffer.x, this.indexOfCullPass * 5);
        this.owner.bufferUpdate_IndirectDrawBuffer.y = Math.max(this.owner.bufferUpdate_IndirectDrawBuffer.y, this.indexOfCullPass * 5 + 5);
        this.renderGeometry.clearRenderParams();
        this.renderGeometry.setIndirectDrawBuffer(this.owner.deviceBuffer_IndirectDrawBuffer, this.indexOfCullPass * 5 * 4);

        this.renderNode.shaderData.setDeviceBuffer(Shader3D.propertyNameToID("instanceDatas"), this.owner.deviceBuffer_InstanceData);
        this.renderNode.shaderData.setDeviceBuffer(Shader3D.propertyNameToID("batchPosBuffer"), this.owner.deviceBuffer_batchPosBuffer);
        this.renderNode.shaderData.setDeviceBuffer(Shader3D.propertyNameToID("instanceIDBuffer"), this.owner.deviceBuffer_instanceID);
        this.changeFlag = Stat.loopCount;

        let v4 = Vector4.TEMP;
        v4.setValue(this.indexOfCullPass, 0, 0, 0);
        this.renderNode.shaderData.setVector(Shader3D.propertyNameToID("u_oneBathMarkIndex"), v4);
        this._needCreateRenderElement = false;
    }

    private _changeFlag() {
        if (this.owner._deviceBufferChange > this.changeFlag) {
            this.renderNode.shaderData.setDeviceBuffer(Shader3D.propertyNameToID("instanceDatas"), this.owner.deviceBuffer_InstanceData);
            this.renderNode.shaderData.setDeviceBuffer(Shader3D.propertyNameToID("batchPosBuffer"), this.owner.deviceBuffer_batchPosBuffer);
            this.renderNode.shaderData.setDeviceBuffer(Shader3D.propertyNameToID("instanceIDBuffer"), this.owner.deviceBuffer_instanceID);
            this.renderNode.shaderData.setDeviceBuffer(Shader3D.propertyNameToID("elementsInfoBuffer"), this.owner.deviceBuffer_renderElementsInfo);

            if (this.owner._IndirectDrawBufferChange > this.changeFlag) {
                this.renderGeometry.clearRenderParams();
                this.renderGeometry.setIndirectDrawBuffer(this.owner.deviceBuffer_IndirectDrawBuffer, this.indexOfCullPass * 5 * 4);
            }
            this.changeFlag = Stat.loopCount;
        }
    }

    cullInsert(cullMode: CullMode, cullData: any, isShadow: boolean) {
        this._needCreateRenderElement && this._createRenderElement();
        if (isShadow && this.castShadow) {
            if (this.castShadow) {
                this._changeFlag()
                return true;//需要合并Bounds  
            }
            else
                return false
        } else {
            if (((1 << this.renderLayer) & (cullData as CameraCullInfo).cullingMask) != 0) {
                this._changeFlag()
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
        if (this.batchRenderList.length > 1 && !this.canBatch) {
            this.canBatch = true;
            this.owner.addOneBatchMark(this);
            this._needCreateRenderElement = true;
            this.agent._checkCPUCullList.add(this.batchRenderList.elements[0].owner);
        }
    }

    removeElement(element: WebGPURenderElement3D) {
        //batch 自身的Bound
        this.batchRenderList.remove(element);
        this.elementCount = this.batchRenderList.length;
        this.owner.needUpdateElemenetIndex = true;
        this.needReSetElementIndexBuffer = true;
        if (this.batchRenderList.length == 1 && this.canBatch) {
            this.canBatch = false;
            this.owner.removeOneBatchMark(this);
            this.agent._checkCPUCullList.add(this.batchRenderList.elements[0].owner);
            if (this.renderNode) {
                this.renderNode.shaderData.removeDefine(WebGPUMeshBathShaderInit.SHADERDEFINE_GPU_INSTANCE);
            }
        }
    }
}