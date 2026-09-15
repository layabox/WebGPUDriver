import { SimpleSkinnedMeshSprite3D } from "../../../../../d3/core/SimpleSkinnedMeshSprite3D";
import { SkinnedMeshSprite3DShaderDeclaration } from "../../../../../d3/core/SkinnedMeshSprite3DShaderDeclaration";
import { CameraCullInfo, ShadowCullInfo } from "../../../../../d3/shadowMap/ShadowSliceData";
import { LayaGL } from "../../../../../layagl/LayaGL";
import { Vector2 } from "../../../../../maths/Vector2";
import { Vector3 } from "../../../../../maths/Vector3";
import { BufferTargetType, BufferUsage } from "../../../../../RenderEngine/RenderEnum/BufferTargetType";
import { Shader3D } from "../../../../../RenderEngine/RenderShader/Shader3D";
import { VertexMesh } from "../../../../../RenderEngine/RenderShader/VertexMesh";
import { FastSinglelist, SingletonList } from "../../../../../utils/SingletonList";
import { Stat } from "../../../../../utils/Stat";
import { BatchCullMode } from "../../../../DriverDesign/3DRenderPass/IBatchModuleAgent";
import { ComputeCommandBuffer } from "../../../../DriverDesign/RenderDevice/ComputeShader/ComputeCommandBuffer";
import { ComputeShader } from "../../../../DriverDesign/RenderDevice/ComputeShader/ComputeShader";
import { EDeviceBufferUsage } from "../../../../DriverDesign/RenderDevice/IDeviceBuffer";
import { ShaderData } from "../../../../DriverDesign/RenderDevice/ShaderData";
import { BaseRenderType } from "../../../../RenderModuleData/Design/3D/I3DRenderModuleData";
import { IDefineDatas } from "../../../../RenderModuleData/Design/IDefineDatas";
import { WebGPUDeviceBuffer } from "../../../RenderDevice/compute/WebGPUStorageBuffer";
import { WebGPUVertexBuffer } from "../../../RenderDevice/WebGPUVertexBuffer";
import { WebGPUBaseRenderNode } from "../../WebGPUBaseRenderNode";
import { WebGPURenderContext3D } from "../../WebGPURenderContext3D";
import { WebGPURenderElement3D } from "../../WebGPURenderElement3D";
import { WebGPUMeshRenderBatchAgent } from "../WebGPUMeshRenderBatchAgent";
import { BatchAgentSortUtil, renderNodeCustomData, SingleLeakList, WebGPUBatch_CullDataSet, WebGPUBatchQueue } from "./BatchDataUtil";
import { OneBatchMark } from "./OneBatchMark";
import { WebGPUMeshBathShaderInit } from "./WebGPUMeshBathShaderInit";
const LargeData: number = Number.MAX_SAFE_INTEGER;

//用来一个合批数据
export class BatchCullPass {
    static CULLING_WORKGROUP_SIZE = 64;
    oneBatchMarks: SingleLeakList<OneBatchMark> = new SingleLeakList();
    renderNodes: SingleLeakList<WebGPUBaseRenderNode> = new SingleLeakList();

    renderOneBatchs: SingletonList<OneBatchMark> = new SingletonList();


    deviceBuffer_CullInfos: WebGPUDeviceBuffer; //{aabbBoundbox  renderRange,renderLayer,canCastShadow}
    bufferUpdate_CullNodes: Vector2 = new Vector2(LargeData, -LargeData);
    buffer_CullNodes: Float32Array;
    buffer_CullNodes_uint32: Uint32Array;

    deviceBuffer_InstanceData: WebGPUDeviceBuffer;//{worldMatrix,Lightmap,customDatas}Array
    bufferUpdate_InstanceData: Vector2 = new Vector2(LargeData, -LargeData);
    buffer_InstanceData: Float32Array;

    //裁剪结果
    deviceBuffer_CullResourse: WebGPUDeviceBuffer;

    //IndirectDraw Geometry Buffer 裁剪和drawGeometry的时候使用 
    // 分给OneBatch来填写
    // struct IndirectArgs {
    //   drawCount: u32,
    //   instanceCount: atomic<u32>,//instance渲染几个
    //   reserved0: u32,
    //   reserved1: u32,
    //   InstanceOffset: u32,//从第几个IsntanceData开始
    // }
    deviceBuffer_IndirectDrawBuffer: WebGPUDeviceBuffer;
    bufferUpdate_IndirectDrawBuffer: Vector2 = new Vector2(LargeData, -LargeData);
    buffer_IndirectDrawBuffer: Uint32Array;//Instance的ID存储在这里

    deviceBuffer_renderElementsInfo: WebGPUDeviceBuffer;
    bufferUpdate_renderElementsInfo: Vector2 = new Vector2(LargeData, -LargeData);
    buffer_renderElementsInfo: Uint32Array;//element vec2 Array (x:RenderNodeIdnex,yOneBatchStart)

    deviceBuffer_batchPosBuffer: WebGPUDeviceBuffer//batch Element Pos
    batchPosBuffer: Uint32Array;

    deviceBuffer_worldInstance: WebGPUDeviceBuffer;
    vertexBuffer_worldInstance: WebGPUVertexBuffer;
    worldInstanceStride: number = 20;

    deviceBuffer_LightmapScaleOffset: WebGPUDeviceBuffer;
    vertexBuffer_LightmapScaleOffset: WebGPUVertexBuffer;
    LightmapScaleOffsetStride: number = 4;

    deviceBuffer_simpleSkinInstance: WebGPUDeviceBuffer;
    vertexBuffer_simpleSkinInstance: WebGPUVertexBuffer;
    simpleSkinInstanceStride: number = 4;

    private _worldParamsOffset: number;
    private _wholeInsStride: number;

    private _wholeCullStride: number;

    needUpdateElemenetIndex: boolean;
    private _cullElementCount = 0;

    private _cullPlaneData: Float32Array;
    private _cullPlaneData_Uint32: Uint32Array;
    private maxCullPlane: number = 5;
    static TotleCullNeedV4Count: number = 6 * 8;//6个plane  1个v4 position  1个v4 uint RenderLayer  所以是8个Vec4  总共六个裁剪视锥
    static oneCullNeedFloatCount: number = 4 * 8;
    //compute Compute data
    private _cullShaderList: ShaderData[] = [];
    private _getResoultShaderList: ShaderData[] = [];

    private _cullShaderData: ShaderData;
    private _deviceBufferShaderData: ShaderData;
    private _computeShader: ComputeShader;
    private _computeCommandBuffer: ComputeCommandBuffer;
    private _shaderDefine: IDefineDatas;
    private _dispartchParams: Vector3 = new Vector3();

    //get cull Info
    private _getCullInfoCommandBuffer: ComputeCommandBuffer;
    private _getCullResoultShader: ComputeShader;
    private _clearCullResShader: ComputeShader;
    private _getResoultShaderData: ShaderData;

    //config
    private _maxRenderNodeCount: number = 500;
    private _extendRenderNodeCount: number = 100;
    private _maxRenderElementCount: number = 500;
    private _extendELementNodeCount: number = 100;
    private _maxBatchCount: number = 100;
    private _extendBatchCount: number = 10;
    _deviceBufferChange: number = 0;
    _IndirectDrawBufferChange: number = 0;

    private _quickSortList = new FastSinglelist<WebGPURenderElement3D>();

    _cacheCameraPreCullList: SingletonList<WebGPUBaseRenderNode> = new SingletonList();
    _cacheDirPreCullList: SingletonList<WebGPUBaseRenderNode> = new SingletonList();
    _cacheSpotPreCullList: SingletonList<WebGPUBaseRenderNode> = new SingletonList();

    private _renderType: BaseRenderType;

    get renderType(): BaseRenderType {
        return this._renderType;
    }

    constructor(renderType: BaseRenderType) {
        this._renderType = renderType;
        this._computeShader = WebGPUMeshBathShaderInit.cullComputeShader;
        this._getCullResoultShader = WebGPUMeshBathShaderInit.getCullResoultComputeShader;
        this._clearCullResShader = WebGPUMeshBathShaderInit.clearCullResourceShader;
        this._configStructDataOffset();
        this._createBufferAndData();
        this._initComputeShader();
    }

    private _createBufferAndData() {
        //_maxRenderNodeCount
        let floatCount = this._maxRenderNodeCount * this._wholeCullStride;
        this.deviceBuffer_CullInfos = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST | EDeviceBufferUsage.COPY_SRC) as WebGPUDeviceBuffer;
        this.deviceBuffer_CullInfos.setDataLength(floatCount * 4);
        this.buffer_CullNodes = new Float32Array(floatCount);
        this.buffer_CullNodes_uint32 = new Uint32Array(this.buffer_CullNodes.buffer);

        floatCount = this._maxRenderNodeCount * this._wholeInsStride;
        this.deviceBuffer_InstanceData = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST | EDeviceBufferUsage.COPY_SRC) as WebGPUDeviceBuffer;
        this.deviceBuffer_InstanceData.setDataLength(floatCount * 4);
        this.buffer_InstanceData = new Float32Array(floatCount);

        //裁剪结果
        this.deviceBuffer_CullResourse = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST) as WebGPUDeviceBuffer;
        this.deviceBuffer_CullResourse.setDataLength(this._maxRenderNodeCount * 4);

        //_maxBatchCount
        this.deviceBuffer_IndirectDrawBuffer = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.INDIRECT | EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST) as WebGPUDeviceBuffer;
        this.deviceBuffer_IndirectDrawBuffer.setDataLength(this._maxBatchCount * 5 * 4);
        this.buffer_IndirectDrawBuffer = new Uint32Array(this._maxBatchCount * 5);//Instance的ID存储在这里

        this.deviceBuffer_batchPosBuffer = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST) as WebGPUDeviceBuffer;
        this.deviceBuffer_batchPosBuffer.setDataLength(this._maxBatchCount * 4);
        this.batchPosBuffer = new Uint32Array(this._maxBatchCount);

        //this._maxRenderElementCount
        this.vertexBuffer_worldInstance = new WebGPUVertexBuffer(BufferTargetType.TRANSFORM_FEEDBACK_BUFFER, BufferUsage.Dynamic);
        this.deviceBuffer_worldInstance = this.vertexBuffer_worldInstance.getStorageBuffer();
        this.vertexBuffer_worldInstance.setDataLength(this._maxRenderElementCount * this.worldInstanceStride * 4);
        this.vertexBuffer_worldInstance.vertexDeclaration = VertexMesh.instanceWorldMatrixDeclaration;
        this.vertexBuffer_worldInstance.instanceBuffer = true;

        this.vertexBuffer_LightmapScaleOffset = new WebGPUVertexBuffer(BufferTargetType.TRANSFORM_FEEDBACK_BUFFER, BufferUsage.Dynamic);
        this.deviceBuffer_LightmapScaleOffset = this.vertexBuffer_LightmapScaleOffset.getStorageBuffer();
        this.vertexBuffer_LightmapScaleOffset.setDataLength(this._maxRenderElementCount * this.LightmapScaleOffsetStride * 4);
        this.vertexBuffer_LightmapScaleOffset.vertexDeclaration = VertexMesh.instanceLightMapScaleOffsetDeclaration;
        this.vertexBuffer_LightmapScaleOffset.instanceBuffer = true;

        {
            this.vertexBuffer_simpleSkinInstance = new WebGPUVertexBuffer(BufferTargetType.TRANSFORM_FEEDBACK_BUFFER, BufferUsage.Dynamic);
            this.deviceBuffer_simpleSkinInstance = this.vertexBuffer_simpleSkinInstance.getStorageBuffer();

            let dataLength = 4;
            if (this._renderType == BaseRenderType.SimpleSkinRender) {
                dataLength = this._maxRenderElementCount * this.simpleSkinInstanceStride * 4
            }

            this.vertexBuffer_simpleSkinInstance.setDataLength(dataLength);
            this.vertexBuffer_simpleSkinInstance.vertexDeclaration = VertexMesh.instanceSimpleAnimatorDeclaration;
            this.vertexBuffer_simpleSkinInstance.instanceBuffer = true;
        }

        this.deviceBuffer_renderElementsInfo = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST | EDeviceBufferUsage.COPY_SRC) as WebGPUDeviceBuffer;
        this.deviceBuffer_renderElementsInfo.setDataLength(this._maxRenderElementCount * 2 * 4);
        this.buffer_renderElementsInfo = new Uint32Array(this._maxRenderElementCount * 2);//element vec2 Array (x:RenderNodeIdnex,yOneBatchStart)
        this._deviceBufferChange = Stat.loopCount;
        this._IndirectDrawBufferChange = Stat.loopCount;

    }

    private _extendRenderNodeBuffer(count: number) {
        this._maxRenderNodeCount = (((count / this._extendRenderNodeCount) | 0) + 1) * this._extendRenderNodeCount;

        //_maxRenderNodeCount
        let floatCount = this._maxRenderNodeCount * this._wholeCullStride;
        this.deviceBuffer_CullInfos.destroy();
        this.deviceBuffer_CullInfos = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST | EDeviceBufferUsage.COPY_SRC) as WebGPUDeviceBuffer;
        this.deviceBuffer_CullInfos.setDataLength(floatCount * 4);
        let oldBuffer = this.buffer_CullNodes;
        this.buffer_CullNodes = new Float32Array(floatCount);
        this.buffer_CullNodes_uint32 = new Uint32Array(this.buffer_CullNodes.buffer);
        this.buffer_CullNodes.set(oldBuffer, 0);
        this.bufferUpdate_CullNodes.x = 0;
        this.bufferUpdate_CullNodes.y = this._maxRenderNodeCount - 1;

        floatCount = this._maxRenderNodeCount * this._wholeInsStride;
        this.deviceBuffer_InstanceData.destroy();
        this.deviceBuffer_InstanceData = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST | EDeviceBufferUsage.COPY_SRC) as WebGPUDeviceBuffer;
        this.deviceBuffer_InstanceData.setDataLength(floatCount * 4);
        oldBuffer = this.buffer_InstanceData;
        this.buffer_InstanceData = new Float32Array(floatCount);
        this.buffer_InstanceData.set(oldBuffer, 0);
        this.bufferUpdate_InstanceData.x = 0;
        this.bufferUpdate_InstanceData.y = this._maxRenderNodeCount - 1;

        //裁剪结果
        this.deviceBuffer_CullResourse.destroy();
        this.deviceBuffer_CullResourse = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST) as WebGPUDeviceBuffer;
        this.deviceBuffer_CullResourse.setDataLength(this._maxRenderNodeCount * 4);

        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("CullInfoDatas"), this.deviceBuffer_CullInfos);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("InstanceDatasBuffer"), this.deviceBuffer_InstanceData);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("CullResourtBuffer"), this.deviceBuffer_CullResourse);

        this._deviceBufferChange = Stat.loopCount;
    }

    private _extendBatchCountBuffer(count: number) {
        //_maxBatchCount
        this._maxBatchCount = (((count / this._extendBatchCount) | 0) + 1) * this._extendBatchCount;
        this.deviceBuffer_IndirectDrawBuffer.destroy();
        this.deviceBuffer_IndirectDrawBuffer = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.INDIRECT | EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST) as WebGPUDeviceBuffer;
        this.deviceBuffer_IndirectDrawBuffer.setDataLength(this._maxBatchCount * 5 * 4);
        let oldBuffer = this.buffer_IndirectDrawBuffer;
        this.buffer_IndirectDrawBuffer = new Uint32Array(this._maxBatchCount * 5);//Instance的ID存储在这里
        this.buffer_IndirectDrawBuffer.set(oldBuffer, 0);
        this.bufferUpdate_IndirectDrawBuffer.x = 0;
        this.bufferUpdate_IndirectDrawBuffer.y = this._maxBatchCount - 1;

        this.deviceBuffer_batchPosBuffer.destroy();
        this.deviceBuffer_batchPosBuffer = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST) as WebGPUDeviceBuffer;
        this.deviceBuffer_batchPosBuffer.setDataLength(this._maxBatchCount * 4);
        oldBuffer = this.batchPosBuffer;
        this.batchPosBuffer = new Uint32Array(this._maxBatchCount);
        this.batchPosBuffer.set(oldBuffer, 0);

        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("IndirectArgsBuffer"), this.deviceBuffer_IndirectDrawBuffer);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("BatchPosBuffer"), this.deviceBuffer_batchPosBuffer);

        this._deviceBufferChange = Stat.loopCount;
        this._IndirectDrawBufferChange = Stat.loopCount;
    }

    private _extendRenderElementCountBuffer(count: number) {
        this._maxRenderElementCount = (((count / this._extendELementNodeCount) | 0) + 1) * this._extendELementNodeCount;
        //this._maxRenderElementCount
        this.vertexBuffer_worldInstance.destroy();
        this.vertexBuffer_worldInstance = new WebGPUVertexBuffer(BufferTargetType.TRANSFORM_FEEDBACK_BUFFER, BufferUsage.Dynamic);
        this.deviceBuffer_worldInstance = this.vertexBuffer_worldInstance.getStorageBuffer();
        this.vertexBuffer_worldInstance.setDataLength(this._maxRenderElementCount * this.worldInstanceStride * 4);
        this.vertexBuffer_worldInstance.vertexDeclaration = VertexMesh.instanceWorldMatrixDeclaration;
        this.vertexBuffer_worldInstance.instanceBuffer = true;

        this.vertexBuffer_LightmapScaleOffset.destroy();
        this.vertexBuffer_LightmapScaleOffset = new WebGPUVertexBuffer(BufferTargetType.TRANSFORM_FEEDBACK_BUFFER, BufferUsage.Dynamic);
        this.deviceBuffer_LightmapScaleOffset = this.vertexBuffer_LightmapScaleOffset.getStorageBuffer();
        this.vertexBuffer_LightmapScaleOffset.setDataLength(this._maxRenderElementCount * this.LightmapScaleOffsetStride * 4);
        this.vertexBuffer_LightmapScaleOffset.vertexDeclaration = VertexMesh.instanceLightMapScaleOffsetDeclaration;
        this.vertexBuffer_LightmapScaleOffset.instanceBuffer = true;

        if (this._renderType == BaseRenderType.SimpleSkinRender) {
            this.vertexBuffer_simpleSkinInstance.destroy();
            this.vertexBuffer_simpleSkinInstance = new WebGPUVertexBuffer(BufferTargetType.TRANSFORM_FEEDBACK_BUFFER, BufferUsage.Dynamic);
            this.deviceBuffer_simpleSkinInstance = this.vertexBuffer_simpleSkinInstance.getStorageBuffer();
            this.vertexBuffer_simpleSkinInstance.setDataLength(this._maxRenderElementCount * this.simpleSkinInstanceStride * 4);
            this.vertexBuffer_simpleSkinInstance.vertexDeclaration = VertexMesh.instanceSimpleAnimatorDeclaration;
            this.vertexBuffer_simpleSkinInstance.instanceBuffer = true;
        }

        this.deviceBuffer_renderElementsInfo.destroy();
        this.deviceBuffer_renderElementsInfo = LayaGL.renderDeviceFactory.createDeviceBuffer(EDeviceBufferUsage.STORAGE | EDeviceBufferUsage.COPY_DST | EDeviceBufferUsage.COPY_SRC) as WebGPUDeviceBuffer;
        this.deviceBuffer_renderElementsInfo.setDataLength(this._maxRenderElementCount * 2 * 4);
        let oldBuffer = this.buffer_renderElementsInfo;
        this.buffer_renderElementsInfo = new Uint32Array(this._maxRenderElementCount * 2);//element vec2 Array (x:RenderNodeIdnex,yOneBatchStart)
        this.buffer_renderElementsInfo.set(oldBuffer, 0);

        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("WorldInsDatasBuffer"), this.deviceBuffer_worldInstance);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("LightmapOffsetDatasBuffer"), this.deviceBuffer_LightmapScaleOffset);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("SimpleSkinInsDatasBuffer"), this.deviceBuffer_simpleSkinInstance);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("ElementsInfoBuffer"), this.deviceBuffer_renderElementsInfo);

        this._deviceBufferChange = Stat.loopCount;
    }

    private _initComputeShader() {
        this._cullPlaneData = new Float32Array(BatchCullPass.oneCullNeedFloatCount * this.maxCullPlane)
        this._cullPlaneData_Uint32 = new Uint32Array(this._cullPlaneData.buffer);
        this._computeCommandBuffer = new ComputeCommandBuffer();
        this._cullShaderData = LayaGL.renderDeviceFactory.createShaderData();

        this._cullShaderList.length = 2;
        this._cullShaderList[0] = this._cullShaderData;

        let shaderData1 = this._deviceBufferShaderData = LayaGL.renderDeviceFactory.createShaderData();
        this._cullShaderList[1] = shaderData1;
        this._setDeviceBuffer();
        this._shaderDefine = LayaGL.unitRenderModuleDataFactory.createDefineDatas();

        if (this._renderType == BaseRenderType.SimpleSkinRender) {
            this._shaderDefine.add(SkinnedMeshSprite3DShaderDeclaration.SHADERDEFINE_SIMPLEBONE);
        }

        this._getCullInfoCommandBuffer = new ComputeCommandBuffer();
        this._getResoultShaderData = LayaGL.renderDeviceFactory.createShaderData();
        this._getResoultShaderList.length = 2;
        this._getResoultShaderList[0] = this._getResoultShaderData;
        this._getResoultShaderList[1] = shaderData1;
    }

    private _setDeviceBuffer() {
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("CullInfoDatas"), this.deviceBuffer_CullInfos);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("InstanceDatasBuffer"), this.deviceBuffer_InstanceData);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("CullResourtBuffer"), this.deviceBuffer_CullResourse);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("IndirectArgsBuffer"), this.deviceBuffer_IndirectDrawBuffer);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("BatchPosBuffer"), this.deviceBuffer_batchPosBuffer);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("WorldInsDatasBuffer"), this.deviceBuffer_worldInstance);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("SimpleSkinInsDatasBuffer"), this.deviceBuffer_simpleSkinInstance);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("LightmapOffsetDatasBuffer"), this.deviceBuffer_LightmapScaleOffset);
        this._deviceBufferShaderData.setDeviceBuffer(Shader3D.propertyNameToID("ElementsInfoBuffer"), this.deviceBuffer_renderElementsInfo);
    }


    private _configStructDataOffset() {
        //cull
        this._wholeCullStride = 12; // bounds 8 floats; layer, castShadow, visibalRangeBit, reserved uints

        //instance
        this._worldParamsOffset = 20;
        this._wholeInsStride = 24;//matrix 16 lightmapOffset 4 customData 4
        if (this._renderType == BaseRenderType.SimpleSkinRender) {
            this._wholeInsStride += 4;//simpleAnimatorParams 4
        }
    }

    addNode(insCullInfo: WebGPUBaseRenderNode): number {
        let index = this.renderNodes.add(insCullInfo);
        (insCullInfo.customData as renderNodeCustomData).cullPassIndex = index;
        return index;
    }

    removeNode(insCullInfo: WebGPUBaseRenderNode) {
        if (this.renderNodes.indexof(insCullInfo) != -1) {
            this.renderNodes.remove(insCullInfo);
        }
        return;
    }

    hasNode(insCullInfo: WebGPUBaseRenderNode): boolean {
        return this.renderNodes.indexof(insCullInfo) != -1;
    }

    updateData(nodes: SingletonList<WebGPUBaseRenderNode>) {
        if (nodes.length == 0)
            return;
        //更新RenderNode 增加 减少 移动的Buffer 或者数据改动的buffer
        let elements = nodes.elements;
        let node: WebGPUBaseRenderNode;
        let nodeData: renderNodeCustomData;
        let min = LargeData;
        let max = 0;
        if (this.renderNodes.elements.length > this._maxRenderNodeCount) {
            this._extendRenderNodeBuffer(this.renderNodes.elements.length);
        }
        let visibalMin: number;
        let visibalMax: number;
        for (var i = 0, n = nodes.length; i < n; i++) {
            node = elements[i];
            if (node.visibalRangeBit != 0) {
                visibalMin = node.visibalMin;
                visibalMax = node.visibalMax;
            } else {
                visibalMin = 0;
                visibalMax = 0; // Unused when visibalRangeBit is zero; do not impose a distance cap.
            }
            nodeData = node.customData;
            let cullPassIndex = nodeData.cullPassIndex;
            min = min < cullPassIndex ? min : cullPassIndex;
            max = max > cullPassIndex ? max : cullPassIndex;
            //cullData update
            let cullDataIndex = cullPassIndex * this._wholeCullStride;
            let boundMax = node.bounds.getMax();
            let boundMin = node.bounds.getMin();
            this.buffer_CullNodes[cullDataIndex] = boundMin.x;
            this.buffer_CullNodes[cullDataIndex + 1] = boundMin.y;
            this.buffer_CullNodes[cullDataIndex + 2] = boundMin.z;
            this.buffer_CullNodes[cullDataIndex + 3] = visibalMin;
            this.buffer_CullNodes[cullDataIndex + 4] = boundMax.x;
            this.buffer_CullNodes[cullDataIndex + 5] = boundMax.y;
            this.buffer_CullNodes[cullDataIndex + 6] = boundMax.z;
            this.buffer_CullNodes[cullDataIndex + 7] = visibalMax;
            this.buffer_CullNodes_uint32[cullDataIndex + 8] = node.layer;
            this.buffer_CullNodes_uint32[cullDataIndex + 9] = node.castShadow ? 1 : 0;
            this.buffer_CullNodes_uint32[cullDataIndex + 10] = node.visibalRangeBit;

            //instanceData update
            let instanceIndex = cullPassIndex * this._wholeInsStride;
            this.buffer_InstanceData.set(node.transform.worldMatrix.elements, instanceIndex);

            node._worldParams.writeTo(this.buffer_InstanceData, instanceIndex + this._worldParamsOffset);

            node.lightmapScaleOffset.writeTo(this.buffer_InstanceData, instanceIndex + 16);

            if (this._renderType == BaseRenderType.SimpleSkinRender) {
                let simpleAnimatorParams = node.shaderData.getVector(SimpleSkinnedMeshSprite3D.SIMPLE_SIMPLEANIMATORPARAMS);
                // simpleAnimatorParams.writeTo
                simpleAnimatorParams.writeTo(this.buffer_InstanceData, instanceIndex + 24);
            }

            let record = (node.customData as renderNodeCustomData).batchRecoards;
            for (var j = 0; j < record.length; j++) {
                record[j].batchMark && (record[j].batchMark.notifyChange());
            }
        }
        this.bufferUpdate_CullNodes.x = Math.min(this.bufferUpdate_CullNodes.x, min);
        this.bufferUpdate_CullNodes.y = Math.max(this.bufferUpdate_CullNodes.y, max);

        this.bufferUpdate_InstanceData.x = Math.min(this.bufferUpdate_CullNodes.x, min);
        this.bufferUpdate_InstanceData.y = Math.max(this.bufferUpdate_CullNodes.y, max);

        //update Cull GPU Buffer
        if (this.bufferUpdate_CullNodes.x <= this.bufferUpdate_CullNodes.y) {
            this.deviceBuffer_CullInfos.setData(
                this.buffer_CullNodes,
                this.bufferUpdate_CullNodes.x * this._wholeCullStride * 4,
                this.bufferUpdate_CullNodes.x * this._wholeCullStride * 4,
                (this.bufferUpdate_CullNodes.y + 1 - this.bufferUpdate_CullNodes.x) * this._wholeCullStride * 4
            );
            this.bufferUpdate_CullNodes.x = LargeData;
            this.bufferUpdate_CullNodes.y = -LargeData;
        }
        //update Ins GPU Buffer
        if (this.bufferUpdate_InstanceData.x <= this.bufferUpdate_InstanceData.y) {
            this.deviceBuffer_InstanceData.setData(
                this.buffer_InstanceData,
                this.bufferUpdate_InstanceData.x * this._wholeInsStride * 4,
                this.bufferUpdate_InstanceData.x * this._wholeInsStride * 4,
                (this.bufferUpdate_InstanceData.y + 1 - this.bufferUpdate_InstanceData.x) * this._wholeInsStride * 4
            );
            this.bufferUpdate_InstanceData.x = LargeData;
            this.bufferUpdate_InstanceData.y = -LargeData;
        }
    }
    _needCreateRenderElementBatch: SingletonList<OneBatchMark> = new SingletonList();

    private _renderUpdatePre() {
        let createElementCount = this._needCreateRenderElementBatch.length;
        if (this._maxBatchCount <= this.oneBatchMarks.elements.length) {
            this._extendBatchCountBuffer(this.oneBatchMarks.elements.length);
        }

        //更新IndirectDrawBuffer的update标记位
        for (var i = 0; i < createElementCount; i++) {
            let onebatch = this._needCreateRenderElementBatch.elements[i]
            if (onebatch.batchRenderList.length > 0 && onebatch._needCreateRenderElement) {
                onebatch._createRenderElement();
            }
        }
        this._needCreateRenderElementBatch.clear();

        //更新IndirectDrawBuffer
        if (this.bufferUpdate_IndirectDrawBuffer.x <= this.bufferUpdate_IndirectDrawBuffer.y) {
            this.deviceBuffer_IndirectDrawBuffer.setData(
                this.buffer_IndirectDrawBuffer,
                this.bufferUpdate_IndirectDrawBuffer.x * 5 * 4,
                this.bufferUpdate_IndirectDrawBuffer.x * 5 * 4,
                (this.bufferUpdate_IndirectDrawBuffer.y + 1 - this.bufferUpdate_IndirectDrawBuffer.x) * 5 * 4
            );
            this.bufferUpdate_IndirectDrawBuffer.x = LargeData;
            this.bufferUpdate_IndirectDrawBuffer.y = -LargeData;
        }

        if (!this.needUpdateElemenetIndex)
            return;
        //更新UpdateRender的问题
        this.needUpdateElemenetIndex = false;


        let elements = this.oneBatchMarks.elements;
        let hasExtend: boolean = false;
        {
            let currentCount = 0;
            for (let i = 0; i < elements.length; ++i) {
                let oneBatch = elements[i];
                if (oneBatch && oneBatch.canBatch) {
                    currentCount += oneBatch.elementCount;
                }
            }

            if (currentCount > this._maxRenderElementCount) {
                hasExtend = true;
                this._extendRenderElementCountBuffer(currentCount);
            }
        }

        let elementCount = 0;
        for (var i = 0; i < elements.length; i++) {
            let oneBatch = elements[i];
            if (oneBatch && oneBatch.canBatch) {
                this.batchPosBuffer[i] = elementCount;
                oneBatch._updateElementBuffer(elementCount);
                elementCount += oneBatch.elementCount;

                if (hasExtend && oneBatch.changeFlag == this._deviceBufferChange) {
                    oneBatch.changeOnCreate = true;
                }

            } else {
                this.batchPosBuffer[i] = 0;
            }
        }
        this._cullElementCount = elementCount;
        this.deviceBuffer_batchPosBuffer.setData(this.batchPosBuffer, 0, 0, elements.length * 4);
        this.deviceBuffer_renderElementsInfo.setData(this.buffer_renderElementsInfo, 0, 0, this._cullElementCount * 2 * 4);
    }

    setCullingCamera(cameraCullInfo: CameraCullInfo[], directLightCullInfo: ShadowCullInfo[], spotCullInfo: CameraCullInfo[]) {
        WebGPUBatch_CullDataSet.fillCameraCullData(cameraCullInfo[0], 0, this._cullPlaneData, this._cullPlaneData_Uint32);
        for (var i = 0; i < 4; i++) {
            let index = (i + 1) * BatchCullPass.oneCullNeedFloatCount;
            if (!directLightCullInfo[i]) {
                WebGPUBatch_CullDataSet.fillNOCullData(index, this._cullPlaneData_Uint32);
            } else {
                WebGPUBatch_CullDataSet.fillDirCullData(directLightCullInfo[i], index, this._cullPlaneData, this._cullPlaneData_Uint32);
            }
        }
        if (!spotCullInfo[0]) {
            WebGPUBatch_CullDataSet.fillNOCullData(5 * BatchCullPass.oneCullNeedFloatCount, this._cullPlaneData_Uint32);
        } else {
            WebGPUBatch_CullDataSet.fillSpotCullData(spotCullInfo[0], 5 * BatchCullPass.oneCullNeedFloatCount, this._cullPlaneData, this._cullPlaneData_Uint32);
        }

        this._cullShaderData.setBuffer(Shader3D.propertyNameToID("u_CullInfos"), this._cullPlaneData);
    }

    applyComputeCull() {
        //更新每个Batch有多少个Instance的Buffer
        this._renderUpdatePre();
        //进行ComputeShader裁剪  一次裁剪 得到所有裁剪结果
        this._dispartchParams.set(Math.ceil(this.renderNodes.elements.length / BatchCullPass.CULLING_WORKGROUP_SIZE), 1, 1);

        this._cullShaderData.setInt(Shader3D.propertyNameToID("u_computeMaxID"), this.renderNodes.elements.length);

        if (this._dispartchParams.x > 0) {
            this._computeCommandBuffer.addDispatchCommand(this._computeShader, this._shaderDefine, this._cullShaderList, this._dispartchParams);
            this._computeCommandBuffer.executeCMDs();
            this._computeCommandBuffer.clearCMDs();
        }
    }

    applyGetResoultCull(cullMode: BatchCullMode, cullInfoIndex: number, agent: WebGPUMeshRenderBatchAgent) {
        if (this._cullElementCount == 0)
            return;
        let bitOffset;
        let isShadow: boolean;
        let cullChange: boolean;
        let oldRes: boolean;
        switch (cullMode) {
            case BatchCullMode.Camera:
                bitOffset = 0;
                isShadow = false;
                cullChange = agent._cameraChangeMask == Stat.loopCount;
                break;

            case BatchCullMode.DirectLight:
                bitOffset = 1 + cullInfoIndex;
                isShadow = true;
                cullChange = agent._dirCullChangeMask == Stat.loopCount;
                break;

            case BatchCullMode.Spot:
                bitOffset = 5;
                isShadow = true;
                break;
        }
        this._getResultParamsArray[0] = this.oneBatchMarks.elements.length;
        this._getResultParamsArray[1] = this._cullElementCount;
        this._getResultParamsArray[2] = bitOffset;
        // v4.se(this.oneBatchMarks.elements.length, this._cullElementCount, bitOffset,   this._getResultParamsArray);////x:max batchCount y:elementCount z:cullobitData  
        this._getResoultShaderData.setBuffer(Shader3D.propertyNameToID("u_getResultParamsArray"), this._getResultParamsArray as any);
        this._dispartchParams.set(Math.ceil(this.oneBatchMarks.elements.length / BatchCullPass.CULLING_WORKGROUP_SIZE), 1, 1);
        if (this._dispartchParams.x > 0) {
            this._getCullInfoCommandBuffer.addDispatchCommand(this._clearCullResShader, this._shaderDefine, this._getResoultShaderList, this._dispartchParams);
        }
        this._dispartchParams.set(Math.ceil(this._cullElementCount / BatchCullPass.CULLING_WORKGROUP_SIZE), 1, 1);
        if (this._dispartchParams.x > 0) {
            this._getCullInfoCommandBuffer.addDispatchCommand(this._getCullResoultShader, this._shaderDefine, this._getResoultShaderList, this._dispartchParams);
        }
        this._getCullInfoCommandBuffer.executeCMDs();
        this._getCullInfoCommandBuffer.clearCMDs();
    }

    private _getResultParamsArray: Uint32Array = new Uint32Array(8);
    appendRenderELement(cullMode: BatchCullMode, cullInfoIndex: number, batchQueue: WebGPUBatchQueue, cullData: any, context: WebGPURenderContext3D, agnet: WebGPUMeshRenderBatchAgent) {
        // if (this._cullElementCount == 0)
        //     return;
        let bitOffset;
        let isShadow: boolean;
        let cullChange: boolean;
        let oldRes: boolean;
        switch (cullMode) {
            case BatchCullMode.Camera:
                bitOffset = 0;
                isShadow = false;
                cullChange = agnet._cameraChangeMask == Stat.loopCount;

                break;
            case BatchCullMode.DirectLight:
                bitOffset = 1 + cullInfoIndex;
                isShadow = true;
                cullChange = agnet._dirCullChangeMask == Stat.loopCount;
                break;
            case BatchCullMode.Spot:
                bitOffset = 5;
                isShadow = true
        }
        this._getResultParamsArray[0] = this.oneBatchMarks.elements.length;
        this._getResultParamsArray[1] = this._cullElementCount;
        this._getResultParamsArray[2] = bitOffset;
        // v4.se(this.oneBatchMarks.elements.length, this._cullElementCount, bitOffset,   this._getResultParamsArray);////x:max batchCount y:elementCount z:cullobitData  
        this._getResoultShaderData.setBuffer(Shader3D.propertyNameToID("u_getResultParamsArray"), this._getResultParamsArray as any);
        this._dispartchParams.set(Math.ceil(this.oneBatchMarks.elements.length / BatchCullPass.CULLING_WORKGROUP_SIZE), 1, 1);

        if (this._dispartchParams.x > 0) {
            this._getCullInfoCommandBuffer.addDispatchCommand(this._clearCullResShader, this._shaderDefine, this._getResoultShaderList, this._dispartchParams);
        }

        this._dispartchParams.set(Math.ceil(this._cullElementCount / BatchCullPass.CULLING_WORKGROUP_SIZE), 1, 1);
        if (this._dispartchParams.x > 0) {
            this._getCullInfoCommandBuffer.addDispatchCommand(this._getCullResoultShader, this._shaderDefine, this._getResoultShaderList, this._dispartchParams);
        }
        this._getCullInfoCommandBuffer.executeCMDs();
        this._getCullInfoCommandBuffer.clearCMDs();
        this._quickSortList.length = 0;

        for (var i = 0, n = this.oneBatchMarks.elements.length; i < n; i++) {
            let batchMark = this.oneBatchMarks.elements[i];
            if (batchMark && batchMark.indexOfCullPass != -1 && batchMark.canBatch) {
                if (batchMark.cullInsert(cullMode, cullData, isShadow)) {
                    if (context.cameraUpdateMask == batchMark.cullUpdateMark) {
                        //batchQueue.opaqueQueue.addRenderElement(batchMark.renderElement);
                        this._quickSortList.add(batchMark.renderElement);
                        if (cullMode == BatchCullMode.Camera) {
                            batchMark.cullAdditionalInfo.camCullRes = true;
                        } else if (cullMode == BatchCullMode.DirectLight) {
                            batchMark.cullAdditionalInfo.dirCullRes = true;
                        } else if (cullMode == BatchCullMode.Spot) {
                            batchMark.cullAdditionalInfo.spotCullRes = true;
                        }
                    } else if (!cullChange && batchMark.stateChangeMask != Stat.loopCount) {
                        let oldRes = (cullMode == BatchCullMode.Camera) ? batchMark.cullAdditionalInfo.camCullRes : batchMark.cullAdditionalInfo.dirCullRes;
                        if (oldRes)
                            this._quickSortList.add(batchMark.renderElement);
                    } else {
                        let res: boolean = false;
                        if (WebGPUBatch_CullDataSet.quickOneMarkBatchCull(batchMark, cullMode, cullData, context.cameraUpdateMask, cullInfoIndex)) {
                            this._quickSortList.add(batchMark.renderElement);
                            res = true;
                        }
                        if ((cullMode == BatchCullMode.Camera))
                            batchMark.cullAdditionalInfo.camCullRes = res;
                        else if (cullMode == BatchCullMode.DirectLight) {
                            batchMark.cullAdditionalInfo.dirCullRes = res;
                        }
                        else if (cullMode == BatchCullMode.Spot) {
                            batchMark.cullAdditionalInfo.spotCullRes = res;
                        }
                    }
                }
            }
        }
        BatchAgentSortUtil.quickSortInPlace(this._quickSortList.elements, 0, this._quickSortList.length - 1);
        //Debug Log
        //let array = [];
        //for (let i = 0; i < this._quickSortList.length - 1; i++) {
        //    array.push(this._quickSortList.elements[i].materialRenderQueue);
        //}
        //console.log(array);
        let resoultelement = this._quickSortList.elements;
        for (var i = 0, n = this._quickSortList.length; i < n; i++) {
            batchQueue.opaqueQueue.addRenderElement(resoultelement[i]);
        }
    }

    addOneBatchMark(oneBathMark: OneBatchMark) {
        let index = this.oneBatchMarks.add(oneBathMark);
        oneBathMark.indexOfCullPass = index;
    }

    removeOneBatchMark(oneBathMark: OneBatchMark) {
        this.oneBatchMarks.remove(oneBathMark);
        oneBathMark.indexOfCullPass = -1;
    }

    release(): void {
        this.oneBatchMarks.release();
        this.oneBatchMarks = null;
        this.renderNodes.release();
        this.renderNodes = null;
        this.renderOneBatchs.clear();
        this.renderOneBatchs = null;
        this.deviceBuffer_CullInfos.destroy();
        this.buffer_CullNodes = null;
        this.buffer_CullNodes_uint32 = null;
        this.deviceBuffer_InstanceData.destroy();
        this.buffer_InstanceData = null;
        this.deviceBuffer_CullResourse.destroy();
        this.deviceBuffer_IndirectDrawBuffer.destroy();
        this.buffer_IndirectDrawBuffer = null;
        this.deviceBuffer_renderElementsInfo.destroy();
        this.buffer_renderElementsInfo = null;
        this.deviceBuffer_batchPosBuffer.destroy();
        this.batchPosBuffer = null;
        this.deviceBuffer_worldInstance.destroy();
        this.deviceBuffer_LightmapScaleOffset.destroy();
        if (this.deviceBuffer_simpleSkinInstance) {
            this.deviceBuffer_simpleSkinInstance.destroy();
        }
        this._cullPlaneData = null;
        this._cullPlaneData_Uint32 = null;
        this._cullShaderData.destroy();
        this._deviceBufferShaderData.destroy();
        this._getResoultShaderData.destroy();
    }
}
