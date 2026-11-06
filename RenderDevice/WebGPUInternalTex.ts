import { LayaGL } from "../../../layagl/LayaGL";
import { StatElement } from "../../../layagl/StatisticsContext";
import { FilterMode } from "../../../RenderEngine/RenderEnum/FilterMode";
import { RenderCapable } from "../../../RenderEngine/RenderEnum/RenderCapable";
import { RenderTargetFormat } from "../../../RenderEngine/RenderEnum/RenderTargetFormat";
import { TextureCompareMode } from "../../../RenderEngine/RenderEnum/TextureCompareMode";
import { TextureDimension } from "../../../RenderEngine/RenderEnum/TextureDimension";
import { TextureFormat } from "../../../RenderEngine/RenderEnum/TextureFormat";
import { WrapMode } from "../../../RenderEngine/RenderEnum/WrapMode";
import { InternalTexture } from "../../DriverDesign/RenderDevice/InternalTexture";
import { WebGPURenderEngine } from "./WebGPURenderEngine";
import { WebGPUSampler, WebGPUSamplerParams } from "./WebGPUSampler";
import { WebGPUShaderData } from "./WebGPUShaderData";
import { WebGPUTextureFormat } from "./WebGPUTextureContext";
import { numMipLevels } from "./Utils/Mipmap";

export class WebGPUInternalTex implements InternalTexture {
    static _idCounter: number = 0;

    private _resource: GPUTexture;
    public get resource(): GPUTexture {
        return this._resource;
    }
    public set resource(value: GPUTexture) {
        //是否为“原地更换底层资源”：排除首次创建(old=null)与重复赋同值，避免 swapchain 每帧赋值时空跑通知
        const isSwap = !!this._resource && this._resource !== value;
        if (!this._resource) {
            LayaGL.statAgent.recordCountData(this._statistics_RC_TextureX, 1);
            LayaGL.statAgent.recordCountData(StatElement.C_AllTexture, 1);
        }

        this._resource = value;
        this.samplerView = null;
        this.attachmentView = null;

        this.getTextureView();

        if (isSwap) {
            //底层换了：版本自增让 bindGroupCache 命中校验失效；通知用我的材质弄脏 flag → 下一帧重建 bindGroup
            this.resourceVersion++;
            //无材质引用时（如 swapchain RT 每帧赋值）跳过通知，避免空跑
            if (this.shaderDatas.size > 0) {
                this._onStateChange();
                //底层更换同样使引用它的缓存条目失效：置位，帧末统一清扫
                WebGPURenderEngine._instance.bindGroupCache?.requestInvalidGroupsCleanup();
            }
        }
    }
    dimension: TextureDimension;
    width: number;
    height: number;
    depth: number;
    isPotSize: boolean;
    mipmap: boolean;
    mipmapCount: number;
    private _baseMipmapLevel: number;
    get baseMipmapLevel(): number {
        return this._baseMipmapLevel;
    }
    set baseMipmapLevel(value: number) {
        if (this._baseMipmapLevel !== value) {
            this._baseMipmapLevel = value;
            this._invalidateMipmapViews();
        }
    }
    private _maxMipmapLevel: number;
    get maxMipmapLevel(): number {
        return this._maxMipmapLevel;
    }
    set maxMipmapLevel(value: number) {
        if (this._maxMipmapLevel !== value) {
            this._maxMipmapLevel = value;
            this._invalidateMipmapViews();
        }
    }
    useSRGBLoad: boolean;
    gammaCorrection: number;
    multiSamplers: number;
    mipmapLoaded: boolean; //是否已经加载了mipmap像素

    format: TextureFormat | RenderTargetFormat;
    _webGPUFormat: WebGPUTextureFormat;

    private _engine: WebGPURenderEngine;
    private _statistics_M_TextureX: StatElement; //分类
    private _statistics_M_TextureA: StatElement; //不分类
    private _statistics_RC_TextureX: StatElement;

    globalId: number = WebGPUInternalTex._idCounter++;
    objectName: string = 'WebGPUInternalTex';

    /** 底层 GPUTexture 每次更换/销毁时自增，用于 bindGroupCache 命中时校验是否失效 */
    resourceVersion: number = 0;

    /** @internal */
    shaderDatas: Map<WebGPUShaderData, number> = new Map();

    private _onStateChange() {
        this.shaderDatas.forEach((value, key) => {
            key.bindGroupUpdateTex(value, this);
        });
    }

    private _invalidateMipmapViews() {
        this.samplerView = null;
        this.attachmentView = null;
        if (this._resource) {
            // Precomputed mip chains can expose fewer levels than the allocation.
            this.resourceVersion++;
            this._onStateChange();
            WebGPURenderEngine._instance.bindGroupCache?.requestInvalidGroupsCleanup();
        }
    }

    //sampler 
    private _filterMode: FilterMode;
    public get filterMode(): FilterMode {
        return this._filterMode;
    }
    public set filterMode(value: FilterMode) {
        if (this._filterMode !== value) {
            switch (value) {
                case FilterMode.Point:
                    this._webGPUSamplerParams.filterMode = FilterMode.Point;
                    this._webGPUSamplerParams.mipmapFilter = FilterMode.Point;
                    break;
                case FilterMode.Bilinear:
                    this._webGPUSamplerParams.filterMode = FilterMode.Bilinear;
                    this._webGPUSamplerParams.mipmapFilter = FilterMode.Point;
                    break;
                case FilterMode.Trilinear:
                    this._webGPUSamplerParams.filterMode = FilterMode.Bilinear;
                    this._webGPUSamplerParams.mipmapFilter = FilterMode.Bilinear;
                    break;
            }
            let sampler = WebGPUSampler.getWebGPUSampler(this._webGPUSamplerParams);
            this._changeSampler(sampler);
            this._filterMode = value;
        }
    }

    private _wrapU: WrapMode;
    public get wrapU(): WrapMode {
        return this._wrapU;
    }
    public set wrapU(value: WrapMode) {
        if (this._wrapU !== value) {
            this._webGPUSamplerParams.wrapU = value;
            let sampler = WebGPUSampler.getWebGPUSampler(this._webGPUSamplerParams);
            this._changeSampler(sampler);
            this._wrapU = value;
        }
    }

    private _wrapV: WrapMode;
    public get wrapV(): WrapMode {
        return this._wrapV;
    }
    public set wrapV(value: WrapMode) {
        if (this._wrapV !== value) {
            this._webGPUSamplerParams.wrapV = value;
            let sampler = WebGPUSampler.getWebGPUSampler(this._webGPUSamplerParams);
            this._changeSampler(sampler);
            this._wrapV = value;
        }
    }

    private _wrapW: WrapMode;
    public get wrapW(): WrapMode {
        return this._wrapW;
    }
    public set wrapW(value: WrapMode) {
        if (this._wrapW !== value) {
            this._webGPUSamplerParams.wrapW = value;
            let sampler = WebGPUSampler.getWebGPUSampler(this._webGPUSamplerParams);
            this._changeSampler(sampler);
            this._wrapW = value;
        }
    }

    private _anisoLevel: number;
    public get anisoLevel(): number {
        return this._anisoLevel;
    }
    public set anisoLevel(value: number) {
        if (this._anisoLevel !== value && this.resource) {
            this._webGPUSamplerParams.anisoLevel = value;
            let sampler = WebGPUSampler.getWebGPUSampler(this._webGPUSamplerParams);
            this._changeSampler(sampler);
            this._anisoLevel = value;
        }
    }

    private _compareMode: TextureCompareMode;
    public get compareMode(): TextureCompareMode {
        return this._compareMode;
    }
    public set compareMode(value: TextureCompareMode) {
        if (this._compareMode !== value) {
            this._webGPUSamplerParams.comparedMode = value;
            let sampler = WebGPUSampler.getWebGPUSampler(this._webGPUSamplerParams);
            this._changeSampler(sampler);

            this._compareMode = value;
            this._onStateChange();
        }
    }

    private _webGPUSamplerParams: WebGPUSamplerParams = {
        comparedMode: TextureCompareMode.None,
        wrapU: WrapMode.Repeat,
        wrapV: WrapMode.Repeat,
        wrapW: WrapMode.Repeat,
        mipmapFilter: FilterMode.Bilinear,
        filterMode: FilterMode.Bilinear,
        anisoLevel: 4
    };

    private _webgpuSampler: WebGPUSampler;

    private _changeSampler(sampler: WebGPUSampler) {
        if (this._webgpuSampler !== sampler) {
            this._webgpuSampler = sampler;
            this._onStateChange();
        }
    }

    get sampler() {
        return this._webgpuSampler;
    }

    private _gpuMemory: number = 0;
    get gpuMemory(): number {
        return this._gpuMemory;
    }
    set gpuMemory(value: number) {
        this._changeTexMemory(value);
        this._gpuMemory = value;
    }

    constructor(width: number, height: number, depth: number, dimension: TextureDimension, mipmap: boolean, multiSamples: number, useSRGBLoader: boolean, gammaCorrection: number) {
        this.width = width;
        this.height = height;
        this.depth = depth;
        this.dimension = dimension;
        this.multiSamplers = multiSamples;

        const _isPot = (value: number): boolean => {
            return (value & (value - 1)) === 0;
        }

        this.isPotSize = _isPot(width) && _isPot(height);
        if (dimension === TextureDimension.Tex3D) {
            this.isPotSize = this.isPotSize && _isPot(this.depth);
        }

        this.mipmap = mipmap && multiSamples === 1;
        this.mipmapCount = this.mipmap ? numMipLevels([width, height, depth], dimension === TextureDimension.Tex3D ? '3d' : '2d') : 1;
        this.maxMipmapLevel = this.mipmapCount - 1;
        this.baseMipmapLevel = 0;
        this.useSRGBLoad = useSRGBLoader;
        this.gammaCorrection = gammaCorrection;
        this.anisoLevel = 4;

        this._engine = WebGPURenderEngine._instance;
        this._webgpuSampler = WebGPUSampler.getWebGPUSampler(this._webGPUSamplerParams);

        switch (dimension) {
            case TextureDimension.Tex2D:
                this._statistics_M_TextureX = StatElement.M_Texture2D;
                this._statistics_RC_TextureX = StatElement.C_Texture2D;
                break;
            case TextureDimension.Tex3D:
                this._statistics_M_TextureX = StatElement.M_Texture3D;
                this._statistics_RC_TextureX = StatElement.C_Texture3D;
                break;
            case TextureDimension.Cube:
                this._statistics_M_TextureX = StatElement.M_TextureCube;
                this._statistics_RC_TextureX = StatElement.C_TextureCube;
                break;
            case TextureDimension.Texture2DArray:
                this._statistics_M_TextureX = StatElement.M_Texture2DArray;
                this._statistics_RC_TextureX = StatElement.C_Texture2DArray;
                break;
        }
        // this._statistics_M_TextureA = StatisticsElement.M_ALLTexture;
        // this._statistics_RC_TextureA = StatisticsElement.C_ALLTexture;
    }

    _getGPUTextureBindingLayout(layout: GPUTextureBindingLayout) {
        if (this.compareMode > 0)
            layout.sampleType = 'depth';
        else if (this._webGPUFormat === WebGPUTextureFormat.depth16unorm
            || this._webGPUFormat === WebGPUTextureFormat.depth24plus_stencil8
            || this._webGPUFormat === WebGPUTextureFormat.depth32float) {
            layout.sampleType = 'unfilterable-float';
        }
        else {
            const supportFloatLinearFiltering = LayaGL.renderEngine.getCapable(RenderCapable.Texture_FloatLinearFiltering);
            if (!supportFloatLinearFiltering && this.format === TextureFormat.R32G32B32A32)
                layout.sampleType = 'unfilterable-float';
            else
                layout.sampleType = 'float';
        }
    }

    _getSampleBindingLayout(layout: GPUSamplerBindingLayout) {
        if (this.compareMode > 0)
            layout.type = 'comparison';
        else if (this._webGPUFormat === WebGPUTextureFormat.depth16unorm
            || this._webGPUFormat === WebGPUTextureFormat.depth24plus_stencil8
            || this._webGPUFormat === WebGPUTextureFormat.depth32float) {
            if (layout.type !== 'non-filtering') {
                layout.type = 'non-filtering';
            }
            this.filterMode = FilterMode.Point;
        }
        else {
            const supportFloatLinearFiltering = LayaGL.renderEngine.getCapable(RenderCapable.Texture_FloatLinearFiltering);
            if (!supportFloatLinearFiltering && this.format === TextureFormat.R32G32B32A32) {
                if (layout.type !== 'non-filtering') {
                    layout.type = 'non-filtering';
                }
                this.filterMode = FilterMode.Point;
            }
            else if (layout.type !== 'filtering') {
                layout.type = 'filtering';
                this.filterMode = FilterMode.Bilinear;
            }
        }
    }

    _getStorageBindingLayout(layout: GPUStorageTextureBindingLayout) {
        layout.format = this._webGPUFormat;

        switch (this.dimension) {
            case TextureDimension.Tex2D:
                layout.viewDimension = '2d';
                break;
            case TextureDimension.Cube:
                layout.viewDimension = 'cube';
                break;
            case TextureDimension.Tex3D:
                layout.viewDimension = '3d';
                break;
            case TextureDimension.Texture2DArray:
                layout.viewDimension = '2d-array';
                break;
            case TextureDimension.CubeArray:
                layout.viewDimension = 'cube-array';
                break;
            case TextureDimension.Unkonw:
            case TextureDimension.None:
            default:
                break;
        }
    }

    statisAsRenderTexture() {
        this._statistics_M_TextureA = StatElement.M_RenderTexture;
    }

    private samplerView: GPUTextureView;
    private attachmentView: GPUTextureView;

    private getSamplerView(descriptor: GPUTextureViewDescriptor) {
        if (this.format == RenderTargetFormat.DEPTHSTENCIL_24_8) {
            descriptor.aspect = 'depth-only';
        }
        this.samplerView = this.resource.createView(descriptor);
        return this.samplerView;
    }

    private getAttachmentView(descriptor: GPUTextureViewDescriptor) {
        descriptor.aspect = 'all';
        descriptor.mipLevelCount = 1;

        this.attachmentView = this.resource.createView(descriptor);
        return this.attachmentView;
    }

    getTextureView(attachment: boolean = false) {

        if (attachment) {
            if (this.attachmentView) {
                return this.attachmentView;
            }
        }
        else {
            if (this.samplerView) {
                return this.samplerView;
            }
        }

        let dimension: GPUTextureViewDimension;
        switch (this.dimension) {
            case TextureDimension.Tex2D:
                dimension = '2d';
                break;
            case TextureDimension.Cube:
                dimension = 'cube';
                break;
            case TextureDimension.Tex3D:
                dimension = '3d';
                break;
            case TextureDimension.Texture2DArray:
                dimension = '2d-array';
                break;
            case TextureDimension.CubeArray:
                dimension = 'cube-array';
                break;
            default:
                dimension = '2d';
                break;
        }

        const descriptor: GPUTextureViewDescriptor = {
            format: this._webGPUFormat,
            dimension,
            baseMipLevel: this.baseMipmapLevel,
            mipLevelCount: this.maxMipmapLevel - this.baseMipmapLevel + 1,
        }

        if (attachment) {
            let view = this.getAttachmentView(descriptor);
            return view;
        }
        else {
            let view = this.getSamplerView(descriptor);
            return view;
        }
    }

    /**
     * 获取用于渲染附件的数组层视图（不缓存）。
     */
    getTextureViewForArrayLayer(layer: number, mipLevel: number = this.baseMipmapLevel) {
        const descriptor: GPUTextureViewDescriptor = {
            format: this._webGPUFormat,
            dimension: '2d',
            baseMipLevel: mipLevel,
            mipLevelCount: 1,
            baseArrayLayer: layer,
            arrayLayerCount: 1,
        };
        return this.resource.createView(descriptor);
    }

    private _changeTexMemory(memory: number) {
        LayaGL.statAgent.recordMemoryData(StatElement.M_GPUMemory, -this._gpuMemory + memory);
        LayaGL.statAgent.recordMemoryData(StatElement.M_AllTexture, -this._gpuMemory + memory);
        if (this._statistics_M_TextureA == StatElement.M_RenderTexture)
            LayaGL.statAgent.recordMemoryData(this._statistics_M_TextureA, -this._gpuMemory + memory);
        else
            LayaGL.statAgent.recordMemoryData(this._statistics_M_TextureX, -this._gpuMemory + memory);
    }

    dispose(destroyResource: boolean = true): void {
        //TODO好像需要延迟删除
        const resource = this._resource;
        this.gpuMemory = 0;

        if (resource) {
            if (destroyResource)
                resource.destroy(); //如果有报错，就需要采取延迟删除措施
            LayaGL.statAgent.recordCountData(this._statistics_RC_TextureX, -1);
            LayaGL.statAgent.recordCountData(StatElement.C_AllTexture, -1);
            this._resource = null;
            //底层已销毁：版本自增 + 通知用我的材质重建 bindGroup，避免悬空 view 被继续采样（马赛克/UAF）
            this.resourceVersion++;
            if (this.shaderDatas.size > 0) this._onStateChange();
            //纹理底层已 gone：标记 bindGroup 缓存待清扫，帧末驱逐引用它的失效条目。
            //dispose 非逐帧调用（逐帧 swapchain 走 resource setter，不在此列），可放心置位
            WebGPURenderEngine._instance.bindGroupCache?.requestInvalidGroupsCleanup();
        }
    }
}
