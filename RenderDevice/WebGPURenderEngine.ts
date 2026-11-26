import { Laya } from "../../../../Laya";
import { RenderCapable } from "../../../RenderEngine/RenderEnum/RenderCapable";
import { RenderParams } from "../../../RenderEngine/RenderEnum/RenderParams";
import { RenderTargetFormat } from "../../../RenderEngine/RenderEnum/RenderTargetFormat";
import { EventDispatcher } from "../../../events/EventDispatcher";
import { NotImplementedError } from "../../../utils/Error";
import { IRenderEngine } from "../../DriverDesign/RenderDevice/IRenderEngine";
import { ITextureContext } from "../../DriverDesign/RenderDevice/ITextureContext";
import { InternalTexture } from "../../DriverDesign/RenderDevice/InternalTexture";
import { IDefineDatas } from "../../RenderModuleData/Design/IDefineDatas";
import { ShaderDefine } from "../../RenderModuleData/Design/ShaderDefine";
import { WebGPUShaderCompiler } from "./ShaderCompiler/WebGPUShaderCompiler";
import { WebGPUBindGroupCache } from "./WebGPUBindGroupCache";
import { WebGPUCapable } from "./WebGPUCapable";
import { WebGPUInternalRT } from "./WebGPUInternalRT";
import { WebGPUPipelineCache } from "./WebGPUPipelineCache";
import { WebGPUShaderData } from "./WebGPUShaderData";
import { WebGPUGlobal } from "./WebGPUStatis/WebGPUGlobal";
import { WebGPUTextureContext, WebGPUTextureFormat } from "./WebGPUTextureContext";
import { WebGPUBufferManager } from "./WebGPUUniform/WebGPUBufferManager";
import { isWebGEGLSLSupportEnabled, requestWebGEGLSLSupport } from "./WebGPUVendorFeatures";

export class WebGPUConfig {
    /**
     * Defines the category of adapter to use.
     */
    powerPreference: GPUPowerPreference;
    /**
     * Defines the device descriptor used to create a device.
     */
    deviceDescriptor?: GPUDeviceDescriptor = {};
    /**
     * context params 
     */
    swapChainFormat?: WebGPUTextureFormat;
    /**
     * canvans alpha mode
     */
    alphaMode: GPUCanvasAlphaMode = 'opaque';
    /**
     * attach canvans usage
     * 部分运行时（如 LayaNative、小游戏环境）不暴露 GPUTextureUsage 全局对象，
     * 此时按 WebGPU 规范取值兜底：COPY_SRC=0x01, RENDER_ATTACHMENT=0x10
     */
    usage?: GPUTextureUsageFlags = (typeof GPUTextureUsage !== "undefined") ? (GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC) : (0x10 | 0x01);
    /**
     * color space
     */
    colorSpace? = 'srgb' /* default="srgb" */;
    /**
     * depth and stencil
     */
    depthStencilFormat = WebGPUTextureFormat.depth24plus_stencil8;
    /**
     * 屏幕渲染目标的深度/模板格式。默认 depth24plus_stencil8（与原来一致，整块全屏深度纹理）。
     * 纯 2D 场景可设为 RenderTargetFormat.None，跳过屏幕深度纹理分配，节省一块全屏显存。
     * @en Depth/stencil format of the screen render target. Set to RenderTargetFormat.None to skip
     * allocating the full-screen depth texture (useful for pure-2D canvases).
     */
    screenDepthStencilFormat: RenderTargetFormat = RenderTargetFormat.DEPTHSTENCIL_24_8;
    /**
     * multi sample（msaa = 4x）
     */
    msaa = false;
}

/**
 * WebGPU渲染引擎
 */
export class WebGPURenderEngine extends EventDispatcher implements IRenderEngine {
    //static _offscreenFormat: GPUTextureFormat;
    static _instance: WebGPURenderEngine;
    _isShaderDebugMode: boolean;

    private _canvas: HTMLCanvasElement;
    _config: WebGPUConfig;

    _context: GPUCanvasContext;

    _preferredFormat: GPUTextureFormat;

    _screenResized: boolean = false;
    _screenRT: WebGPUInternalRT; //屏幕渲染目标（绑定Canvas）

    _remapZ: boolean = false;
    _screenInvertY: boolean = true;
    _lodTextureSample: boolean = false;
    _breakTextureSample: boolean = false;

    _framePassCount: number = 0;

    //用于GPU时间戳
    private _timingCount: number = 0;
    private _timingAverage: number = 0;
    private _timingQuerySum: number = 0;
    private _timingQueryStart: number = 0;

    private _adapter: GPUAdapter;
    private _device: GPUDevice;
    private _supportCapatable: WebGPUCapable;
    private _textureContext: WebGPUTextureContext;

    private _adapterSupportedExtensions: GPUFeatureName[];
    private _deviceEnabledExtensions: GPUFeatureName[];

    readonly wgslLanguageFeatures: WGSLLanguageFeatures;

    gpuBufferMgr: WebGPUBufferManager; //GPU大内存管理器

    useSPRIV: boolean = false;

    /**
     * @en Whether each pooled UBO GPUBuffer uploads one continuous range from its first dirty block to its last dirty block. This reduces writeBuffer calls at the cost of uploading unchanged data between dirty blocks.
     * @zh 池化 UBO 是否从首个脏块到最后一个脏块一次性连续上传。开启后会减少 writeBuffer 调用次数，但会额外上传脏块之间未变化的数据。
     */
    get reduceWriteBufferCalls(): boolean {
        return this.gpuBufferMgr.reduceWriteBufferCalls;
    }

    set reduceWriteBufferCalls(value: boolean) {
        this.gpuBufferMgr.reduceWriteBufferCalls = value;
    }

    /**
     * @en Upper bound on wasted upload bytes when merging dirty blocks: a run of uploads may span clean blocks as long as the extra clean blocks do not exceed this ratio times the dirty blocks in the run, so total upload volume is amplified by at most (1 + this value). 0.25 means at most 25% extra bytes. Set 0 to only merge adjacent blocks; reduceWriteBufferCalls forces a single whole-span upload regardless.
     * @zh 合并脏块上传时允许浪费的比例上限:一段上传可以跨越干净块，只要多传的干净块数不超过该值乘以段内脏块数，上传总量最多放大 (1 + 该值) 倍。0.25 表示最多多传 25% 字节。设为 0 只合并相邻块;reduceWriteBufferCalls 会无视比例整段一次性上传。
     */
    get uploadWasteRatio(): number {
        return this.gpuBufferMgr.uploadWasteRatio;
    }

    set uploadWasteRatio(value: number) {
        this.gpuBufferMgr.uploadWasteRatio = value;
    }

    globalId: number;
    objectName: string = 'WebGPURenderEngine';

    shaderCompiler: WebGPUShaderCompiler;

    bindGroupCache: WebGPUBindGroupCache;
    pipelineCache: WebGPUPipelineCache;

    /**
     * 实例化一个webgpuEngine
     */
    constructor(config: WebGPUConfig, canvas: any) {
        super();
        this._config = config;
        this._canvas = canvas;
        if (navigator.gpu) {
            WebGPURenderEngine._instance = this;
            this.wgslLanguageFeatures = navigator.gpu.wgslLanguageFeatures;
        }
        else console.error('WebGPU is not supported by your browser');

        this.gpuBufferMgr = new WebGPUBufferManager(this, true);

        this.shaderCompiler = new WebGPUShaderCompiler();
    }

    /**
     * 获取适配器
     */
    private _getAdapter(): Promise<GPUAdapter> {
        return navigator.gpu!.requestAdapter({ powerPreference: this._config.powerPreference });
    }

    /**
     * 初始化适配器
     * @param adapter 
     */
    private _initAdapter(adapter: GPUAdapter) {
        if (!adapter) {
            throw 'Could not retrieve a WebGPU adapter (adapter is null).';
        } else {
            this._adapter = adapter;
            const deviceDescriptor = this._config.deviceDescriptor || (this._config.deviceDescriptor = {});
            this._adapterSupportedExtensions = [];
            this._adapter.features?.forEach(feature => this._adapterSupportedExtensions.push(feature as GPUFeatureName));
            requestWebGEGLSLSupport(adapter, deviceDescriptor);
            if (deviceDescriptor?.requiredFeatures) {
                const requestedExtensions = deviceDescriptor.requiredFeatures;
                const validExtensions: GPUFeatureName[] = [];
                for (const extension of requestedExtensions)
                    if (this._adapterSupportedExtensions.indexOf(extension) !== -1)
                        validExtensions.push(extension);
                    else {
                        console.warn(`WebGPU: ${extension} is not supported by the adapter.`);
                    }
                deviceDescriptor.requiredFeatures = validExtensions;
            }
        }
    }

    /**
     * 获取WebGPU设备
     * @param deviceDescriptor 
     */
    private _getGPUdevice(deviceDescriptor: GPUDeviceDescriptor): Promise<GPUDevice> {
        this._supportCapatable = new WebGPUCapable(deviceDescriptor);
        // 用 adapter limits 提到上限。WebGPU spec 默认 maxTextureDimension2D=8192，
        // 大 mesh (>8192 顶点) 烘焙 attribute texture 会触发 GPUValidationError。
        deviceDescriptor = deviceDescriptor || {};
        if (this._adapter && !deviceDescriptor.requiredLimits) {
            const al = this._adapter.limits;
            deviceDescriptor.requiredLimits = {
                maxTextureDimension1D: al.maxTextureDimension1D,
                maxTextureDimension2D: al.maxTextureDimension2D,
                maxTextureDimension3D: al.maxTextureDimension3D,
                maxTextureArrayLayers: al.maxTextureArrayLayers,
                // MRT 同时受附件数量和颜色输出预算限制，默认申请适配器支持的上限。
                maxColorAttachments: al.maxColorAttachments,
                maxColorAttachmentBytesPerSample: al.maxColorAttachmentBytesPerSample,
                maxBufferSize: al.maxBufferSize,
                maxStorageBufferBindingSize: al.maxStorageBufferBindingSize,
                maxUniformBufferBindingSize: al.maxUniformBufferBindingSize,
                maxComputeWorkgroupStorageSize: al.maxComputeWorkgroupStorageSize,
                maxComputeInvocationsPerWorkgroup: al.maxComputeInvocationsPerWorkgroup,
                maxComputeWorkgroupSizeX: al.maxComputeWorkgroupSizeX,
                maxComputeWorkgroupSizeY: al.maxComputeWorkgroupSizeY,
                maxComputeWorkgroupSizeZ: al.maxComputeWorkgroupSizeZ,
                maxComputeWorkgroupsPerDimension: al.maxComputeWorkgroupsPerDimension,
            };
        }
        return this._adapter.requestDevice(deviceDescriptor);
    }

    /**
     * 显示错误信息
     * @param event 
     */
    private _unCapturedErrorCall(event: Event) {
        console.warn('WebGPU unCaptured error: ' + (event as GPUUncapturedErrorEvent).error);
        console.warn('WebGPU unCaptured error message: ' + (event as GPUUncapturedErrorEvent).error.message);
    }

    /**
     * 设备丢失
     * @param info 
     */
    private _deviceLostCall(info: GPUDeviceLostInfo) {
        console.error('WebGPU context lost' + info);
        this.bindGroupCache?.clearCache();
        // pipeline/layout 持有的 GPURenderPipeline/GPUPipelineLayout 绑定旧 device，一并清掉，避免设备重建后复用失效对象
        this.pipelineCache?.clearCache();
    }

    /**
     * 初始化WebGPU设备
     * @param device 
     */
    private _initDevice(device: GPUDevice) {
        this._device = device;
        this._deviceEnabledExtensions = [];
        this._device.features.forEach(element => {
            this._deviceEnabledExtensions.push(element as GPUFeatureName);
        });
        if (isWebGEGLSLSupportEnabled(this._device)) {
            console.log("WebGPU: Huawei WebGE native GLSL shader modules enabled.");
        }
        this._device.addEventListener('uncapturederror', this._unCapturedErrorCall);
        this._device.lost.then(this._deviceLostCall);
    }

    /**
     * 初始化WebGPU
     */
    async _initAsync(): Promise<any> {
        return this._getAdapter().then((adapter: GPUAdapter | null) => {
            this._initAdapter(adapter);
            return this._getGPUdevice(this._config.deviceDescriptor);
        }).then((device: GPUDevice) => {
            this._initDevice(device);
            console.log('WebGPU start');
            return Promise.resolve();
        }, (e) => {
            console.log(e);
            throw 'Could not get WebGPU device';
        }).then(() => {
            return this.shaderCompiler.init();
        });
    }

    /**
     * 画布尺寸改变
     * @param width 
     * @param height 
     */
    resizeOffScreen(width: number, height: number): void {
        const w = width | 0;
        const h = height | 0;
        if (w === 0 || h === 0) return;
        if (!this._screenRT
            || this._screenRT._textures[0].width !== w
            || this._screenRT._textures[0].height !== h) {
            //console.log('canvas resize =', w, h);
            this._createScreenRT();
        }
    }

    getDevice(): GPUDevice {
        return this._device;
    }

    /**
     * 上传数据
     */
    upload() {
        this.gpuBufferMgr.upload();
    }

    /**
     * 设置WebGPU画图上下文
     */
    private _initContext() {
        this._context = this._canvas.getContext('webgpu') as GPUCanvasContext;
        if (!this._context)
            throw 'Could not get context';

        this._preferredFormat = navigator.gpu.getPreferredCanvasFormat();

        const format = this._config.swapChainFormat || (this._preferredFormat == WebGPUTextureFormat.bgra8unorm ? WebGPUTextureFormat.bgra8unorm : WebGPUTextureFormat.rgba8unorm);

        const usage = this._config.usage ?? GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC;
        this._context.configure({
            device: this._device,
            format,
            usage,
            alphaMode: this._config.alphaMode,
        });
        //WebGPURenderEngine._offscreenFormat = format;
    }

    /**
     * 初始化渲染引擎
     */
    async initRenderEngine() {
        await this._initAsync();
        this._initContext();

        this._textureContext = new WebGPUTextureContext(this);
        this._createScreenRT();
    }

    copySubFrameBuffertoTex(texture: InternalTexture, level: number, xoffset: number, yoffset: number, x: number, y: number, width: number, height: number): void {
        throw new NotImplementedError;
    }

    /**@internal */
    private _propertyNameMap: any = {};
    /**@internal */
    private _propertyNameCounter: number = 0;
    propertyNameToID(name: string): number {
        if (this._propertyNameMap[name] !== undefined) {
            return this._propertyNameMap[name];
        } else {
            const id = this._propertyNameCounter++;
            this._propertyNameMap[name] = id;
            this._propertyNameMap[id] = name;
            return id;
        }
    }
    propertyIDToName(id: number): string {
        return this._propertyNameMap[id];
    }

    /**@internal */
    private _defineMap: { [key: string]: ShaderDefine } = {};
    /**@internal */
    private _defineCounter: number = 0;
    /**@internal */
    private _maskMap: { [key: number]: string }[] = [];
    getDefineByName(name: string): ShaderDefine {
        let define: ShaderDefine = this._defineMap[name];
        if (!define) {
            const maskMap = this._maskMap;
            const counter = this._defineCounter;
            const index = Math.floor(counter / 32);
            const value = 1 << counter % 32;
            define = new ShaderDefine(index, value);
            this._defineMap[name] = define;
            if (index === maskMap.length) {
                maskMap.length++;
                maskMap[index] = {};
            }
            maskMap[index][value] = name;
            this._defineCounter++;
        }
        return define;
    }
    getNamesByDefineData(defineData: IDefineDatas, out: string[]): void {
        const maskMap: Array<{ [key: number]: string }> = this._maskMap;
        const mask: Array<number> = defineData._mask;
        out.length = 0;
        for (let i = 0, n = defineData._length; i < n; i++) {
            const subMaskMap: { [key: number]: string } = maskMap[i];
            const subMask: number = mask[i];
            for (let j = 0; j < 32; j++) {
                const d = 1 << j;
                if (subMask > 0 && d > subMask) //如果31位存在subMask为负数, 避免break
                    break;
                if (subMask & d)
                    out.push(subMaskMap[d]);
            }
        }
    }

    _texGammaDefine: { [key: number]: ShaderDefine } = {};
    addTexGammaDefine(key: number, value: ShaderDefine): void {
        this._texGammaDefine[key] = value;
    }

    /**获得各个参数 */
    getParams(params: RenderParams): number {
        switch (params) {
            case RenderParams.Max_Active_Texture_Count:
                return this._device.limits.maxSampledTexturesPerShaderStage;
            case RenderParams.Max_Uniform_Count:
                return this._device.limits.maxUniformBuffersPerShaderStage;
            case RenderParams.Max_AnisoLevel_Count:
                return 16; //?
            case RenderParams.MAX_Texture_Size:
                return this._device.limits.maxTextureDimension2D;
            case RenderParams.MAX_Texture_Image_Uint:
                return 1024; //?
            case RenderParams.MaxComputeElement:
                return this._device.limits.maxComputeWorkgroupSizeX * this._device.limits.maxComputeWorkgroupsPerDimension;
            case RenderParams.Max_Color_Attachment_Count:
                return this._device.limits.maxColorAttachments;
            case RenderParams.Max_Color_Attachment_Bytes_Per_Sample:
                return this._device.limits.maxColorAttachmentBytesPerSample;
        }
        return 0;
    }

    /**获得是否支持某种能力 */
    getCapable(capatableType: RenderCapable): boolean {
        return this._supportCapatable.getCapable(capatableType);
    }

    getTextureContext(): ITextureContext {
        return this._textureContext;
    }

    /**
     * 创建屏幕渲染目标
     */
    private _createScreenRT() {
        if (this._screenRT) {
            // 颜色纹理来自 swapchain 不能 destroy；但深度纹理是引擎自己分配的，
            // resize 时显式销毁，避免旧深度纹理只靠 GC 回收
            const oldDepth = this._screenRT._depthTexture;
            this._screenRT._depthTexture = null;
            oldDepth?.dispose(true);
            this._screenRT.dispose(false);
        }
        this._screenRT =
            this._textureContext.createScreenRenderTargetInternal
                (this._canvas.width, this._canvas.height, RenderTargetFormat.R8G8B8A8, false) as WebGPUInternalRT;
        this._screenResized = true;
    }

    /** @internal  */
    hasScreenCleared: boolean = false;

    /**
     * 开始一帧
     */
    startFrame() {
        this.hasScreenCleared = false;
        const currentTexture = this._context.getCurrentTexture();
        const width = currentTexture.width;
        const height = currentTexture.height;
        const rt = this._screenRT;
        const colorTexture = rt._textures[0];
        colorTexture.width = width;
        colorTexture.height = height;
        this._textureContext.ensureScreenDepthStencil(rt, width, height);
        colorTexture.resource = currentTexture;
        colorTexture.multiSamplers = 1;
        this.event('startFrame');
    }

    /**
     * 结束一帧
     */
    endFrame() {
        this.event('endFrame');
        this._framePassCount = 0;
        WebGPUShaderData.endFrame();
        // 帧末节流清扫管线/布局缓存的长期未用条目（LRU 上限）
        this.pipelineCache?.sweep();
    }
}
