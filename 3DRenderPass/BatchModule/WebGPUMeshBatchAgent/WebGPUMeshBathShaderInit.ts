import { LayaGL } from "../../../../../layagl/LayaGL";
import { Shader3D } from "../../../../../RenderEngine/RenderShader/Shader3D";
import { ComputeShader } from "../../../../DriverDesign/RenderDevice/ComputeShader/ComputeShader";
import { ShaderDataType } from "../../../../DriverDesign/RenderDevice/ShaderData";
import { ShaderDefine } from "../../../../RenderModuleData/Design/ShaderDefine";
import { BatchCullPass } from "./BatchCullPass";
// import cullBatchCompute from "./shaderCode/cullBatchCompute.fs"
// import getRenderResourt from "./shaderCode/getRenderResourt.fs"

import CullResourceCommon from "./shaderCode/CullResultCommon.glsl"
import ClearCullResultCode from "./shaderCode/ClearCullResult.cs.glsl"
import GetCullResultCode from "./shaderCode/GetCullResult.cs.glsl"
import CullBatchComputeCode from "./shaderCode/CullBatchCompute.cs.glsl"

export class WebGPUMeshBathShaderInit {
    static inited: boolean = false;
    static renderCommandMap: string = "StorageInstanceBatch";
    static cullComputeShader: ComputeShader;
    static getCullResoultComputeShader: ComputeShader;
    static clearCullResourceShader: ComputeShader;

    /**
     * @en Using instance
     * @zh instance调用宏
     */
    static SHADERDEFINE_GPU_INSTANCE: ShaderDefine;
    static init() {
        WebGPUMeshBathShaderInit.SHADERDEFINE_GPU_INSTANCE = Shader3D.getDefineByName("GPU_Storage_INSTANCE");
        this._createComputeShader();
        this._createClearCoumputeShader();
        // this._initRenderMap();
        WebGPUMeshBathShaderInit.inited = true;
    }

    static _createComputeShader() {
        let uniformMap = LayaGL.renderDeviceFactory.createGlobalUniformMap("BatchCull_CullInfos");
        uniformMap.addShaderUniformArray(Shader3D.propertyNameToID("u_CullInfos"), "u_CullInfos", ShaderDataType.Vector4, BatchCullPass.TotleCullNeedV4Count);
        uniformMap.addShaderUniform(Shader3D.propertyNameToID("u_computeMaxID"), "u_computeMaxID", ShaderDataType.Int);

        let uniformMap1 = LayaGL.renderDeviceFactory.createGlobalUniformMap("BatchCull_NodeInfo");
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("CullInfoDatas"), "CullInfoDatas", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("CullResourtBuffer"), "CullResourtBuffer", ShaderDataType.DeviceBuffer);

        let computeShader = ComputeShader.createComputeShader(`cullBatchCompute`, CullBatchComputeCode, [uniformMap, uniformMap1]);
        WebGPUMeshBathShaderInit.cullComputeShader = computeShader;
    }

    static _createClearCoumputeShader() {
        let uniformMap = LayaGL.renderDeviceFactory.createGlobalUniformMap("BatchCull_getResultParams");
        //x:max batchCount y:elementCount z:cullobitData  
        uniformMap.addShaderUniformArray(Shader3D.propertyNameToID("u_getResultParamsArray"), "u_getResultParamsArray", ShaderDataType.Vector4u, 2);
        //主要用来处理indirectDrawBuffer  elementsInfoBuffer
        let uniformMap1 = LayaGL.renderDeviceFactory.createGlobalUniformMap("BatchCull_getResultNode");
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("IndirectArgsBuffer"), "IndirectArgsBuffer", ShaderDataType.DeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("BatchPosBuffer"), "BatchPosBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("CullResourtBuffer"), "CullResourtBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("ElementsInfoBuffer"), "ElementsInfoBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("InstanceDatasBuffer"), "InstanceDatasBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("WorldInsDatasBuffer"), "WorldInsDatasBuffer", ShaderDataType.DeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("LightmapOffsetDatasBuffer"), "LightmapOffsetDatasBuffer", ShaderDataType.DeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("SimpleSkinInsDatasBuffer"), "SimpleSkinInsDatasBuffer", ShaderDataType.DeviceBuffer);

        Shader3D.addInclude("CullResourceCommon.glsl", CullResourceCommon);

        WebGPUMeshBathShaderInit.getCullResoultComputeShader = ComputeShader.createComputeShader("GetRenderResult", GetCullResultCode, [uniformMap, uniformMap1]);

        WebGPUMeshBathShaderInit.clearCullResourceShader = ComputeShader.createComputeShader("ClearCullResult", ClearCullResultCode, [uniformMap, uniformMap1]);
    }

    static _initRenderMap() {
        const spriteParms = LayaGL.renderDeviceFactory.createGlobalUniformMap("StorageInstanceBatch");
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("instanceIDBuffer"), "instanceIDBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("BatchPosBuffer"), "BatchPosBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("InstanceDatasBuffer"), "InstanceDatasBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("u_oneBathMarkIndex"), "u_oneBathMarkIndex", ShaderDataType.Vector4);
    }
}