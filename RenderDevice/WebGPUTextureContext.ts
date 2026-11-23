import { Laya } from "../../../../Laya";
import { DDSTextureInfo } from "../../../RenderEngine/DDSTextureInfo";
import { HDRTextureInfo } from "../../../RenderEngine/HDRTextureInfo";
import { KTXTextureInfo } from "../../../RenderEngine/KTXTextureInfo";
import { RenderCapable } from "../../../RenderEngine/RenderEnum/RenderCapable";
import { RenderTargetFormat } from "../../../RenderEngine/RenderEnum/RenderTargetFormat";
import { TextureCompareMode } from "../../../RenderEngine/RenderEnum/TextureCompareMode";
import { TextureDimension } from "../../../RenderEngine/RenderEnum/TextureDimension";
import { TextureFormat } from "../../../RenderEngine/RenderEnum/TextureFormat";
import { NotImplementedError } from "../../../utils/Error";
import { HalfFloatUtils } from "../../../utils/HalfFloatUtils";
import { ITextureContext } from "../../DriverDesign/RenderDevice/ITextureContext";
import { InternalRenderTarget } from "../../DriverDesign/RenderDevice/InternalRenderTarget";
import { InternalTexture } from "../../DriverDesign/RenderDevice/InternalTexture";
import { blitFramebuffer } from "./Utils/BlitFramebuffer";
import { encodeMipmaps, genMipmap, numMipLevels } from "./Utils/Mipmap";
import { doPremultiplyAlpha } from "./Utils/PreMultiplyAlpha";
import { WebGPUInternalRT } from "./WebGPUInternalRT";
import { WebGPUInternalTex } from "./WebGPUInternalTex";
import { WebGPURenderEngine } from "./WebGPURenderEngine";

const WebGPUCubeMap = [4, 5, 0, 1, 2, 3];

export enum WebGPUTextureDimension {
    D1D = "1d",
    D2D = "2d",
    D3D = "3d"
};

export enum WebGPUTextureFormat {
    // 8-bit formats
    r8unorm = "r8unorm",
    r8snorm = "r8snorm",
    r8uint = "r8uint",
    r8sint = "r8sint",

    // 16-bit formats
    r16uint = "r16uint",
    r16sint = "r16sint",
    r16float = "r16float",
    rg8unorm = "rg8unorm",
    rg8snorm = "rg8snorm",
    rg8uint = "rg8uint",
    rg8sint = "rg8sint",

    // 32-bit formats
    r32uint = "r32uint",
    r32sint = "r32sint",
    r32float = "r32float",
    rg16uint = "rg16uint",
    rg16sint = "rg16sint",
    rg16float = "rg16float",
    rgba8unorm = "rgba8unorm",
    rgba8unorm_srgb = "rgba8unorm-srgb",
    rgba8snorm = "rgba8snorm",
    rgba8uint = "rgba8uint",
    rgba8sint = "rgba8sint",
    bgra8unorm = "bgra8unorm",
    bgra8unorm_srgb = "bgra8unorm-srgb",

    // Packed 32-bit formats
    rgb9e5ufloat = "rgb9e5ufloat",
    rgb10a2unorm = "rgb10a2unorm",
    rg11b10ufloat = "rg11b10ufloat",

    // 64-bit formats
    rg32uint = "rg32uint",
    rg32sint = "rg32sint",
    rg32float = "rg32float",
    rgba16uint = "rgba16uint",
    rgba16sint = "rgba16sint",
    rgba16float = "rgba16float",

    // 128-bit formats
    rgba32uint = "rgba32uint",
    rgba32sint = "rgba32sint",
    rgba32float = "rgba32float",

    // Depth/stencil formats
    stencil8 = "stencil8",
    depth16unorm = "depth16unorm",
    depth24plus = "depth24plus",
    depth24plus_stencil8 = "depth24plus-stencil8",
    depth32float = "depth32float",

    // "depth32float-stencil8" feature
    depth32float_stencil8 = "depth32float-stencil8",

    // BC compressed formats usable if "texture-compression-bc" is both
    // supported by the device/user agent and enabled in requestDevice.
    bc1_rgba_unorm = "bc1-rgba-unorm",
    bc1_rgba_unorm_srgb = "bc1-rgba-unorm-srgb",
    bc2_rgba_unorm = "bc2-rgba-unorm",
    bc2_rgba_unorm_srgb = "bc2-rgba-unorm-srgb",
    bc3_rgba_unorm = "bc3-rgba-unorm",
    bc3_rgba_unorm_srgb = "bc3-rgba-unorm-srgb",
    bc4_r_unorm = "bc4-r-unorm",
    bc4_r_snorm = "bc4-r-snorm",
    bc5_rg_unorm = "bc5-rg-unorm",
    bc5_rg_snorm = "bc5-rg-snorm",
    bc6h_rgb_ufloat = "bc6h-rgb-ufloat",
    bc6h_rgb_float = "bc6h-rgb-float",
    bc7_rgba_unorm = "bc7-rgba-unorm",
    bc7_rgba_unorm_srgb = "bc7-rgba-unorm-srgb",

    // ETC2 compressed formats usable if "texture-compression-etc2" is both
    // supported by the device/user agent and enabled in requestDevice.
    etc2_rgb8unorm = "etc2-rgb8unorm",
    etc2_rgb8unorm_srgb = "etc2-rgb8unorm-srgb",
    etc2_rgb8a1unorm = "etc2-rgb8a1unorm",
    etc2_rgb8a1unorm_srgb = "etc2-rgb8a1unorm-srgb",
    etc2_rgba8unorm = "etc2-rgba8unorm",
    etc2_rgba8unorm_srgb = "etc2-rgba8unorm-srgb",
    //etc2_rgba8unormal
    // "eac-r11unorm",
    // "eac-r11snorm",
    // "eac-rg11unorm",
    // "eac-rg11snorm",

    // ASTC compressed formats usable if "texture-compression-astc" is both
    // supported by the device/user agent and enabled in requestDevice.
    astc_4x4_unorm = "astc-4x4-unorm",
    astc_4x4_unorm_srgb = "astc-4x4-unorm-srgb",
    astc_5x4_unorm = "astc-5x4-unorm",
    astc_5x4_unorm_srgb = "astc-5x4-unorm-srgb",
    astc_5x5_unorm = "astc-5x5-unorm",
    astc_5x5_unorm_srgb = "astc-5x5-unorm-srgb",
    astc_6x5_unorm = "astc-6x5-unorm",
    astc_6x5_unorm_srgb = "astc-6x5-unorm-srgb",
    astc_6x6_unorm = "astc-6x6-unorm",
    astc_6x6_unorm_srgb = "astc-6x6-unorm-srgb",
    astc_8x5_unorm = "astc-8x5-unorm",
    astc_8x5_unorm_srgb = "astc-8x5-unorm-srgb",
    astc_8x6_unorm = "astc-8x6-unorm",
    astc_8x6_unorm_srgb = "astc-8x6-unorm-srgb",
    astc_8x8_unorm = "astc-8x8-unorm",
    astc_8x8_unorm_srgb = "astc-8x8-unorm-srgb",
    astc_10x5_unorm = "astc-10x5-unorm",
    astc_10x5_unorm_srgb = "astc-10x5-unorm-srgb",
    astc_10x6_unorm = "astc-10x6-unorm",
    astc_10x6_unorm_srgb = "astc-10x6-unorm-srgb",
    astc_10x8_unorm = "astc-10x8-unorm",
    astc_10x8_unorm_srgb = "astc-10x8-unorm-srgb",
    astc_10x10_unorm = "astc-10x10-unorm",
    astc_10x10_unorm_srgb = "astc-10x10-unorm-srgb",
    astc_12x10_unorm = "astc-12x10-unorm",
    astc_12x10_unorm_srgb = "astc-12x10-unorm-srgb",
    astc_12x12_unorm = "astc-12x12-unorm",
    astc_12x12_unorm_srgb = "astc-12x12-unorm-srgb"
};

export class WebGPUTextureContext implements ITextureContext {
    private _engine: WebGPURenderEngine;

    needBitmap: boolean = true;

    constructor(engine: WebGPURenderEngine) {
        this._engine = engine;
    }

    createTexture3DInternal(dimension: TextureDimension, width: number, height: number, depth: number, format: TextureFormat, generateMipmap: boolean, sRGB: boolean, premultipliedAlpha: boolean): InternalTexture {
        let useSRGBExt = this._isSRGBFormat(format) || (sRGB && this._supportSRGB(format, generateMipmap));
        if (premultipliedAlpha) {
            useSRGBExt = false;
        }
        let gammaCorrection = 1.0;
        if (!useSRGBExt && sRGB) {
            gammaCorrection = 2.2;
        }

        const pixelByteSize = this._getGPUTexturePixelByteSize(format);
        const gpuTextureFormat = this._getGPUTextureFormat(format, useSRGBExt);
        // 2D 数组纹理的单层可能经 createRenderTargetFromArrayLayer 作为渲染目标，需要 RENDER_ATTACHMENT；3D 纹理不能作为附件
        const textureDescriptor = this._getGPUTextureDescriptor(dimension, width, height, gpuTextureFormat, depth, generateMipmap, 1, this._isCompressTexture(format), dimension === TextureDimension.Texture2DArray);
        if (generateMipmap)
            textureDescriptor.mipLevelCount = 1 + Math.log2(Math.max(width, height)) | 0;
        textureDescriptor.label = 'texture array';
        const gpuTexture = this._engine.getDevice().createTexture(textureDescriptor);
        const internalTex = new WebGPUInternalTex(width, height, depth, dimension, generateMipmap, 1, useSRGBExt, gammaCorrection);
        internalTex.format = format;
        internalTex.resource = gpuTexture;
        internalTex._webGPUFormat = gpuTextureFormat;
        internalTex.gpuMemory = this._getGPUTextureMemorySize(width, height, depth, dimension, gpuTextureFormat, generateMipmap, pixelByteSize);
        return internalTex;
    }
    async setTexture3DImageData(texture: InternalTexture, source: HTMLImageElement[] | HTMLCanvasElement[] | ImageBitmap[], depth: number, premultiplyAlpha: boolean, invertY: boolean) {
        if (!source) return;
        const device = WebGPURenderEngine._instance.getDevice();
        for (let i = 0; i < depth; i++) {
            const imageBitmapSource = source[i] as ImageBitmap;
            const image: GPUCopyExternalImageSourceInfo = {
                source: imageBitmapSource as ImageBitmap,
                flipY: invertY,
                origin: [0, 0]
            };
            const textureCopyView: GPUCopyExternalImageDestInfo = {
                texture: texture.resource,
                origin: {
                    x: 0,
                    y: 0,
                    z: i,
                },
                mipLevel: 0,
                premultipliedAlpha: premultiplyAlpha,
                colorSpace: texture.useSRGBLoad ? "srgb" : undefined,
            };
            const copySize: GPUExtent3DStrict = {
                width: source[i].width,
                height: source[i].height,
                depthOrArrayLayers: 1,
            };
            device.queue.copyExternalImageToTexture(image, textureCopyView, copySize);
        }
        //Generate mipmap TODO
        if (this._isTextureNeedGenMipmap(texture))
            genMipmap(device, texture.resource);
    }
    setTexture3DPixelsData(texture: WebGPUInternalTex, source: ArrayBufferView, depth: number, premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        const imageCopy: GPUImageCopyTextureTagged = {
            texture: texture.resource,
            mipLevel: 0,
            premultipliedAlpha: premultiplyAlpha
        }
        const { dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, texture.width, texture.height, depth);
        const uploadSource = this._convertToWebGPUUploadData(texture.format, source, texture.width * texture.height * depth);

        const device = WebGPURenderEngine._instance.getDevice();
        device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);

        //PremultiplyAlpha
        if (premultiplyAlpha)
            doPremultiplyAlpha(device, texture, 0, 0, texture.width, texture.height);

        //Generate mipmap
        if (this._isTextureNeedGenMipmap(texture))
            genMipmap(device, texture.resource);
    }
    setTexture3DSubPixelsData(texture: WebGPUInternalTex, source: ArrayBufferView, mipmapLevel: number, generateMipmap: boolean, xOffset: number, yOffset: number, zOffset: number, width: number, height: number, depth: number, premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        const imageCopy: GPUImageCopyTextureTagged = {
            texture: texture.resource,
            mipLevel: mipmapLevel,
            premultipliedAlpha: premultiplyAlpha,
            origin: {
                x: xOffset,
                y: yOffset,
                z: zOffset,
            },
        }
        const { block, dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, width, height, depth);
        if (block.width > 1 || block.height > 1)
            this._validateTextureCopyOrigin(block, xOffset, yOffset);
        const uploadSource = this._convertToWebGPUUploadData(texture.format, source, width * height * depth);

        const device = WebGPURenderEngine._instance.getDevice();
        device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);

        //PremultiplyAlpha
        if (premultiplyAlpha)
            doPremultiplyAlpha(device, texture, xOffset, yOffset, width, height);

        //Generate mipmap
        if (generateMipmap && this._isTextureNeedGenMipmap(texture))
            genMipmap(device, texture.resource);
    }

    private _getGPUTexturePixelByteSize(format: TextureFormat) {
        switch (format) {
            case TextureFormat.Alpha8:
                return 1;
            case TextureFormat.R5G6B5:
                return 2;
            case TextureFormat.R8G8B8:
                return 3;
            case TextureFormat.R8G8B8A8:
                return 4;
            case TextureFormat.R32G32B32:
                return 12;
            case TextureFormat.R32G32B32A32:
                return 16;
            case TextureFormat.R16G16B16:
                return 6;
            case TextureFormat.R16G16B16A16:
                return 8;
            default:
                return 4;
        }
    }

    private _getGPURenderTexturePixelByteSize(format: RenderTargetFormat) {
        switch (format) {
            case RenderTargetFormat.R16: return 2;
            case RenderTargetFormat.R16G16: return 4;
            case RenderTargetFormat.R8G8B8:
                return 3;
            case RenderTargetFormat.R8G8B8A8:
                return 4;
            case RenderTargetFormat.R32G32B32:
                return 12;
            case RenderTargetFormat.R32G32B32A32:
                return 16;
            case RenderTargetFormat.R16G16B16:
                return 6;
            case RenderTargetFormat.R16G16B16A16:
                return 8;
            case RenderTargetFormat.DEPTH_16:
                return 2;
            case RenderTargetFormat.DEPTH_32:
                return 4;
            case RenderTargetFormat.DEPTHSTENCIL_24_8:
                return 4;
            case RenderTargetFormat.DEPTHSTENCIL_24_Plus:
                return 4;
            case RenderTargetFormat.STENCIL_8:
                return 1;
            default:
                return 4;
        }
    }

    private _getGPUTextureMemorySize(width: number, height: number, depthOrLayers: number, dimension: TextureDimension, format: WebGPUTextureFormat, mipmap: boolean, fallbackPixelByteSize: number): number {
        try {
            const block = this._getBlockInformationFromFormat(format);
            let memory = 0;
            const levels = mipmap ? ((1 + Math.log2(Math.max(width, height))) | 0) : 1;
            for (let level = 0; level < levels; level++) {
                const mipWidth = Math.max(1, width >> level);
                const mipHeight = Math.max(1, height >> level);
                const mipDepth = dimension === TextureDimension.Tex3D ? Math.max(1, depthOrLayers >> level) : depthOrLayers;
                memory += Math.ceil(mipWidth / block.width) * Math.ceil(mipHeight / block.height) * block.length * mipDepth;
            }
            return memory;
        } catch {
            return (width * height * depthOrLayers * fallbackPixelByteSize * (mipmap ? 1.33333 : 1)) | 0;
        }
    }

    private _getGPURenderTextureMemorySize(width: number, height: number, format: WebGPUTextureFormat, mipmap: boolean, fallbackPixelByteSize: number): number {
        return this._getGPUTextureMemorySize(width, height, 1, TextureDimension.Tex2D, format, mipmap, fallbackPixelByteSize);
    }

    private _getGPUTextureFormat(format: TextureFormat, useSRGB: boolean): WebGPUTextureFormat {
        let webgpuTextureFormat = WebGPUTextureFormat.rgba8uint;
        switch (format) {
            case TextureFormat.Alpha8:
                // Match WebGL2: single-channel data is sampled through .r.
                return WebGPUTextureFormat.r8unorm;
            case TextureFormat.R5G6B5:
                return null;
            case TextureFormat.R8G8B8://TODO
            case TextureFormat.R8G8B8A8:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.rgba8unorm : WebGPUTextureFormat.rgba8unorm_srgb;
                break;
            case TextureFormat.R32G32B32://TODO
            case TextureFormat.R32G32B32A32:
                webgpuTextureFormat = WebGPUTextureFormat.rgba32float;
                break;
            case TextureFormat.R16G16B16://TODO
            case TextureFormat.R16G16B16A16:
                webgpuTextureFormat = WebGPUTextureFormat.rgba16float;
                break;
            case TextureFormat.DXT1:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.bc1_rgba_unorm : WebGPUTextureFormat.bc1_rgba_unorm_srgb;
                break;
            case TextureFormat.DXT3:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.bc2_rgba_unorm : WebGPUTextureFormat.bc2_rgba_unorm_srgb;
                break;
            case TextureFormat.DXT5:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.bc3_rgba_unorm : WebGPUTextureFormat.bc3_rgba_unorm_srgb;
                break;
            case TextureFormat.ETC1RGB:
            case TextureFormat.ETC2RGB:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.etc2_rgb8unorm : WebGPUTextureFormat.etc2_rgb8unorm_srgb;
                break;
            case TextureFormat.ETC2SRGB:
                webgpuTextureFormat = WebGPUTextureFormat.etc2_rgb8unorm_srgb;
                break;
            case TextureFormat.ETC2RGB_Alpha1:
                webgpuTextureFormat = WebGPUTextureFormat.etc2_rgb8a1unorm;
                break;
            case TextureFormat.ETC2SRGB_Alpha1:
                webgpuTextureFormat = WebGPUTextureFormat.etc2_rgb8a1unorm_srgb;
                break;
            case TextureFormat.ETC2RGBA:
                webgpuTextureFormat = WebGPUTextureFormat.etc2_rgba8unorm;
                break;
            case TextureFormat.ETC2SRGB_Alpha8:
                webgpuTextureFormat = WebGPUTextureFormat.etc2_rgba8unorm_srgb;
                break;
            case TextureFormat.ASTC4x4:
            case TextureFormat.ASTC4x4SRGB:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.astc_4x4_unorm : WebGPUTextureFormat.astc_4x4_unorm_srgb;
                break;
            case TextureFormat.ASTC6x6:
            case TextureFormat.ASTC6x6SRGB:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.astc_6x6_unorm : WebGPUTextureFormat.astc_6x6_unorm_srgb;
                break
            case TextureFormat.ASTC8x8:
            case TextureFormat.ASTC8x8SRGB:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.astc_8x8_unorm : WebGPUTextureFormat.astc_8x8_unorm_srgb;
                break
            case TextureFormat.ASTC10x10:
            case TextureFormat.ASTC10x10SRGB:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.astc_10x10_unorm : WebGPUTextureFormat.astc_10x10_unorm_srgb;
                break
            case TextureFormat.ASTC12x12:
            case TextureFormat.ASTC12x12SRGB:
                webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.astc_12x12_unorm : WebGPUTextureFormat.astc_12x12_unorm_srgb;
                break
            case TextureFormat.PVRTCRGB_2BPPV:
            case TextureFormat.PVRTCRGBA_2BPPV:
            case TextureFormat.PVRTCRGB_4BPPV:
            case TextureFormat.PVRTCRGBA_4BPPV:
                throw new Error("WebGPUTextureContext: PVRTC textures are not supported by WebGPU.");
            default:
                throw "unknow TextureFormat"
        }
        return webgpuTextureFormat;
    }

    private _getGPURenderTargetFormat(format: RenderTargetFormat, useSRGB: boolean, storage: boolean): WebGPUTextureFormat {
        const engine = WebGPURenderEngine._instance;

        let webgpuTextureFormat = WebGPUTextureFormat.rgba8uint;
        switch (format) {
            case RenderTargetFormat.R16: return WebGPUTextureFormat.r16float;
            case RenderTargetFormat.R16G16: return WebGPUTextureFormat.rg16float;
            case RenderTargetFormat.R8G8B8://TODO
            case RenderTargetFormat.R8G8B8A8:
                if (!storage && engine._preferredFormat == WebGPUTextureFormat.bgra8unorm) {
                    // if (storage) {
                    //     // let features = this._engine._config.deviceDescriptor.requiredFeatures as string[];
                    //     // if (features?.indexOf("bgra8unorm-storage") != -1) {
                    //     //     // bgra8unorm-storage write-only
                    //     // }
                    // }
                    webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.bgra8unorm : WebGPUTextureFormat.bgra8unorm_srgb;
                }
                else {
                    webgpuTextureFormat = !useSRGB ? WebGPUTextureFormat.rgba8unorm : WebGPUTextureFormat.rgba8unorm_srgb;
                }
                break;
            case RenderTargetFormat.R32G32B32://TODO
            case RenderTargetFormat.R32G32B32A32:
                webgpuTextureFormat = WebGPUTextureFormat.rgba32float;
                break;
            case RenderTargetFormat.R16G16B16://TODO
            case RenderTargetFormat.R16G16B16A16:
                webgpuTextureFormat = WebGPUTextureFormat.rgba16float;
                break;
            case RenderTargetFormat.DEPTH_16:
                webgpuTextureFormat = WebGPUTextureFormat.depth16unorm;
                break;
            case RenderTargetFormat.DEPTH_32:
                webgpuTextureFormat = WebGPUTextureFormat.depth32float;
                break;
            case RenderTargetFormat.DEPTHSTENCIL_24_8:
                webgpuTextureFormat = WebGPUTextureFormat.depth24plus_stencil8;
                break;
            case RenderTargetFormat.DEPTHSTENCIL_24_Plus:
                webgpuTextureFormat = WebGPUTextureFormat.depth24plus;
                break;
            case RenderTargetFormat.STENCIL_8:
                webgpuTextureFormat = WebGPUTextureFormat.stencil8;
                break;
            default:
                throw "unknow TextureFormat";
        }
        return webgpuTextureFormat;
    }

    private _isCompressTexture(format: TextureFormat | RenderTargetFormat) {
        switch (format) {
            case TextureFormat.DXT1:
            case TextureFormat.DXT3:
            case TextureFormat.DXT5:
            case TextureFormat.ETC1RGB:
            case TextureFormat.ETC2RGB:
            case TextureFormat.ETC2RGBA:
            case TextureFormat.ETC2SRGB:
            case TextureFormat.ETC2SRGB_Alpha8:
            case TextureFormat.ETC2RGB_Alpha1:
            case TextureFormat.ETC2SRGB_Alpha1:
            case TextureFormat.PVRTCRGB_2BPPV:
            case TextureFormat.PVRTCRGBA_2BPPV:
            case TextureFormat.PVRTCRGB_4BPPV:
            case TextureFormat.PVRTCRGBA_4BPPV:
            case TextureFormat.ASTC4x4:
            case TextureFormat.ASTC4x4SRGB:
            case TextureFormat.ASTC6x6:
            case TextureFormat.ASTC6x6SRGB:
            case TextureFormat.ASTC8x8:
            case TextureFormat.ASTC8x8SRGB:
            case TextureFormat.ASTC10x10:
            case TextureFormat.ASTC10x10SRGB:
            case TextureFormat.ASTC12x12:
            case TextureFormat.ASTC12x12SRGB:
            case TextureFormat.KTXTEXTURE:
            case TextureFormat.PVRTEXTURE:
                return true
            default:
                return false;
        }
    }

    /**
     * https://www.w3.org/TR/webgpu/#plain-color-formats
     * 
     * 检测是否支持 write-only
     */
    private _supportStorage(format: GPUTextureFormat): boolean {
        switch (format) {
            case WebGPUTextureFormat.rgba8unorm:
            case WebGPUTextureFormat.rgba16float:
            case WebGPUTextureFormat.rgba32float:
                return true;
            case WebGPUTextureFormat.bgra8unorm:
                {
                    let requiredFeatures = this._engine._config.deviceDescriptor.requiredFeatures as string[];
                    if (requiredFeatures.indexOf("bgra8unorm-storage") != -1) {
                        return true;
                    }
                    else {
                        return false;
                    }
                }
            case WebGPUTextureFormat.bgra8unorm_srgb:
            case WebGPUTextureFormat.rgba8unorm_srgb:
            default:
                return false;
        }
    }

    private _getFormatPixelsParams(format: TextureFormat) {
        const formatParams: { channels: number, bytesPerPixel: number, dataTypedCons: any, typedSize: number } = {
            channels: 0,
            bytesPerPixel: 0,
            dataTypedCons: Uint8Array,
            typedSize: 1
        }
        switch (format) {
            case TextureFormat.Alpha8:
                formatParams.channels = 1;
                formatParams.bytesPerPixel = 1;
                return formatParams;
            case TextureFormat.R8G8B8A8:
                formatParams.channels = 4;
                formatParams.bytesPerPixel = 4;
                formatParams.dataTypedCons = Uint8Array
                formatParams.typedSize = 1;
                return formatParams;
            case TextureFormat.R8G8B8:
                formatParams.channels = 3;
                formatParams.bytesPerPixel = 3;
                formatParams.dataTypedCons = Uint8Array
                formatParams.typedSize = 1;
                return formatParams;
            case TextureFormat.R5G6B5:
                formatParams.channels = 3;
                formatParams.bytesPerPixel = 2;
                formatParams.dataTypedCons = Uint16Array
                formatParams.typedSize = 2;
                return formatParams;
            case TextureFormat.R16G16B16:
                formatParams.channels = 3;
                formatParams.bytesPerPixel = 6;
                formatParams.dataTypedCons = Uint16Array
                formatParams.typedSize = 2;
                return formatParams;
            case TextureFormat.R16G16B16A16:
                formatParams.channels = 4;
                formatParams.bytesPerPixel = 8;
                formatParams.dataTypedCons = Uint16Array
                formatParams.typedSize = 2;
                return formatParams;
            case TextureFormat.R32G32B32:
                formatParams.channels = 3;
                formatParams.bytesPerPixel = 12;
                formatParams.dataTypedCons = Float32Array
                formatParams.typedSize = 4;
                return formatParams;
            case TextureFormat.R32G32B32A32:
                formatParams.channels = 4;
                formatParams.bytesPerPixel = 16;
                formatParams.dataTypedCons = Float32Array
                formatParams.typedSize = 4;
                return formatParams;
            default:
                return formatParams;
        }
    }

    private _getGPUTextureDescriptor(dimension: TextureDimension, width: number, height: number,
        gpuFormat: WebGPUTextureFormat, layerCount: number, generateMipmap: boolean, multiSamples: number, isCompressTexture: boolean, renderAttachment: boolean = false): GPUTextureDescriptor {
        const textureSize = {
            width: width,
            height: height,
            depthOrArrayLayers: layerCount,
        };
        const canCopy = !isCompressTexture;
        let usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
        // RENDER_ATTACHMENT 只给真正作为渲染目标的纹理：所有普通纹理都带该用法会阻止驱动对只读纹理做内存优化
        if (canCopy && renderAttachment)
            usage |= GPUTextureUsage.RENDER_ATTACHMENT;

        let dimensionType: WebGPUTextureDimension;
        switch (dimension) {
            case TextureDimension.Tex2D:
            case TextureDimension.Cube:
            case TextureDimension.Texture2DArray:
                dimensionType = WebGPUTextureDimension.D2D;
                break;
            case TextureDimension.Tex3D:
                dimensionType = WebGPUTextureDimension.D3D;
                break;
            default:
                throw "DimensionType Unknown format";
        }
        const textureDescriptor: GPUTextureDescriptor = {
            size: textureSize,
            mipLevelCount: generateMipmap && multiSamples === 1 ? numMipLevels(textureSize, dimensionType) : 1,
            sampleCount: multiSamples,
            dimension: dimensionType,
            format: gpuFormat,
            usage,
        }
        return textureDescriptor;
    }

    /**
     * 检查指定的纹理格式是否支持生成 Mipmap
     * @param format - 纹理格式
     * @returns 如果支持生成 Mipmap 返回 true，否则返回 false
     */
    private _canGenerateMipmapByFormat(format: TextureFormat | RenderTargetFormat): boolean {
        //不支持压缩纹理生成 Mipmap
        if (this._isCompressTexture(format)) return false;

        //支持生成 Mipmap 的格式
        switch (format) {
            case TextureFormat.R8G8B8:
            case TextureFormat.R8G8B8A8:
            case TextureFormat.R5G6B5:
            case TextureFormat.Alpha8:
            case TextureFormat.R16G16B16A16:
            case TextureFormat.R16G16B16:
                return true;
            case TextureFormat.R32G32B32A32:
            case TextureFormat.R32G32B32:
                return !!this._engine.getCapable(RenderCapable.Texture_FloatLinearFiltering);
            default:
                return false;
        }
    }

    /**
     * 纹理是否需要生成mipmap像素
     * @param texture 
     */
    private _isTextureNeedGenMipmap(texture: InternalTexture | WebGPUInternalTex) {
        const tex = texture as WebGPUInternalTex;
        return (tex.mipmap && !tex.mipmapLoaded && this._canGenerateMipmapByFormat(tex.format));
    }

    createTextureInternal(dimension: TextureDimension, width: number, height: number, format: TextureFormat, generateMipmap: boolean, sRGB: boolean, premultipliedAlpha: boolean): InternalTexture {
        let layerCount;
        switch (dimension) {
            case TextureDimension.Tex2D:
                layerCount = 1;
                break;
            case TextureDimension.Cube:
                layerCount = 6;
                break;
        }
        if (dimension === TextureDimension.Tex3D) {
            throw "error";
        }

        let useSRGBExt = this._isSRGBFormat(format) || (sRGB && this._supportSRGB(format, generateMipmap));
        if (premultipliedAlpha) {//预乘法和SRGB同时开启，会有颜色白边问题
            useSRGBExt = false;
        }
        let gammaCorrection = 1.0;
        if (!useSRGBExt && sRGB) {
            gammaCorrection = 2.2;
        }

        const pixelByteSize = this._getGPUTexturePixelByteSize(format);
        const gpuTextureFormat = this._getGPUTextureFormat(format, useSRGBExt);
        const textureDescriptor = this._getGPUTextureDescriptor(dimension, width, height, gpuTextureFormat, layerCount, generateMipmap, 1, this._isCompressTexture(format));
        if (generateMipmap)
            textureDescriptor.mipLevelCount = 1 + Math.log2(Math.max(width, height)) | 0;
        layerCount === 6 ? textureDescriptor.label = 'textureCube' : textureDescriptor.label = 'texture';
        const gpuTexture = this._engine.getDevice().createTexture(textureDescriptor);
        const internalTex = new WebGPUInternalTex(width, height, 1, dimension, generateMipmap, 1, useSRGBExt, gammaCorrection);
        internalTex.format = format;
        internalTex.resource = gpuTexture;
        internalTex._webGPUFormat = gpuTextureFormat;
        internalTex.gpuMemory = this._getGPUTextureMemorySize(width, height, layerCount, dimension, gpuTextureFormat, generateMipmap, pixelByteSize);

        return internalTex;
    }

    async setTextureImageData(texture: WebGPUInternalTex, source: HTMLCanvasElement | HTMLImageElement | ImageBitmap, premultiplyAlpha: boolean, invertY: boolean) {
        if (!source)
            return;

        const image: GPUImageCopyExternalImage = { source: source as ImageBitmap, flipY: invertY, origin: [0, 0] };

        const textureCopyView: GPUImageCopyTextureTagged = {
            texture: texture.resource,
            origin: {
                x: 0,
                y: 0,
            },
            mipLevel: 0,
            premultipliedAlpha: premultiplyAlpha,
            colorSpace: texture.useSRGBLoad ? "srgb" : undefined,
        };
        const copySize: GPUExtent3DStrict = { width: source.width, height: source.height };
        const device = WebGPURenderEngine._instance.getDevice();
        device.queue.copyExternalImageToTexture(image, textureCopyView, copySize);

        //Generate mipmap TODO
        if (this._isTextureNeedGenMipmap(texture))
            genMipmap(device, texture.resource);
    }

    setTextureSubImageData(texture: InternalTexture, source: HTMLCanvasElement | HTMLImageElement | ImageBitmap, x: number, y: number, premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        const image: GPUImageCopyExternalImage = { source: source as any, flipY: invertY, origin: { x: 0, y: 0 } };
        const textureCopyView: GPUImageCopyTextureTagged = {
            texture: texture.resource,
            origin: {
                x: x,
                y: y,
            },
            mipLevel: 0,
            premultipliedAlpha: premultiplyAlpha,
            colorSpace: texture.useSRGBLoad ? "srgb" : undefined
        };
        const copySize: GPUExtent3DStrict = { width: source.width, height: source.height };
        WebGPURenderEngine._instance.getDevice().queue.copyExternalImageToTexture(image, textureCopyView, copySize);
    }

    /**@internal */
    private _getBlockInformationFromFormat(format: WebGPUTextureFormat): { width: number; height: number; length: number } {
        switch (format) {
            // 8 bits formats
            case WebGPUTextureFormat.r8unorm:
            case WebGPUTextureFormat.r8snorm:
            case WebGPUTextureFormat.r8uint:
            case WebGPUTextureFormat.r8sint:
                return { width: 1, height: 1, length: 1 };
            // 16 bits formats
            case WebGPUTextureFormat.r16uint:
            case WebGPUTextureFormat.r16sint:
            case WebGPUTextureFormat.r16float:
            case WebGPUTextureFormat.rg8unorm:
            case WebGPUTextureFormat.rg8snorm:
            case WebGPUTextureFormat.rg8uint:
            case WebGPUTextureFormat.rg8sint:
                return { width: 1, height: 1, length: 2 };
            // 32 bits formats
            case WebGPUTextureFormat.r32uint:
            case WebGPUTextureFormat.r32sint:
            case WebGPUTextureFormat.r32float:
            case WebGPUTextureFormat.rg16uint:
            case WebGPUTextureFormat.rg16sint:
            case WebGPUTextureFormat.rg16float:
            case WebGPUTextureFormat.rgba8unorm:
            case WebGPUTextureFormat.rgba8unorm_srgb:
            case WebGPUTextureFormat.rgba8snorm:
            case WebGPUTextureFormat.rgba8uint:
            case WebGPUTextureFormat.rgba8sint:
            case WebGPUTextureFormat.bgra8unorm:
            case WebGPUTextureFormat.bgra8unorm_srgb:
            case WebGPUTextureFormat.rgb9e5ufloat:
            case WebGPUTextureFormat.rgb10a2unorm:
            case WebGPUTextureFormat.rg11b10ufloat:
                return { width: 1, height: 1, length: 4 };
            // 64 bits formats
            case WebGPUTextureFormat.rg32uint:
            case WebGPUTextureFormat.rg32sint:
            case WebGPUTextureFormat.rg32float:
            case WebGPUTextureFormat.rgba16uint:
            case WebGPUTextureFormat.rgba16sint:
            case WebGPUTextureFormat.rgba16float:
                return { width: 1, height: 1, length: 8 };
            // 128 bits formats
            case WebGPUTextureFormat.rgba32uint:
            case WebGPUTextureFormat.rgba32sint:
            case WebGPUTextureFormat.rgba32float:
                return { width: 1, height: 1, length: 16 };

            // Depth and stencil formats
            case WebGPUTextureFormat.stencil8:
                throw "No fixed size for Stencil8 format!";
            case WebGPUTextureFormat.depth16unorm:
                return { width: 1, height: 1, length: 2 };
            case WebGPUTextureFormat.depth24plus:
                throw "No fixed size for Depth24Plus format!";
            case WebGPUTextureFormat.depth24plus_stencil8:
                return { width: 1, height: 1, length: 4 };
            //throw "No fixed size for Depth24PlusStencil8 format!";
            case WebGPUTextureFormat.depth32float:
                return { width: 1, height: 1, length: 4 };
            // case GPUTextureFormat.Depth24UnormStencil8:
            //     return { width: 1, height: 1, length: 4 };
            case WebGPUTextureFormat.depth32float_stencil8:
                return { width: 1, height: 1, length: 5 };

            // BC compressed formats usable if "texture-compression-bc" is both
            // supported by the device/user agent and enabled in requestDevice.
            case WebGPUTextureFormat.bc7_rgba_unorm:
            case WebGPUTextureFormat.bc7_rgba_unorm_srgb:
            case WebGPUTextureFormat.bc6h_rgb_float:
            case WebGPUTextureFormat.bc6h_rgb_ufloat:
            case WebGPUTextureFormat.bc5_rg_unorm:
            case WebGPUTextureFormat.bc5_rg_snorm:
            case WebGPUTextureFormat.bc3_rgba_unorm:
            case WebGPUTextureFormat.bc3_rgba_unorm_srgb:
            case WebGPUTextureFormat.bc2_rgba_unorm:
            case WebGPUTextureFormat.bc2_rgba_unorm_srgb:
                return { width: 4, height: 4, length: 16 };
            case WebGPUTextureFormat.bc4_r_unorm:
            case WebGPUTextureFormat.bc4_r_snorm:
            case WebGPUTextureFormat.bc1_rgba_unorm:
            case WebGPUTextureFormat.bc1_rgba_unorm_srgb:
                return { width: 4, height: 4, length: 8 };

            // ETC2 compressed formats usable if "texture-compression-etc2" is both
            // supported by the device/user agent and enabled in requestDevice.
            case WebGPUTextureFormat.etc2_rgb8unorm:
            case WebGPUTextureFormat.etc2_rgb8unorm_srgb:
            case WebGPUTextureFormat.etc2_rgb8a1unorm:
            case WebGPUTextureFormat.etc2_rgb8a1unorm_srgb:
                //case GPUTextureFormat.EACR11Unorm:
                //case GPUTextureFormat.EACR11Snorm:
                return { width: 4, height: 4, length: 8 };
            case WebGPUTextureFormat.etc2_rgba8unorm:
            case WebGPUTextureFormat.etc2_rgba8unorm_srgb:
                //case GPUTextureFormat.EACRG11Unorm:
                //case GPUTextureFormat.EACRG11Snorm:
                return { width: 4, height: 4, length: 16 };

            // ASTC compressed formats usable if "texture-compression-astc" is both
            // supported by the device/user agent and enabled in requestDevice.
            case WebGPUTextureFormat.astc_4x4_unorm:
            case WebGPUTextureFormat.astc_4x4_unorm_srgb:
                return { width: 4, height: 4, length: 16 };
            case WebGPUTextureFormat.astc_5x4_unorm:
            case WebGPUTextureFormat.astc_5x4_unorm_srgb:
                return { width: 5, height: 4, length: 16 };
            case WebGPUTextureFormat.astc_5x5_unorm:
            case WebGPUTextureFormat.astc_5x5_unorm_srgb:
                return { width: 5, height: 5, length: 16 };
            case WebGPUTextureFormat.astc_6x5_unorm:
            case WebGPUTextureFormat.astc_6x5_unorm_srgb:
                return { width: 6, height: 5, length: 16 };
            case WebGPUTextureFormat.astc_6x6_unorm:
            case WebGPUTextureFormat.astc_6x6_unorm_srgb:
                return { width: 6, height: 6, length: 16 };
            case WebGPUTextureFormat.astc_8x5_unorm:
            case WebGPUTextureFormat.astc_8x5_unorm_srgb:
                return { width: 8, height: 5, length: 16 };
            case WebGPUTextureFormat.astc_8x6_unorm:
            case WebGPUTextureFormat.astc_8x6_unorm_srgb:
                return { width: 8, height: 6, length: 16 };
            case WebGPUTextureFormat.astc_8x8_unorm:
            case WebGPUTextureFormat.astc_8x8_unorm_srgb:
                return { width: 8, height: 8, length: 16 };
            case WebGPUTextureFormat.astc_10x5_unorm:
            case WebGPUTextureFormat.astc_10x5_unorm_srgb:
                return { width: 10, height: 5, length: 16 };
            case WebGPUTextureFormat.astc_10x6_unorm:
            case WebGPUTextureFormat.astc_10x6_unorm_srgb:
                return { width: 10, height: 6, length: 16 };
            case WebGPUTextureFormat.astc_10x8_unorm:
            case WebGPUTextureFormat.astc_10x8_unorm_srgb:
                return { width: 10, height: 8, length: 16 };
            case WebGPUTextureFormat.astc_10x10_unorm:
            case WebGPUTextureFormat.astc_10x10_unorm_srgb:
                return { width: 10, height: 10, length: 16 };
            case WebGPUTextureFormat.astc_12x10_unorm:
            case WebGPUTextureFormat.astc_12x10_unorm_srgb:
                return { width: 12, height: 10, length: 16 };
            case WebGPUTextureFormat.astc_12x12_unorm:
            case WebGPUTextureFormat.astc_12x12_unorm_srgb:
                return { width: 12, height: 12, length: 16 };
        }

        return { width: 1, height: 1, length: 4 };
    }

    private _getTextureUploadParams(format: WebGPUTextureFormat, width: number, height: number, depth: number) {
        const block = this._getBlockInformationFromFormat(format);
        const blockColumns = Math.ceil(width / block.width);
        const blockRows = Math.ceil(height / block.height);
        const dataLayout: GPUImageDataLayout = {
            offset: 0,
            bytesPerRow: blockColumns * block.length,
            rowsPerImage: blockRows
        };
        const size: GPUExtent3DStrict = {
            width: blockColumns * block.width,
            height: blockRows * block.height,
            depthOrArrayLayers: depth
        };
        return { block, dataLayout, size };
    }

    private _convertToWebGPUUploadData(format: TextureFormat | RenderTargetFormat, source: ArrayBufferView, pixelCount: number): ArrayBufferView {
        switch (format) {
            case TextureFormat.R8G8B8: {
                const sourceData = new Uint8Array(source.buffer, source.byteOffset, pixelCount * 3);
                const uploadData = new Uint8Array(pixelCount * 4);
                for (let sourceIndex = 0, uploadIndex = 0; sourceIndex < sourceData.length; sourceIndex += 3, uploadIndex += 4) {
                    uploadData[uploadIndex] = sourceData[sourceIndex];
                    uploadData[uploadIndex + 1] = sourceData[sourceIndex + 1];
                    uploadData[uploadIndex + 2] = sourceData[sourceIndex + 2];
                    uploadData[uploadIndex + 3] = 255;
                }
                return uploadData;
            }
            case TextureFormat.R16G16B16: {
                const sourceData = new Uint16Array(source.buffer, source.byteOffset, pixelCount * 3);
                const uploadData = new Uint16Array(pixelCount * 4);
                for (let sourceIndex = 0, uploadIndex = 0; sourceIndex < sourceData.length; sourceIndex += 3, uploadIndex += 4) {
                    uploadData[uploadIndex] = sourceData[sourceIndex];
                    uploadData[uploadIndex + 1] = sourceData[sourceIndex + 1];
                    uploadData[uploadIndex + 2] = sourceData[sourceIndex + 2];
                    uploadData[uploadIndex + 3] = 0x3c00;
                }
                return uploadData;
            }
            case TextureFormat.R32G32B32: {
                const sourceData = new Float32Array(source.buffer, source.byteOffset, pixelCount * 3);
                const uploadData = new Float32Array(pixelCount * 4);
                for (let sourceIndex = 0, uploadIndex = 0; sourceIndex < sourceData.length; sourceIndex += 3, uploadIndex += 4) {
                    uploadData[uploadIndex] = sourceData[sourceIndex];
                    uploadData[uploadIndex + 1] = sourceData[sourceIndex + 1];
                    uploadData[uploadIndex + 2] = sourceData[sourceIndex + 2];
                    uploadData[uploadIndex + 3] = 1;
                }
                return uploadData;
            }
            default:
                return source;
        }
    }

    private _getKTXUploadData(format: TextureFormat, source: ArrayBuffer, dataOffset: number, imageSize: number, width: number, height: number): ArrayBufferView {
        const formatParams = this._getFormatPixelsParams(format);
        const rowByteLength = width * formatParams.bytesPerPixel;
        const alignedRowByteLength = Math.ceil(rowByteLength / 4) * 4;
        const alignedImageSize = alignedRowByteLength * height;
        if (imageSize < alignedImageSize) {
            throw new Error(`WebGPUTextureContext: invalid KTX image size ${imageSize}, expected at least ${alignedImageSize}.`);
        }

        const tightImageSize = rowByteLength * height;
        let sourceData: ArrayBufferView;
        if (rowByteLength === alignedRowByteLength) {
            sourceData = new formatParams.dataTypedCons(source, dataOffset, tightImageSize / formatParams.typedSize);
        } else {
            const paddedData = new Uint8Array(source, dataOffset, imageSize);
            const tightData = new Uint8Array(tightImageSize);
            for (let row = 0; row < height; row++) {
                const sourceRowOffset = row * alignedRowByteLength;
                tightData.set(paddedData.subarray(sourceRowOffset, sourceRowOffset + rowByteLength), row * rowByteLength);
            }
            sourceData = new formatParams.dataTypedCons(tightData.buffer, 0, tightImageSize / formatParams.typedSize);
        }

        return this._convertToWebGPUUploadData(format, sourceData, width * height);
    }

    private _validateTextureCopyOrigin(block: { width: number, height: number }, xOffset: number, yOffset: number): void {
        if ((xOffset % block.width) !== 0 || (yOffset % block.height) !== 0) {
            throw new Error(`WebGPUTextureContext: compressed texture origin must be aligned to ${block.width}x${block.height} texel blocks.`);
        }
    }

    setTexturePixelsData(texture: WebGPUInternalTex, source: ArrayBufferView, premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        const imageCopy: GPUImageCopyTextureTagged = {
            texture: texture.resource,
            mipLevel: 0,
            premultipliedAlpha: premultiplyAlpha,
        }
        const { dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, texture.width, texture.height, texture.depth);
        const uploadSource = this._convertToWebGPUUploadData(texture.format, source, texture.width * texture.height * texture.depth);

        const device = WebGPURenderEngine._instance.getDevice();
        device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);

        //PremultiplyAlpha
        if (premultiplyAlpha)
            doPremultiplyAlpha(device, texture, 0, 0, texture.width, texture.height);

        //Generate mipmap
        if (this._isTextureNeedGenMipmap(texture))
            genMipmap(device, texture.resource);
    }

    setTextureSubPixelsData(texture: WebGPUInternalTex, source: ArrayBufferView, mipmapLevel: number, generateMipmap: boolean, xOffset: number, yOffset: number, width: number, height: number, premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        const imageCopy: GPUImageCopyTextureTagged = {
            texture: texture.resource,
            mipLevel: mipmapLevel,
            premultipliedAlpha: premultiplyAlpha,
            origin: {
                x: xOffset,
                y: yOffset,
            },
        }
        const { block, dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, width, height, texture.depth);
        if (block.width > 1 || block.height > 1)
            this._validateTextureCopyOrigin(block, xOffset, yOffset);
        const uploadSource = this._convertToWebGPUUploadData(texture.format, source, width * height * texture.depth);

        const device = WebGPURenderEngine._instance.getDevice();
        device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);

        //PremultiplyAlpha
        if (premultiplyAlpha)
            doPremultiplyAlpha(device, texture, xOffset, yOffset, width, height);

        //Generate mipmap
        if (generateMipmap && this._isTextureNeedGenMipmap(texture))
            genMipmap(device, texture.resource);
    }

    setTextureDDSData(texture: WebGPUInternalTex, ddsInfo: DDSTextureInfo): void {
        const device = WebGPURenderEngine._instance.getDevice();

        let premultiplyAlpha = false;
        let invertY = false;

        let source = ddsInfo.source;
        let dataOffset = ddsInfo.dataOffset;
        let bpp = ddsInfo.bpp;
        let blockBytes = ddsInfo.blockBytes;
        let mipmapCount = Math.min(ddsInfo.mipmapCount, texture.mipmapCount);
        let compressed = ddsInfo.compressed;

        let width = texture.width;
        let height = texture.height;

        texture.maxMipmapLevel = mipmapCount - 1;

        let formatParams = this._getFormatPixelsParams(ddsInfo.format);
        let channelsByte = formatParams.bytesPerPixel / formatParams.channels;
        let dataTypeConstur = formatParams.dataTypedCons;

        let mipmapWidth = width;
        let mipmapHeight = height;

        for (let index = 0; index < mipmapCount; index++) {

            const { dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, mipmapWidth, mipmapHeight, texture.depth);

            const imageCopy: GPUImageCopyTextureTagged = {
                texture: texture.resource,
                mipLevel: index,
                premultipliedAlpha: premultiplyAlpha
            }

            if (compressed) {
                let dataLength = Math.ceil(mipmapWidth / 4) * Math.ceil(mipmapHeight / 4) * blockBytes;

                let sourceData = new Uint8Array(source, dataOffset, dataLength);
                device.queue.writeTexture(imageCopy, sourceData, dataLayout, size);

                dataOffset += bpp ? (mipmapWidth * mipmapHeight * (bpp / 8)) : dataLength;
            } else {
                let dataLength = mipmapWidth * mipmapHeight * formatParams.channels;

                let sourceData = new dataTypeConstur(source, dataOffset, dataLength);
                const uploadSource = this._convertToWebGPUUploadData(texture.format, sourceData, mipmapWidth * mipmapHeight);
                device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);

                dataOffset += dataLength * channelsByte;
            }

            mipmapWidth = Math.max(1, Math.floor(mipmapWidth * 0.5));
            mipmapHeight = Math.max(1, Math.floor(mipmapHeight * 0.5));
        }
        texture.mipmapLoaded = true;
    }

    setTextureKTXData(texture: WebGPUInternalTex, ktxInfo: KTXTextureInfo): void {
        const device = WebGPURenderEngine._instance.getDevice();

        const premultipliedAlpha = false;

        let width = texture.width;
        let height = texture.height;
        let mipmapCount = Math.min(ktxInfo.mipmapCount, texture.mipmapCount);

        texture.maxMipmapLevel = mipmapCount - 1;

        let source = ktxInfo.source;
        let compressed = ktxInfo.compress;

        let mipmapWidth = width;
        let mipmapHeight = height;
        let dataOffset = ktxInfo.headerOffset + ktxInfo.bytesOfKeyValueData;

        for (let index = 0; index < mipmapCount; index++) {
            const imageSize = new Uint32Array(source, dataOffset, 1)[0];
            dataOffset += 4;

            const { dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, mipmapWidth, mipmapHeight, texture.depth);
            const imageCopy: GPUImageCopyTextureTagged = {
                texture: texture.resource,
                mipLevel: index,
                premultipliedAlpha: premultipliedAlpha
            };
            const uploadSource = compressed
                ? new Uint8Array(source, dataOffset, imageSize)
                : this._getKTXUploadData(ktxInfo.format, source, dataOffset, imageSize, mipmapWidth, mipmapHeight);
            device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);

            dataOffset += imageSize;
            dataOffset += 3 - ((imageSize + 3) % 4);
            mipmapWidth = Math.max(1, Math.floor(mipmapWidth * 0.5));
            mipmapHeight = Math.max(1, Math.floor(mipmapHeight * 0.5));
        }
        texture.mipmapLoaded = true;
    }
    setTextureHDRData(texture: WebGPUInternalTex, hdrInfo: HDRTextureInfo): void {
        const hdrPixelData = hdrInfo.readScanLine();
        this.setTexturePixelsData(texture, hdrPixelData, false, false);
    }
    setCubeImageData(texture: InternalTexture, source: (HTMLCanvasElement | HTMLImageElement | ImageBitmap)[], premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        for (let index = 0; index < 6; index++) {
            const sourceData = source[index];
            if (sourceData) {
                const image: GPUImageCopyExternalImage = { source: sourceData as any, flipY: invertY, origin: { x: 0, y: 0 } };
                const textureCopyView: GPUImageCopyTextureTagged = {
                    texture: texture.resource,
                    origin: {
                        x: 0,
                        y: 0,
                        z: WebGPUCubeMap[index]
                    },
                    mipLevel: 0,
                    premultipliedAlpha: premultiplyAlpha,
                    colorSpace: texture.useSRGBLoad ? "srgb" : undefined
                };
                const copySize: GPUExtent3DStrict = { width: sourceData.width, height: sourceData.height };
                WebGPURenderEngine._instance.getDevice().queue.copyExternalImageToTexture(image, textureCopyView, copySize);
            }
        }

        //PremultiplyAlpha
        if (premultiplyAlpha)
            doPremultiplyAlpha(WebGPURenderEngine._instance.getDevice(), texture as WebGPUInternalTex, 0, 0, texture.width, texture.height);

        //Generate mipmap
        if (this._isTextureNeedGenMipmap(texture))
            genMipmap(WebGPURenderEngine._instance.getDevice(), texture.resource);
    }
    setCubePixelsData(texture: WebGPUInternalTex, source: ArrayBufferView[], premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        const width = texture.width;
        const height = texture.height;
        const { dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, width, height, 1);
        for (let index = 0; index < 6; index++) {
            const sourceData = source[index];
            if (sourceData) {
                const imageCopy: GPUImageCopyTextureTagged = {
                    texture: texture.resource,
                    mipLevel: 0,
                    premultipliedAlpha: premultiplyAlpha,
                    origin: {
                        x: 0,
                        y: 0,
                        z: WebGPUCubeMap[index]
                    }
                }
                const uploadSource = this._convertToWebGPUUploadData(texture.format, sourceData, width * height);
                WebGPURenderEngine._instance.getDevice().queue.writeTexture(imageCopy, uploadSource, dataLayout, size);
            }
        }

        //PremultiplyAlpha
        if (premultiplyAlpha)
            doPremultiplyAlpha(WebGPURenderEngine._instance.getDevice(), texture as WebGPUInternalTex, 0, 0, texture.width, texture.height);

        //Generate mipmap
        if (this._isTextureNeedGenMipmap(texture))
            genMipmap(WebGPURenderEngine._instance.getDevice(), texture.resource);
    }
    setCubeSubPixelData(texture: WebGPUInternalTex, source: ArrayBufferView[], mipmapLevel: number, generateMipmap: boolean, xOffset: number, yOffset: number, width: number, height: number, premultiplyAlpha: boolean, invertY: boolean): void {
        if (!source) return;
        generateMipmap = generateMipmap && mipmapLevel === 0;
        const { block, dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, width, height, 1);
        if (block.width > 1 || block.height > 1)
            this._validateTextureCopyOrigin(block, xOffset, yOffset);
        for (let index = 0; index < 6; index++) {
            const sourceData = source[index];
            if (sourceData) {
                const imageCopy: GPUImageCopyTextureTagged = {
                    texture: texture.resource,
                    mipLevel: mipmapLevel,
                    premultipliedAlpha: premultiplyAlpha,
                    origin: {
                        x: xOffset,
                        y: yOffset,
                        z: WebGPUCubeMap[index]
                    }
                }
                const uploadSource = this._convertToWebGPUUploadData(texture.format, sourceData, width * height);
                WebGPURenderEngine._instance.getDevice().queue.writeTexture(imageCopy, uploadSource, dataLayout, size);
            }
        }

        //PremultiplyAlpha
        if (premultiplyAlpha)
            doPremultiplyAlpha(WebGPURenderEngine._instance.getDevice(), texture, xOffset, yOffset, width, height);

        //Generate mipmap
        if (generateMipmap && this._isTextureNeedGenMipmap(texture))
            genMipmap(WebGPURenderEngine._instance.getDevice(), texture.resource);
    }

    setCubeKTXData(texture: WebGPUInternalTex, ktxInfo: KTXTextureInfo): void {
        const device = WebGPURenderEngine._instance.getDevice();

        let premultipliedAlpha = false;
        let invertY = false;
        let mipmapCount = Math.min(ktxInfo.mipmapCount, texture.mipmapCount);

        texture.maxMipmapLevel = mipmapCount - 1;

        let width = texture.width;
        let height = texture.height;

        let mipmapWidth = width;
        let mipmapHeight = height;
        let dataOffset = ktxInfo.headerOffset + ktxInfo.bytesOfKeyValueData;

        let source = ktxInfo.source;
        let compressed = ktxInfo.compress;

        for (let index = 0; index < mipmapCount; index++) {

            let imageSize = new Int32Array(source, dataOffset, 1)[0];

            dataOffset += 4;

            for (let face = 0; face < 6; face++) {
                const { dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, mipmapWidth, mipmapHeight, 1);

                const imageCopy: GPUImageCopyTextureTagged = {
                    texture: texture.resource,
                    mipLevel: index,
                    premultipliedAlpha: premultipliedAlpha,
                    origin: {
                        x: 0,
                        y: 0,
                        z: face
                    }
                }

                if (compressed) {
                    let sourceData = new Uint8Array(source, dataOffset, imageSize);
                    device.queue.writeTexture(imageCopy, sourceData, dataLayout, size);
                }
                else {
                    let pixelParams = this._getFormatPixelsParams(ktxInfo.format);
                    let typedSize = imageSize / pixelParams.typedSize;
                    let sourceData = new pixelParams.dataTypedCons(source, dataOffset, typedSize);
                    const uploadSource = this._convertToWebGPUUploadData(texture.format, sourceData, mipmapWidth * mipmapHeight);
                    device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);
                }

                dataOffset += imageSize;
                dataOffset += 3 - ((imageSize + 3) % 4);
            }

            mipmapWidth = Math.max(1, Math.floor(mipmapWidth * 0.5));
            mipmapHeight = Math.max(1, Math.floor(mipmapHeight * 0.5));
        }
        texture.mipmapLoaded = true;
    }
    setCubeDDSData(texture: WebGPUInternalTex, ddsInfo: DDSTextureInfo): void {
        const device = WebGPURenderEngine._instance.getDevice();

        let premultiplyAlpha = false;
        let invertY = false;

        let source = ddsInfo.source;
        let dataOffset = ddsInfo.dataOffset;
        let bpp = ddsInfo.bpp;
        let blockBytes = ddsInfo.blockBytes;
        let mipmapCount = Math.min(ddsInfo.mipmapCount, texture.mipmapCount);

        let compressed = ddsInfo.compressed;

        let width = texture.width;
        let height = texture.height;

        texture.maxMipmapLevel = mipmapCount - 1;

        let formatParams = this._getFormatPixelsParams(ddsInfo.format);
        let channelsByte = formatParams.bytesPerPixel / formatParams.channels;
        let dataTypeConstur = formatParams.dataTypedCons;

        for (let face = 0; face < 6; face++) {
            let mipmapWidth = width;
            let mipmapHeight = height;
            for (let index = 0; index < mipmapCount; index++) {
                const { dataLayout, size } = this._getTextureUploadParams(texture._webGPUFormat, mipmapWidth, mipmapHeight, 1);

                const imageCopy: GPUImageCopyTextureTagged = {
                    texture: texture.resource,
                    mipLevel: index,
                    premultipliedAlpha: premultiplyAlpha,
                    origin: {
                        x: 0,
                        y: 0,
                        z: face
                    }
                }

                if (compressed) {
                    let dataLength = Math.ceil(mipmapWidth / 4) * Math.ceil(mipmapHeight / 4) * blockBytes;
                    let sourceData = new Uint8Array(source, dataOffset, dataLength);
                    device.queue.writeTexture(imageCopy, sourceData, dataLayout, size);

                    dataOffset += bpp ? (mipmapWidth * mipmapHeight * (bpp / 8)) : dataLength;
                }
                else {
                    let dataLength = mipmapWidth * mipmapHeight * formatParams.channels;
                    let sourceData = new dataTypeConstur(source, dataOffset, dataLength);
                    const uploadSource = this._convertToWebGPUUploadData(texture.format, sourceData, mipmapWidth * mipmapHeight);
                    device.queue.writeTexture(imageCopy, uploadSource, dataLayout, size);

                    dataOffset += dataLength * channelsByte;
                }
                mipmapWidth = Math.max(1, Math.floor(mipmapWidth * 0.5));
                mipmapHeight = Math.max(1, Math.floor(mipmapHeight * 0.5));
            }
        }
        texture.mipmapLoaded = true;
    }

    setTextureCompareMode(texture: InternalTexture, compareMode: TextureCompareMode): TextureCompareMode {
        switch (compareMode) {
            case TextureCompareMode.LEQUAL:
                break;
            case TextureCompareMode.GEQUAL:
                break;
            case TextureCompareMode.LESS:
                break;
            case TextureCompareMode.GREATER:
                break;
            case TextureCompareMode.EQUAL:
                break;
            case TextureCompareMode.NOTEQUAL:
                break;
            case TextureCompareMode.ALWAYS:
                break;
            case TextureCompareMode.NEVER:
                break;
            case TextureCompareMode.None:
            default:
                break;
        }
        return compareMode;
    }
    // createRenderTextureInternal(dimension: TextureDimension, width: number, height: number, format: RenderTargetFormat, generateMipmap: boolean, sRGB: boolean): InternalTexture {
    //     // todo
    //     let multiSamples = 1;
    //     let gpuColorFormat = this._getGPURenderTargetFormat(format, sRGB);

    //     const gpuColorDescriptor = this._getGPUTextureDescriptor(dimension, width, height, gpuColorFormat, 1, generateMipmap, multiSamples, false);
    //     const gpuColorTexture = this._engine.getDevice().createTexture(gpuColorDescriptor);
    //     gpuColorDescriptor.label = 'renderTexture';
    //     const pixelByteSize = this._getGPURenderTexturePixelByteSize(format);
    //     let texture = new WebGPUInternalTex(width, height, 1, dimension, generateMipmap, multiSamples, false, 1);
    //     texture.format = format;
    //     texture.resource = gpuColorTexture;
    //     texture._webGPUFormat = gpuColorFormat;
    //     texture.statisAsRenderTexture();
    //     texture.gpuMemory = (width * height * pixelByteSize * (generateMipmap ? 1.33333 : 1)) | 0;
    //     WebGPUGlobal.action(texture, 'allocMemory | texture', texture.gpuMemory);

    //     return texture;
    // }
    /**
     * 判断 纹理格式 本身是否是 SRGB格式
     * @param format 
     * @returns 
     */
    private _isSRGBFormat(format: TextureFormat | RenderTargetFormat) {
        switch (format) {
            case TextureFormat.ETC2SRGB:
            case TextureFormat.ETC2SRGB_Alpha8:
            case TextureFormat.ETC2SRGB_Alpha1:
            case TextureFormat.ASTC4x4SRGB:
            case TextureFormat.ASTC6x6SRGB:
            case TextureFormat.ASTC8x8SRGB:
            case TextureFormat.ASTC10x10SRGB:
            case TextureFormat.ASTC12x12SRGB:
                return true;
            default:
                return false;
        }
    }
    private _supportSRGB(format: TextureFormat | RenderTargetFormat, mipmap: boolean): boolean {
        switch (format) {
            case TextureFormat.R8G8B8:
                return this._engine.getCapable(RenderCapable.Texture_SRGB);
            case TextureFormat.R8G8B8A8:
                return this._engine.getCapable(RenderCapable.Texture_SRGB);
            case TextureFormat.DXT1:
            case TextureFormat.DXT3:
            case TextureFormat.DXT5:
                // todo  验证 srgb format 和 mipmap webgl1 兼容问题
                return this._engine.getCapable(RenderCapable.COMPRESS_TEXTURE_S3TC_SRGB);
            default:
                return false;
        }
    }

    createMultiRenderTargetInternal(width: number, height: number, colorFormats: readonly (RenderTargetFormat | null)[], depthStencilFormat: RenderTargetFormat, color0SRGB: boolean = false): WebGPUInternalRT {
        if (!this._engine.getCapable(RenderCapable.MRT))
            throw new Error("WebGPU MRT is not supported by this engine.");
        const device = this._engine.getDevice();
        const limits = device.limits;
        if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0
            || width > limits.maxTextureDimension2D || height > limits.maxTextureDimension2D)
            throw new RangeError(`MRT dimensions must be positive integers no greater than ${limits.maxTextureDimension2D}.`);
        if (!Array.isArray(colorFormats) || colorFormats.length < 1 || colorFormats.length > limits.maxColorAttachments)
            throw new RangeError(`MRT requires between 1 and ${limits.maxColorAttachments} color attachments.`);
        // 数组洞统一为显式空位；主颜色沿用普通 RT，必须存在。
        const formats = Array.from(colorFormats, format => format ?? null);
        if (formats[0] === null)
            throw new Error("MRT color attachment 0 must be present.");
        // 主颜色沿用普通 RT 的 sRGB 映射，辅助附件始终保持线性数据。
        const useSRGBExt = this._isSRGBFormat(formats[0]) || (color0SRGB && this._supportSRGB(formats[0], false));
        const gpuFormats = Array.from(formats, (format, index) => format === null ? null : this._getGPURenderTargetFormat(format, index === 0 && color0SRGB, false));
        this._validateMRTColorFormats(gpuFormats);
        switch (depthStencilFormat) {
            case RenderTargetFormat.None:
            case RenderTargetFormat.DEPTH_16:
            case RenderTargetFormat.DEPTH_32:
            case RenderTargetFormat.DEPTHSTENCIL_24_8:
            case RenderTargetFormat.DEPTHSTENCIL_24_Plus:
            case RenderTargetFormat.STENCIL_8:
                break;
            default:
                throw new Error(`Unsupported WebGPU MRT depth/stencil format: ${depthStencilFormat}.`);
        }

        const rt = new WebGPUInternalRT(formats[0], depthStencilFormat, false, false, 1, useSRGBExt, formats, device);
        rt._textures = formats.map(() => null);
        const allocate = (format: RenderTargetFormat, gpuFormat: WebGPUTextureFormat, depth: boolean, sRGB: boolean = false, index: number = -1): void => {
            const tex = new WebGPUInternalTex(width, height, 1, TextureDimension.Tex2D, false, 1, sRGB, 1);
            if (depth) rt._depthTexture = tex;
            else rt._textures[index] = tex;
            tex.format = format;
            tex.statisAsRenderTexture();
            tex.resource = device.createTexture({
                label: depth ? 'MRT depth/stencil' : `MRT color ${index}`,
                size: { width, height, depthOrArrayLayers: 1 },
                dimension: '2d', format: gpuFormat, mipLevelCount: 1, sampleCount: 1,
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
                    | (depth ? 0 : GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST)
            });
            tex._webGPUFormat = gpuFormat;
            tex.gpuMemory = this._getGPURenderTextureMemorySize(width, height, gpuFormat, false, this._getGPURenderTexturePixelByteSize(format));
            // RT 仅汇总，实际显存由各纹理计账。
            rt.gpuMemory += tex.gpuMemory;
        };
        for (let i = 0; i < formats.length; i++) {
            if (formats[i] !== null) allocate(formats[i], gpuFormats[i], false, i === 0 && useSRGBExt, i);
        }
        if (depthStencilFormat !== RenderTargetFormat.None)
            allocate(depthStencilFormat, this._getGPURenderTargetFormat(depthStencilFormat, false, false), true);
        rt._getCacheInfo();
        return rt;
    }

    private _validateMRTColorFormats(formats: readonly (WebGPUTextureFormat | null)[]): void {
        // 按渲染附件预算计算并对齐，RGBA8 的开销为 8，并非存储字节数 4。
        let bytes = 0;
        for (const format of formats) {
            if (format === null) continue;
            let cost: number, alignment: number;
            switch (format) {
                case WebGPUTextureFormat.r16float:
                    cost = 2; alignment = 2; break;
                case WebGPUTextureFormat.rg16float:
                    cost = 4; alignment = 2; break;
                case WebGPUTextureFormat.rgba8unorm:
                case WebGPUTextureFormat.bgra8unorm:
                case WebGPUTextureFormat.rgba8unorm_srgb:
                case WebGPUTextureFormat.bgra8unorm_srgb:
                    cost = 8; alignment = 1; break;
                case WebGPUTextureFormat.rgba16float:
                    cost = 8; alignment = 2; break;
                case WebGPUTextureFormat.rgba32float:
                    cost = 16; alignment = 4; break;
                default:
                    throw new Error(`Invalid WebGPU MRT color format: ${format}.`);
            }
            bytes = Math.ceil(bytes / alignment) * alignment + cost;
        }
        const budget = this._engine.getDevice().limits.maxColorAttachmentBytesPerSample;
        if (bytes > budget)
            throw new RangeError(`MRT color attachments exceed the ${budget}-byte per-sample budget.`);
    }

    createRenderTargetInternal(width: number, height: number, colorFormat: RenderTargetFormat, depthStencilFormat: RenderTargetFormat, generateMipmap: boolean, sRGB: boolean, multiSamples: number, storage: boolean): InternalRenderTarget {
        generateMipmap = generateMipmap && this._canGenerateMipmapByFormat(colorFormat);
        const useSRGBExt = this._isSRGBFormat(colorFormat) || (sRGB && this._supportSRGB(colorFormat, generateMipmap));
        let gammaCorrection = 1.0;
        // if (!useSRGBExt && sRGB)
        //     gammaCorrection = 2.2;
        const pixelByteSize = this._getGPURenderTexturePixelByteSize(colorFormat);
        const gpuColorFormat = this._getGPURenderTargetFormat(colorFormat, sRGB, storage);
        const gpuColorDescriptor = this._getGPUTextureDescriptor(TextureDimension.Tex2D, width, height, gpuColorFormat, 1, generateMipmap, multiSamples, false, true);
        gpuColorDescriptor.usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
        if (multiSamples === 1) {
            gpuColorDescriptor.usage |= GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
        }

        if (storage) {
            let supportStorage = this._supportStorage(gpuColorFormat);
            if (supportStorage && multiSamples === 1) {
                gpuColorDescriptor.usage |= GPUTextureUsage.STORAGE_BINDING;
            }
            else {
                console.warn(`WebGPU: RenderTarget format ${colorFormat} does not support storage usage.`);
            }
        }

        gpuColorDescriptor.label = 'renderTarget color';
        const gpuColorTexture = this._engine.getDevice().createTexture(gpuColorDescriptor);
        const internalRT = new WebGPUInternalRT(colorFormat, depthStencilFormat, false, generateMipmap, multiSamples, useSRGBExt, undefined, this._engine.getDevice());
        internalRT._textures.push(new WebGPUInternalTex(width, height, 1, TextureDimension.Tex2D, generateMipmap, multiSamples, useSRGBExt, gammaCorrection));
        internalRT._textures[0].format = colorFormat;
        internalRT._textures[0].resource = gpuColorTexture;
        internalRT._textures[0]._webGPUFormat = gpuColorFormat;
        internalRT._textures[0].statisAsRenderTexture();
        internalRT._textures[0].gpuMemory = this._getGPURenderTextureMemorySize(width, height, gpuColorFormat, internalRT._textures[0].mipmap, pixelByteSize) * multiSamples;
        if (multiSamples > 1) {
            const gpuColorDescriptor = this._getGPUTextureDescriptor(TextureDimension.Tex2D, width, height, gpuColorFormat, 1, generateMipmap, 1, false, true);
            gpuColorDescriptor.usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
            const gpuColorTexture = this._engine.getDevice().createTexture(gpuColorDescriptor);
            internalRT._texturesResolve.push(new WebGPUInternalTex(width, height, 1, TextureDimension.Tex2D, generateMipmap, 1, useSRGBExt, gammaCorrection));
            internalRT._texturesResolve[0].format = colorFormat;
            internalRT._texturesResolve[0].resource = gpuColorTexture;
            internalRT._texturesResolve[0]._webGPUFormat = gpuColorFormat;
            internalRT._texturesResolve[0].statisAsRenderTexture();
            internalRT._texturesResolve[0].gpuMemory = this._getGPURenderTextureMemorySize(width, height, gpuColorFormat, generateMipmap, pixelByteSize);
        }

        // if (colorFormat === RenderTargetFormat.DEPTH_16
        //     || colorFormat === RenderTargetFormat.DEPTH_32
        //     || colorFormat === RenderTargetFormat.DEPTHSTENCIL_24_8) {
        //     depthStencilFormat = RenderTargetFormat.R8G8B8A8;
        // }
        if (depthStencilFormat !== RenderTargetFormat.None) {
            const pixelByteSize = this._getGPURenderTexturePixelByteSize(depthStencilFormat);
            const gpuDepthFormat = this._getGPURenderTargetFormat(depthStencilFormat, false, storage);
            const gpuDepthDescriptor = this._getGPUTextureDescriptor(TextureDimension.Tex2D, width, height, gpuDepthFormat, 1, false, multiSamples, false, true);
            gpuDepthDescriptor.usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
            gpuDepthDescriptor.label = 'renderTarget depth';
            const gpuDepthTexture = this._engine.getDevice().createTexture(gpuDepthDescriptor);
            internalRT._depthTexture = new WebGPUInternalTex(width, height, 1, TextureDimension.Tex2D, false, multiSamples, false, 1);
            internalRT._depthTexture.format = depthStencilFormat;
            internalRT._depthTexture.resource = gpuDepthTexture;
            internalRT._depthTexture._webGPUFormat = gpuDepthFormat;
            internalRT._depthTexture.statisAsRenderTexture();
            internalRT._depthTexture.gpuMemory = this._getGPURenderTextureMemorySize(width, height, gpuDepthFormat, false, pixelByteSize) * multiSamples;
        }
        internalRT._getCacheInfo();
        return internalRT;
    }

    /** Records mip updates after the render pass (including MSAA resolve) has ended. */
    encodeRenderTargetMipmaps(renderTarget: WebGPUInternalRT, encoder: GPUCommandEncoder): void {
        if (!renderTarget || !renderTarget._generateMipmap) return;
        const textures = renderTarget._samples > 1 ? renderTarget._texturesResolve : renderTarget._textures;
        for (const texture of textures) {
            if (!texture) continue;
            const resource = texture.resource;
            if (texture.mipmap && texture.baseMipmapLevel === 0 && resource.mipLevelCount > 1
                && resource.sampleCount === 1 && resource.dimension === '2d'
                && this._canGenerateMipmapByFormat(texture.format)) {
                encodeMipmaps(this._engine.getDevice(), encoder, resource);
            }
        }
    }

    /** 屏幕深度/模板格式：默认 depth24plus_stencil8；配置为 None 时整个屏幕不分配深度纹理 */
    private _getScreenDepthStencilFormat(): RenderTargetFormat {
        return this._engine._config.screenDepthStencilFormat ?? RenderTargetFormat.DEPTHSTENCIL_24_8;
    }

    createScreenRenderTargetInternal(width: number, height: number, colorFormat: RenderTargetFormat, sRGB: boolean): InternalRenderTarget {
        const useSRGBExt = this._isSRGBFormat(colorFormat) || (sRGB && this._supportSRGB(colorFormat, false));
        const pixelByteSize = this._getGPURenderTexturePixelByteSize(colorFormat);
        const gpuColorFormat = this._getGPURenderTargetFormat(colorFormat, sRGB, false);
        const depthStencilFormat = this._getScreenDepthStencilFormat();
        const internalRT = new WebGPUInternalRT(colorFormat, depthStencilFormat, false, false, 1, useSRGBExt);
        internalRT._textures.push(new WebGPUInternalTex(width, height, 1, TextureDimension.Tex2D, false, 1, useSRGBExt, 1.0));
        internalRT._textures[0].format = colorFormat;
        internalRT._textures[0]._webGPUFormat = gpuColorFormat;
        internalRT._textures[0].statisAsRenderTexture();
        internalRT._textures[0].gpuMemory = this._getGPURenderTextureMemorySize(width, height, gpuColorFormat, false, pixelByteSize);
        this.ensureScreenDepthStencil(internalRT, width, height);
        return internalRT;
    }

    ensureScreenDepthStencil(internalRT: WebGPUInternalRT, width: number, height: number): void {
        // 尺寸非法时跳过重建，避免在 surface 重建过渡期用 0/非法尺寸创建深度纹理
        // （HarmonyOS 小游戏 WebGE/Vulkan 后端会 createTexture 失败 → "no image was created" → 后续 SIGSEGV）
        if (!(width > 0) || !(height > 0)) {
            return;
        }

        const depthStencilFormat = this._getScreenDepthStencilFormat();
        if (depthStencilFormat === RenderTargetFormat.None) {
            // 配置为无深度：释放已有深度纹理，屏幕 RT 不再带深度附件
            const oldNone = internalRT._depthTexture;
            if (oldNone) {
                oldNone.dispose();
                internalRT._depthTexture = null;
            }
            if (internalRT.depthStencilFormat !== RenderTargetFormat.None) {
                internalRT.depthStencilFormat = RenderTargetFormat.None;
                internalRT._getCacheInfo();
            }
            return;
        }

        const oldDepthTexture = internalRT._depthTexture;
        if (oldDepthTexture && oldDepthTexture.width === width && oldDepthTexture.height === height
            && internalRT.depthStencilFormat === depthStencilFormat) {
            return;
        }
        oldDepthTexture?.dispose();

        const depthPixelByteSize = this._getGPURenderTexturePixelByteSize(depthStencilFormat);
        const gpuDepthFormat = this._getGPURenderTargetFormat(depthStencilFormat, false, false);
        const gpuDepthDescriptor = this._getGPUTextureDescriptor(TextureDimension.Tex2D, width, height, gpuDepthFormat, 1, false, 1, false, true);
        gpuDepthDescriptor.usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
        gpuDepthDescriptor.label = "screen depth stencil";

        const depthTexture = new WebGPUInternalTex(width, height, 1, TextureDimension.Tex2D, false, 1, false, 1);
        depthTexture.format = depthStencilFormat;
        depthTexture.resource = this._engine.getDevice().createTexture(gpuDepthDescriptor);
        depthTexture._webGPUFormat = gpuDepthFormat;
        depthTexture.statisAsRenderTexture();
        depthTexture.gpuMemory = this._getGPURenderTextureMemorySize(width, height, gpuDepthFormat, false, depthPixelByteSize);

        internalRT._depthTexture = depthTexture;
        internalRT.depthStencilFormat = depthStencilFormat;
        internalRT._getCacheInfo();
    }

    /**
     * 从 Texture2DArray 的某一层创建渲染目标（仅 color）。
     */
    createRenderTargetFromArrayLayer(arrayTex: WebGPUInternalTex, layer: number, colorFormat: RenderTargetFormat, depthStencilFormat: RenderTargetFormat, sRGB: boolean): InternalRenderTarget {
        const internalRT = new WebGPUInternalRT(colorFormat, depthStencilFormat, false, false, 1, sRGB);
        // 用一个代理 InternalTex，复用 arrayTex 资源，但视图在 RenderPass 时按层创建
        internalRT._textures = [arrayTex];
        internalRT._texturesOwnsResources = false;
        internalRT._texturesResolve = null;
        internalRT._arrayLayerIndex = layer;
        internalRT._getCacheInfo();
        return internalRT;
    }

    createRenderTargetDepthTexture(renderTarget: WebGPUInternalRT, dimension: TextureDimension, width: number, height: number): WebGPUInternalTex {
        return renderTarget._depthTexture;
    }

    /**
     * 兼容 WebGL blitFramebuffer 的功能
     * 将 source RT 的颜色和深度拷贝到 dest RT，支持 invertY
     */
    blitFrameBuffer(source: WebGPUInternalRT, dest: WebGPUInternalRT, invertY: boolean): void {
        const device = this._engine.getDevice();

        // 获取源颜色纹理，MSAA 时使用 resolve 后的纹理
        let srcColorTex: WebGPUInternalTex;
        if (source._samples > 1 && source._texturesResolve && source._texturesResolve.length > 0) {
            srcColorTex = source._texturesResolve[0];
        } else {
            srcColorTex = source._textures[0];
        }

        // 获取目标颜色纹理
        let dstColorTex: WebGPUInternalTex;
        if (dest._samples > 1 && dest._texturesResolve && dest._texturesResolve.length > 0) {
            dstColorTex = dest._texturesResolve[0];
        } else {
            dstColorTex = dest._textures[0];
        }

        // 深度纹理
        const srcDepthRes = source._depthTexture ? source._depthTexture.resource : null;
        const dstDepthRes = dest._depthTexture ? dest._depthTexture.resource : null;
        const dstDepthFormat = dest._depthTexture ? dest._depthTexture._webGPUFormat as unknown as GPUTextureFormat : null;

        const encoder = device.createCommandEncoder({ label: 'blitFramebuffer encoder' });
        blitFramebuffer(
            device,
            srcColorTex.resource,
            dstColorTex.resource,
            dstColorTex._webGPUFormat as unknown as GPUTextureFormat,
            srcDepthRes,
            dstDepthRes,
            dstDepthFormat,
            srcColorTex.width,
            srcColorTex.height,
            invertY,
            encoder
        );
        this.encodeRenderTargetMipmaps(dest, encoder);
        device.queue.submit([encoder.finish()]);
    }

    createRenderTargetArrayInternal(width: number, height: number, depth: number, colorFormat: RenderTargetFormat, depthStencilFormat: RenderTargetFormat, generateMipmap: boolean, sRGB: boolean, multiSamples: number): InternalRenderTarget {
        if (multiSamples > 1)
            throw new Error("WebGPU: MSAA is not supported for Texture2DArray render targets.");
        const device = this._engine.getDevice();
        generateMipmap = generateMipmap && this._canGenerateMipmapByFormat(colorFormat);
        const useSRGBExt = this._isSRGBFormat(colorFormat) || (sRGB && this._supportSRGB(colorFormat, generateMipmap));
        const pixelByteSize = this._getGPURenderTexturePixelByteSize(colorFormat);
        const gpuColorFormat = this._getGPURenderTargetFormat(colorFormat, sRGB, false);
        // 2D 数组渲染目标：整张 array 分配为一张 GPUTexture，渲染时通过带 baseArrayLayer 的视图作为附件
        // （对应 WebGL 的 framebufferTextureLayer，是 WebGPU 2d-array 的原生用法）
        const colorDescriptor = this._getGPUTextureDescriptor(TextureDimension.Texture2DArray, width, height, gpuColorFormat, depth, generateMipmap, 1, false, true);
        colorDescriptor.usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
        colorDescriptor.label = 'renderTarget array color';
        const gpuColorTexture = device.createTexture(colorDescriptor);
        const colorTex = new WebGPUInternalTex(width, height, depth, TextureDimension.Texture2DArray, generateMipmap, 1, useSRGBExt, 1.0);
        colorTex.format = colorFormat;
        colorTex.resource = gpuColorTexture;
        colorTex._webGPUFormat = gpuColorFormat;
        colorTex.statisAsRenderTexture();
        colorTex.gpuMemory = this._getGPUTextureMemorySize(width, height, depth, TextureDimension.Texture2DArray, gpuColorFormat, generateMipmap, pixelByteSize);

        const internalRT = new WebGPUInternalRT(colorFormat, depthStencilFormat, false, generateMipmap, 1, useSRGBExt, undefined, device);
        internalRT._textures = [colorTex];

        if (depthStencilFormat !== RenderTargetFormat.None) {
            // 深度同样按 array 分配，每层独立深度，附件视图在 getDescriptor 时按层创建
            const depthPixelByteSize = this._getGPURenderTexturePixelByteSize(depthStencilFormat);
            const gpuDepthFormat = this._getGPURenderTargetFormat(depthStencilFormat, false, false);
            const depthDescriptor = this._getGPUTextureDescriptor(TextureDimension.Texture2DArray, width, height, gpuDepthFormat, depth, false, 1, false, true);
            depthDescriptor.usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
            depthDescriptor.label = 'renderTarget array depth';
            const gpuDepthTexture = device.createTexture(depthDescriptor);
            const depthTex = new WebGPUInternalTex(width, height, depth, TextureDimension.Texture2DArray, false, 1, false, 1);
            depthTex.format = depthStencilFormat;
            depthTex.resource = gpuDepthTexture;
            depthTex._webGPUFormat = gpuDepthFormat;
            depthTex.statisAsRenderTexture();
            depthTex.gpuMemory = this._getGPUTextureMemorySize(width, height, depth, TextureDimension.Texture2DArray, gpuDepthFormat, false, depthPixelByteSize);
            internalRT._depthTexture = depthTex;
        }
        internalRT._getCacheInfo();
        return internalRT;
    }
    createRenderTargetCubeInternal(size: number, colorFormat: RenderTargetFormat, depthStencilFormat: RenderTargetFormat, generateMipmap: boolean, sRGB: boolean, multiSamples: number): InternalRenderTarget {
        throw new NotImplementedError();
    }
    bindRenderTarget(renderTarget: InternalRenderTarget, faceIndex?: number): void {
        // WebGPU 没有全局 FBO 绑定：数组渲染目标只需记录层号，
        // 渲染通道描述符会在 WebGPURenderPassHelper.getDescriptor 中按层生成附件视图
        const rt = renderTarget as WebGPUInternalRT;
        const colorTex = rt && rt._textures && rt._textures[0];
        if (faceIndex !== undefined && colorTex && colorTex.dimension === TextureDimension.Texture2DArray)
            rt._arrayLayerIndex = faceIndex;
    }
    bindoutScreenTarget(): void {
        // WebGPU 下屏幕目标由 RenderContext.setRenderTarget 设置，无需全局解绑
    }
    unbindRenderTarget(renderTarget: InternalRenderTarget): void {
        const rt = renderTarget as WebGPUInternalRT;
        if (rt && rt._arrayLayerIndex >= 0)
            rt._arrayLayerIndex = -1;
    }
    /**
     * @deprecated 请使用readRenderTargetPixelDataAsync函数代替
     * @param renderTarget 
     * @param xOffset 
     * @param yOffset 
     * @param width 
     * @param height 
     * @param out 
     */
    readRenderTargetPixelData(renderTarget: InternalRenderTarget, xOffset: number, yOffset: number, width: number, height: number, out: ArrayBufferView): ArrayBufferView {
        throw new NotImplementedError();
    }
    async readRenderTargetPixelDataAsync(renderTarget: InternalRenderTarget, xOffset: number, yOffset: number, width: number, height: number, out: ArrayBufferView, attachmentIndex: number = 0): Promise<ArrayBufferView> {
        if (renderTarget?.colorFormats || renderTarget?.colorFormat === RenderTargetFormat.R16 || renderTarget?.colorFormat === RenderTargetFormat.R16G16)
            return this._readMultiRenderTargetPixelData(renderTarget as WebGPUInternalRT, xOffset, yOffset, width, height, out, attachmentIndex);
        if (attachmentIndex !== 0)
            throw new Error("WebGPU readRenderTargetPixelDataAsync currently only supports color attachment 0.");
        const texture = renderTarget._textures[0].resource as GPUTexture;
        const device = this._engine.getDevice();

        let bytesPerPixel = 4;
        let dataTypedCons: any = Uint8Array;

        switch (renderTarget.colorFormat) {
            case RenderTargetFormat.R8G8B8A8:
                bytesPerPixel = 4;
                dataTypedCons = Uint8Array;
                break;
            case RenderTargetFormat.R16G16B16A16:
                bytesPerPixel = 8;
                dataTypedCons = Uint16Array;
                break;
            case RenderTargetFormat.R32G32B32A32:
                bytesPerPixel = 16;
                dataTypedCons = Uint32Array;
                break;
            default:
                break;
        }

        const bytesPerRow = Math.ceil(width * bytesPerPixel / 256) * 256;
        const bufferSize = bytesPerRow * height;
        const buffer = device.createBuffer({
            size: bufferSize,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
        });
        const commandEncoder = device.createCommandEncoder();

        let source: GPUTexelCopyTextureInfo = {
            texture,
            origin: [xOffset, yOffset]
        };

        commandEncoder.copyTextureToBuffer(
            source,
            { buffer, bytesPerRow },
            { width, height, depthOrArrayLayers: 1 }
        );
        const commands = commandEncoder.finish();
        device.queue.submit([commands]);

        const outView = new dataTypedCons(out.buffer);
        return buffer.mapAsync(GPUMapMode.READ).then(() => {
            const arrayBuffer = buffer.getMappedRange();
            const data = new dataTypedCons(arrayBuffer);

            if (renderTarget.colorFormat == RenderTargetFormat.R8G8B8A8 && this._engine._preferredFormat == WebGPUTextureFormat.bgra8unorm) {
                for (let j = 0; j < height; j++) {
                    for (let i = 0; i < width; i++) {
                        // let h = height - j - 1;
                        let outOffset = (j * width + i) * 4;
                        let dataOffset = (j * bytesPerRow + i * 4);

                        outView[outOffset + 0] = data[dataOffset + 2]; //bgr
                        outView[outOffset + 1] = data[dataOffset + 1];
                        outView[outOffset + 2] = data[dataOffset + 0];
                        outView[outOffset + 3] = data[dataOffset + 3];
                    }
                }
            }
            else {
                for (let j = 0; j < height; j++) {
                    for (let i = 0; i < width; i++) {
                        // let h = height - j - 1;
                        let outOffset = (j * width + i) * 4;
                        let dataOffset = (j * bytesPerRow + i * 4);

                        outView[outOffset + 0] = data[dataOffset + 0];
                        outView[outOffset + 1] = data[dataOffset + 1];
                        outView[outOffset + 2] = data[dataOffset + 2];
                        outView[outOffset + 3] = data[dataOffset + 3];
                    }
                }
            }

            buffer.unmap();
            buffer.destroy();
            return out;
        });
    }

    /** 与 WebGL2 一致，读回紧密排列的字节或 Float32 数据。 */
    private async _readMultiRenderTargetPixelData(rt: WebGPUInternalRT, x: number, y: number, width: number, height: number, out: ArrayBufferView, index: number): Promise<ArrayBufferView> {
        if (!Number.isInteger(index) || index < 0 || index >= (rt.colorFormats?.length ?? 1))
            throw new RangeError(`MRT color attachment index out of range: ${index}.`);
        const device = this._engine.getDevice();
        if (rt.destroyed || rt._device !== device)
            throw new Error("Cannot read a destroyed MRT or an MRT from another WebGPU device.");
        const tex = rt._textures[index];
        if (!tex) throw new RangeError(`MRT color attachment ${index} is not bound.`);
        if (!tex.resource || rt._samples !== 1)
            throw new Error("MRT readback requires a valid single-sampled color attachment.");
        if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(width) || !Number.isInteger(height)
            || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > tex.width || y + height > tex.height)
            throw new RangeError("MRT readback rectangle must be positive-sized and within the attachment.");
        const format = tex._webGPUFormat;
        const isHalf = format === WebGPUTextureFormat.rgba16float || format === WebGPUTextureFormat.r16float || format === WebGPUTextureFormat.rg16float;
        const channels = format === WebGPUTextureFormat.r16float ? 1 : format === WebGPUTextureFormat.rg16float ? 2 : 4;
        const isFloat32 = format === WebGPUTextureFormat.rgba32float;
        const isFloat = isHalf || isFloat32;
        const isBGRA = format === WebGPUTextureFormat.bgra8unorm || format === WebGPUTextureFormat.bgra8unorm_srgb;
        if (!isFloat && !isBGRA && format !== WebGPUTextureFormat.rgba8unorm && format !== WebGPUTextureFormat.rgba8unorm_srgb)
            throw new Error(`Unsupported WebGPU MRT readback format: ${format}.`);
        if (isFloat ? !(out instanceof Float32Array) : !(out instanceof Uint8Array) && !(out instanceof Uint8ClampedArray))
            throw new TypeError(isFloat ? "Floating-point MRT readback requires Float32Array." : "RGBA8 MRT readback requires Uint8Array or Uint8ClampedArray.");
        const requiredBytes = width * height * channels * (isFloat ? 4 : 1);
        if (out.byteLength < requiredBytes)
            throw new RangeError(`MRT readback output requires at least ${requiredBytes} bytes.`);
        const rowBytes = width * channels * (isFloat32 ? 4 : isHalf ? 2 : 1);
        const bytesPerRow = Math.ceil(rowBytes / 256) * 256;
        const bufferSize = bytesPerRow * height;
        if (!Number.isSafeInteger(bufferSize) || bufferSize > device.limits.maxBufferSize)
            throw new RangeError("MRT readback staging buffer exceeds the device buffer size limit.");
        const buffer = device.createBuffer({ label: 'MRT readback', size: bufferSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        // 调用方需先提交绘制；读回复制排在已提交的绘制之后。
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture: tex.resource, origin: [x, y, 0] }, { buffer, bytesPerRow }, { width, height, depthOrArrayLayers: 1 });
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ).then(undefined, error => {
            // 映射失败也要释放临时缓冲，错误继续交给调用方。
            buffer.destroy();
            throw error;
        });
        const data = buffer.getMappedRange();
        if (isHalf) {
            const source = new Uint16Array(data);
            const dest = out as Float32Array;
            for (let row = 0; row < height; row++)
                for (let i = 0; i < width * channels; i++)
                    dest[row * width * channels + i] = HalfFloatUtils.convertToNumber(source[row * bytesPerRow / 2 + i]);
        } else if (isFloat32) {
            const source = new Float32Array(data);
            const dest = out as Float32Array;
            for (let row = 0; row < height; row++)
                dest.set(source.subarray(row * bytesPerRow / 4, row * bytesPerRow / 4 + width * 4), row * width * 4);
        } else {
            const source = new Uint8Array(data);
            const dest = new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
            for (let row = 0; row < height; row++) {
                dest.set(source.subarray(row * bytesPerRow, row * bytesPerRow + rowBytes), row * rowBytes);
                if (isBGRA) {
                    for (let i = row * rowBytes; i < (row + 1) * rowBytes; i += 4) {
                        const red = dest[i + 2];
                        dest[i + 2] = dest[i];
                        dest[i] = red;
                    }
                }
            }
        }
        buffer.unmap();
        buffer.destroy();
        return out;
    }

    initVideoTextureData(texture: WebGPUInternalTex): void { }

    async updateVideoTexture(texture: InternalTexture, video: HTMLVideoElement, premultiplyAlpha: boolean, invertY: boolean): Promise<void> {
        if (!video || video.readyState < 2) return;
        const image: GPUImageCopyExternalImage = { source: video, flipY: invertY, origin: [0, 0] };

        const textureCopyView: GPUImageCopyTextureTagged = {
            texture: texture.resource,
            origin: {
                x: 0,
                y: 0,
            },
            mipLevel: 0,
            premultipliedAlpha: premultiplyAlpha,
            colorSpace: texture.useSRGBLoad ? "srgb" : undefined,
        };
        const copySize: GPUExtent3DStrict = { width: video.videoWidth, height: video.videoHeight };
        const device = WebGPURenderEngine._instance.getDevice();
        device.queue.copyExternalImageToTexture(image, textureCopyView, copySize);
    }

    getRenderTextureDataAsync(internalTex: InternalRenderTarget, x: number, y: number, width: number, height: number): Promise<ArrayBufferView> {
        if (internalTex.colorFormat === RenderTargetFormat.R16 || internalTex.colorFormat === RenderTargetFormat.R16G16)
            return this.readRenderTargetPixelDataAsync(internalTex, x, y, width, height,
                new Float32Array(width * height * (internalTex.colorFormat === RenderTargetFormat.R16 ? 1 : 2)));
        let bytesPerRow = 0;
        switch (internalTex.colorFormat) {
            case RenderTargetFormat.R8G8B8A8:
                bytesPerRow = Math.ceil(width * 4 / 256) * 256; //每个像素4字节, 256字节对齐
                break;
            case RenderTargetFormat.R16G16B16A16:
                bytesPerRow = Math.ceil(width * 8 / 256) * 256; //每个像素8字节, 256字节对齐
                break;
            case RenderTargetFormat.R32G32B32A32:
                bytesPerRow = Math.ceil(width * 16 / 256) * 256; //每个像素16字节, 256字节对齐
                break;
        }
        return this.readRenderTargetPixelDataAsync(internalTex, x, y, width, height, new Uint8Array(bytesPerRow * height));
    }
}
