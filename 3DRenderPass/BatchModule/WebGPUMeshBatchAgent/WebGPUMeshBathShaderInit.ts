import { LayaGL } from "../../../../../layagl/LayaGL";
import { Shader3D } from "../../../../../RenderEngine/RenderShader/Shader3D";
import { ComputeShader } from "../../../../DriverDesign/RenderDevice/ComputeShader/ComputeShader";
import { ShaderDataType } from "../../../../DriverDesign/RenderDevice/ShaderData";
import { ShaderDefine } from "../../../../RenderModuleData/Design/ShaderDefine";
import { BatchCullPass } from "./BatchCullPass";
import cullBatchCompute from "./shaderCode/cullBatchCompute.fs"
import getRenderResourt from "./shaderCode/getRenderResourt.fs"
export class WebGPUMeshBathShaderInit {
    static inited: boolean = false;
    static renderCommandMap: string = "StorageInstanceBatch";
    static cullComputeShader: ComputeShader;
    static getCullResoultComputeShader: ComputeShader;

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
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("cullInfoDatas"), "cullInfoDatas", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("cullResourt"), "cullResourt", ShaderDataType.DeviceBuffer);

        let computeShader = ComputeShader.createComputeShader(`cullBatchCompute`, cullBatchCompute, [uniformMap, uniformMap1]);
        WebGPUMeshBathShaderInit.cullComputeShader = computeShader;
    }

    static _createClearCoumputeShader() {
        let uniformMap = LayaGL.renderDeviceFactory.createGlobalUniformMap("BatchCull_getResultParams");
        //x:max batchCount y:elementCount z:cullobitData  
        uniformMap.addShaderUniformArray(Shader3D.propertyNameToID("u_getResultParamsArray"), "u_getResultParamsArray", ShaderDataType.Vector4u, 2);
        //主要用来处理indirectDrawBuffer  elementsInfoBuffer
        let uniformMap1 = LayaGL.renderDeviceFactory.createGlobalUniformMap("BatchCull_getResultNode");
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("indirectArgs"), "indirectArgs", ShaderDataType.DeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("batchPosBuffer"), "batchPosBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("cullResourt"), "cullResourt", ShaderDataType.ReadOnlyDeviceBuffer);
        uniformMap1.addShaderUniform(Shader3D.propertyNameToID("elementsInfoBuffer"), "elementsInfoBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
         uniformMap1.addShaderUniform(Shader3D.propertyNameToID("instanceDatas"), "instanceDatas", ShaderDataType.ReadOnlyDeviceBuffer);
         uniformMap1.addShaderUniform(Shader3D.propertyNameToID("worldinsDatas"), "worldinsDatas", ShaderDataType.DeviceBuffer);
         uniformMap1.addShaderUniform(Shader3D.propertyNameToID("lightmapOffsetDatas"), "lightmapOffsetDatas", ShaderDataType.DeviceBuffer);

        WebGPUMeshBathShaderInit.getCullResoultComputeShader = ComputeShader.createComputeShader("getRenderResourt", getRenderResourt, [uniformMap, uniformMap1]);
    }



    static _initRenderMap() {
        const spriteParms = LayaGL.renderDeviceFactory.createGlobalUniformMap("StorageInstanceBatch");
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("instanceIDBuffer"), "instanceIDBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("batchPosBuffer"), "batchPosBuffer", ShaderDataType.ReadOnlyDeviceBuffer);
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("instanceDatas"), "instanceDatas", ShaderDataType.ReadOnlyDeviceBuffer);
        spriteParms.addShaderUniform(Shader3D.propertyNameToID("u_oneBathMarkIndex"), "u_oneBathMarkIndex", ShaderDataType.Vector4);
    }
}