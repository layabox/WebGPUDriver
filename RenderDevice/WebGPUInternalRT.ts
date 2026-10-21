import { LayaGL } from "../../../layagl/LayaGL";
import { StatElement } from "../../../layagl/StatisticsContext";
import { RenderTargetFormat } from "../../../RenderEngine/RenderEnum/RenderTargetFormat";
import { InternalRenderTarget } from "../../DriverDesign/RenderDevice/InternalRenderTarget";
import { WebGPUInternalTex } from "./WebGPUInternalTex";

export class WebGPUInternalRT implements InternalRenderTarget {
    private static _formatCounter: Map<string, number> = new Map();
    private static _pipelineAttachIDCounter: number = 0;
    _isCube: boolean;
    _samples: number; //>1表示启用多重采样
    _generateMipmap: boolean;
    _textures: (WebGPUInternalTex | null)[];
    _texturesResolve: WebGPUInternalTex[]; //当启用多重采样时，用于解析的纹理
    _depthTexture: WebGPUInternalTex;
    // 数组层绑定借用颜色；MRT 主颜色绑定同时借用颜色和深度。
    _texturesOwnsResources: boolean = true;
    _depthOwnsResources: boolean = true;
    colorFormat: RenderTargetFormat;
    readonly colorFormats?: readonly (RenderTargetFormat | null)[];
    private _color0TargetCache?: WebGPUInternalRT;

    /** 完整 MRT 与主颜色通道共享同一组资源，池化复用期间只创建一次绑定。 */
    get _color0Target(): WebGPUInternalRT {
        if (this.destroyed) throw new Error("Cannot access a destroyed MRT color target.");
        if (!this.colorFormats) return undefined;
        if (!this._color0TargetCache) {
            if (!this._textures[0]?.resource)
                throw new Error("MRT color attachment 0 is unavailable.");
            const target = new WebGPUInternalRT(this.colorFormat, this.depthStencilFormat, false, false, this._samples, this.isSRGB, undefined, this._device);
            target._texturesOwnsResources = false;
            target._depthOwnsResources = false;
            target._textures = [this._textures[0]];
            target._depthTexture = this._depthTexture;
            // 不设置 colorFormats：Sky、透明队列和普通后处理沿用单输出 Shader。
            target._getCacheInfo();
            this._color0TargetCache = target;
        }
        return this._color0TargetCache;
    }
    /** 创建资源的设备，用于读回校验。 */
    readonly _device?: GPUDevice;
    depthStencilFormat: RenderTargetFormat;
    isSRGB: boolean = false;
    gpuMemory: number = 0;
    private _disposed: boolean = false;
    get destroyed(): boolean { return this._disposed; }
    private _stateCacheKey: string = '';
    stateCacheID: number;


    _colorStates: (GPUColorTargetState | null)[];
    _depthState: GPUColorTargetState;

    _renderPassDescriptor: GPURenderPassDescriptor;

    // 可选：若本 RT 指向某个 Texture2DArray 的单层，记录层号
    _arrayLayerIndex: number = -1;

    constructor(colorFormat: RenderTargetFormat, depthStencilFormat: RenderTargetFormat,
        isCube: boolean, generateMipmap: boolean, samples: number, sRGB: boolean, colorFormats?: readonly (RenderTargetFormat | null)[], device?: GPUDevice) {
        this._isCube = isCube;
        this._samples = samples;
        this.isSRGB = sRGB;
        this._generateMipmap = generateMipmap;
        this.colorFormat = colorFormat;
        if (colorFormats)
            this.colorFormats = Object.freeze(Array.from(colorFormats, format => format ?? null));
        this._device = device;
        this.depthStencilFormat = depthStencilFormat;
        this._textures = [];
        if (samples > 1)
            this._texturesResolve = [];
        this._colorStates = [];
        LayaGL.statAgent.recordCountData(StatElement.C_RenderTexture, 1);
    }

    /**
     * @internal
     * 获取附件格式ID
     * @returns 基于颜色和深度格式的唯一标识符
     */
    _getCacheInfo(): void {
        let id = "";

        if (this._textures && this._textures.length > 0) {
            for (let i = 0; i < this._textures.length; i++) {
                if (this._textures[i]) {
                    id += `c${i}_${this._textures[i]._webGPUFormat ?? this._textures[i].format}_`;
                } else {
                    // 空位属于目标布局，包含尾部空位，不能与更短的布局共用管线。
                    id += `c${i}_null_`;
                }
            }
        }
        // 添加深度附件的格式
        if (this._depthTexture) {
            id += `d_${this._depthTexture._webGPUFormat}`;
        }
        // 添加多重采样信息
        id += `_s${this._samples}`;
        // 添加sRGB信息
        id += this.isSRGB ? '_srgb' : '';

        this._stateCacheKey = id;

        if (WebGPUInternalRT._formatCounter.has(id))
            this.stateCacheID = WebGPUInternalRT._formatCounter.get(id);
        else {
            this.stateCacheID = WebGPUInternalRT._pipelineAttachIDCounter++;
            WebGPUInternalRT._formatCounter.set(id, this.stateCacheID);
        }
    }

    dispose(destroyResource: boolean = true): void {
        if (this._disposed)
            return;
        this._disposed = true;

        // 先释放不拥有资源的主颜色绑定，再销毁 owner 的颜色和深度附件。
        this._color0TargetCache?.dispose(destroyResource);
        this._color0TargetCache = undefined;

        if (this._textures) {
            if (this._texturesOwnsResources) {
                for (let i = this._textures.length - 1; i > -1; i--)
                    this._textures[i]?.dispose(destroyResource);
            }
            this._textures.length = 0;
        }
        if (this._texturesResolve) {
            for (let i = this._texturesResolve.length - 1; i > -1; i--)
                this._texturesResolve[i].dispose(destroyResource);
            this._texturesResolve.length = 0;
        }
        if (this._depthTexture) {
            if (this._depthOwnsResources) this._depthTexture.dispose(destroyResource);
            this._depthTexture = null;
        }
        this._renderPassDescriptor = null;
        this._colorStates.length = 0;
        this.gpuMemory = 0;
        LayaGL.statAgent.recordCountData(StatElement.C_RenderTexture, -1);
    }
}
