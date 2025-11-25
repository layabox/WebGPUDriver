import { NotImplementedError } from "../../../../utils/Error";
import { WebGPURenderEngine } from "../WebGPURenderEngine";
import { ComputeShaderProcessInfo, IComputeShader } from "../../../DriverDesign/RenderDevice/ComputeShader/IComputeShader";
import { WebGPUCommandUniformMap } from "../WebGPUCommandUniformMap";
import { WebGPUBindGroupHelper, WebGPUUniformPropertyBindingInfo } from "../WebGPUBindGroupHelper";
import { Shader3D } from "../../../../RenderEngine/RenderShader/Shader3D";
import { GLSLForVulkanGenerator } from "../GLSLForVulkanGenerator";

const _defineStrings: Array<string> = [];

export class WebGPUComputeShaderInstance implements IComputeShader {
    static idCounter: number = 0;

    private _device;

    private _shaderModule: GPUShaderModule | null = null;

    private _pipelineCache: Map<string, GPUComputePipeline> = new Map();

    private _gpuPipelineLayout: GPUPipelineLayout;

    private _entryPoints: string[] = [];

    _id: number = WebGPUComputeShaderInstance.idCounter++;

    name: string;

    uniformSetMap: Map<number, WebGPUUniformPropertyBindingInfo[]> = new Map();
    uniformCommandMap: WebGPUCommandUniformMap[];
    compilete: boolean = false;

    constructor(name: string) {

        this._device = WebGPURenderEngine._instance.getDevice();
        this.name = name;
    }
    HasKernel(kernel: string): boolean {
        throw new NotImplementedError();
    }


    /**
     * 序列化着色器
     * @returns 序列化后的着色器
     */
    _serializeShader(): ArrayBuffer {
        throw new NotImplementedError();
    }

    /**
     * 反序列化着色器
     * @param buffer 序列化后的着色器
     * @returns 是否反序列化成功
     */
    _deserialize(buffer: ArrayBuffer): boolean {
        throw new NotImplementedError();
    }

    /**
     * 编译计算着色器
     * @param info 着色器编译信息
     */
    public compile(info: ComputeShaderProcessInfo): void {
        const engine = WebGPURenderEngine._instance;

        let node = info.node;
        let compileDefine = info.defineData;
        _defineStrings.length = 0;
        Shader3D._getNamesByDefineData(compileDefine, _defineStrings);

        let other = info.uniformMaps as WebGPUCommandUniformMap[];
        for (let i = 0, n = other.length; i < n; i++) {
            this.uniformSetMap.set(i, WebGPUBindGroupHelper.createBindPropertyInfoArrayByCommandMap(i, [other[i]._stateName], true));
        }
        this.uniformCommandMap = other;

        let processResult = GLSLForVulkanGenerator.proccessCompute(_defineStrings, this.uniformCommandMap, this.uniformSetMap, node, info.name);
        let glsl = processResult.code;
        let splitSampler = processResult.hasSampler;

        let spvRes = engine.shaderCompiler.glslang.glsl450_combine_to_spirv(glsl, 'compute', splitSampler);

        if (!spvRes.success) {
            console.error(`WebGPUComputeShaderInstance ${info.name} compile error:`, spvRes.info_log);
            return;
        }

        let spriv = new Uint8Array(spvRes.spirv.buffer, spvRes.spirv.byteOffset, spvRes.spirv.byteLength);

        let wgls = engine.shaderCompiler.naga.spirv_to_wgsl(spriv, false);
        if (engine.wgslLanguageFeatures.has("readonly_and_readwrite_storage_textures")) {
            wgls = "requires readonly_and_readwrite_storage_textures;\n\n" + wgls;
        }

        //创建BindGroupLayouts
        this._shaderModule = this._device.createShaderModule({
            code: wgls
        });

        this._shaderModule.getCompilationInfo().then((value: GPUCompilationInfo) => {
            if (value.messages.length > 0) {
                console.warn("WebGPUComputeShaderInstance compile info:", value.messages);
            }
        });
        this.compilete = true;
    }

    getPipelineDescriptor(entryPoint: string): GPUComputePipelineDescriptor {
        let descriptor: GPUComputePipelineDescriptor = {
            label: this.name,
            layout: null,
            compute: {
                module: this._shaderModule!,
                entryPoint: entryPoint
            }
        };

        return descriptor;
    };
} 