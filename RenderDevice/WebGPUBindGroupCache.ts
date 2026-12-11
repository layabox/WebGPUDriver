import { Stat } from "../../../utils/Stat";
import { LayaGL } from "../../../layagl/LayaGL";
import { Texture2D } from "../../../resource/Texture2D";
import { TextureCube } from "../../../resource/TextureCube";
import { Texture2DArray } from "../../../resource/Texture2DArray";
import { ShaderData } from "../../DriverDesign/RenderDevice/ShaderData";
import { WebBaseRenderNode } from "../../RenderModuleData/WebModuleData/3D/WebBaseRenderNode";
import { WebGPUBindingInfoType, WebGPUUniformPropertyBindingInfo } from "./WebGPUBindGroupHelper";
import { WebGPUCommandUniformMap } from "./WebGPUCommandUniformMap";
import { WebGPUInternalTex } from "./WebGPUInternalTex";
import { WebGPURenderEngine } from "./WebGPURenderEngine";
import { WebGPUShaderData } from "./WebGPUShaderData";
import { IWebGPUBindGroupBuffer, WebGPUBufferResourceVersion } from "./WebGPUBindGroupBuffer";

const empthArray: string[] = [];

//getBindGroup 复用缓冲：避免每次调用都为 texRefs 分配对象，仅在真正重建 bindGroup 时才快照
const _scratchTex: WebGPUInternalTex[] = [];
const _scratchVer: number[] = [];
let _scratchN = 0;
const _scratchBufferVersion: WebGPUBufferResourceVersion[] = [];
const _scratchBufferVersionValue: number[] = [];
let _scratchBufferN = 0;

export class WebGPUBindGroupLayoutInfo {

    private static _idCounter: number = 0;

    readonly id: number;

    entries: GPUBindGroupLayoutEntry[];

    properties: number[];

    values: string[];

    textureStates: number;

    textureExits: number;

    layout: GPUBindGroupLayout;

    constructor(entries: GPUBindGroupLayoutEntry[], properties: number[], values: string[], textureStates: number, textureExits: number) {
        this.id = WebGPUBindGroupLayoutInfo._idCounter++;
        this.entries = entries;
        this.properties = properties;
        this.values = values;
        this.textureStates = textureStates;
        this.textureExits = textureExits;
    }
}

export class WebGPUBindGroup {

    info: WebGPUBindGroupLayoutInfo;

    layout: GPUBindGroupLayout;

    gpuRS: GPUBindGroup;

    /** 建缓存时用到的纹理及其当时的 resourceVersion；命中时据此判断底层是否已更换/销毁 */
    texRefs: { tex: WebGPUInternalTex, ver: number }[] = [];

    /**
     * Buffer version tokens captured at creation. Tokens deliberately do not
     * reference their owning UBO, avoiding cache -> UBO -> ShaderData retention.
     */
    bufferRefs: { token: WebGPUBufferResourceVersion, ver: number }[] = [];

    private _validatedBufferEpoch: number;

    constructor(info: WebGPUBindGroupLayoutInfo) {
        this.info = info;
        this._validatedBufferEpoch = WebGPURenderEngine._instance.gpuBufferMgr.bufferResourceChangeEpoch;
    }

    private static readonly _invalid = () => false;

    /** Detach the native handle and force remaining holders to request a new binding. */
    invalidate(): void {
        this.gpuRS = null;
        this.texRefs.length = this.bufferRefs.length = 0;
        this.isBufferValid = WebGPUBindGroup._invalid;
    }

    /** Common draw-path validation: O(1) unless some buffer resource changed. */
    isBufferValid(): boolean {
        const epoch = WebGPURenderEngine._instance.gpuBufferMgr.bufferResourceChangeEpoch;
        if (this._validatedBufferEpoch === epoch)
            return true;

        for (let i = 0; i < this.bufferRefs.length; i++) {
            const ref = this.bufferRefs[i];
            if (ref.token.value !== ref.ver)
                return false;
        }

        this._validatedBufferEpoch = epoch;
        return true;
    }

    /** 缓存条目是否仍有效：所引用的 buffer/纹理底层都没被换过/销毁过 */
    isValid(): boolean {
        if (!this.isBufferValid())
            return false;
        for (let i = 0; i < this.texRefs.length; i++) {
            if (this.texRefs[i].tex.resourceVersion !== this.texRefs[i].ver)
                return false;
        }
        return true;
    }

}

/** A new group can replace the same key while a render element still holds the old group. */
class BindGroupMap extends Map<string, WebGPUBindGroup> {
    set(key: string, group: WebGPUBindGroup): this {
        const previous = this.get(key);
        if (previous && previous !== group)
            previous.invalidate();
        return super.set(key, group);
    }
}

export class WebGPUBindGroupCache {
    static emptyBindGroup: WebGPUBindGroup;

    private layoutCache: Map<string, WebGPUBindGroupLayoutInfo> = new Map();

    private bindGroupCache = new BindGroupMap();
    private _invalidGroupsPending: boolean = false;

    clearCache() {
        this._invalidGroupsPending = false;
        this.bindGroupCache.forEach(group => {
            if (group !== WebGPUBindGroupCache.emptyBindGroup)
                group.invalidate();
        });
        this.bindGroupCache.clear();
        this.layoutCache.clear();
        this._clearScratch();
    }

    releaseUnusedGroups(): void {
        this._invalidGroupsPending = false;
        this.bindGroupCache.forEach(this._removeInvalidGroup, this);
        this._clearScratch();
    }

    private _clearScratch(): void {
        _scratchTex.length = _scratchVer.length = 0;
        _scratchBufferVersion.length = _scratchBufferVersionValue.length = 0;
    }

    /** @internal Coalesce ShaderData destruction into one cleanup at frame end. */
    requestInvalidGroupsCleanup(): void {
        this._invalidGroupsPending = true;
    }

    /** @internal Preserve valid groups and layouts; idle frames do not scan the cache. */
    clearInvalidGroups(): void {
        if (!this._invalidGroupsPending)
            return;
        this._invalidGroupsPending = false;
        this.bindGroupCache.forEach(this._removeInvalidGroup, this);
    }

    private _removeInvalidGroup(group: WebGPUBindGroup, key: string): void {
        // Fallback bindings may still reference the original, already disposed texture wrapper.
        if (!group.isValid() || group.texRefs.some(ref => !ref.tex.resource)) {
            group.invalidate();
            this.bindGroupCache.delete(key);
        }
    }

    private getInfoCacheKey(commands: string[], shaderData: WebGPUShaderData, addition: Map<string, ShaderData>, additionalNames: string[], textureExitsMask: number) {
        let textureStates = 0;
        let textureExits = 0;

        let texOffset = 0;

        let cacheKey = commands?.join(",");

        const getInfoData = (mapName: string, data: WebGPUShaderData) => {
            let map = LayaGL.renderDeviceFactory.createGlobalUniformMap(mapName) as WebGPUCommandUniformMap;

            let dataState = data.textureStatesMap.get(mapName) || 0;
            textureStates = textureStates | (dataState << texOffset);

            textureExits = textureExits | (map._textureExits << texOffset);

            texOffset += map._textureCount;
        };

        commands.forEach(mapName => {
            getInfoData(mapName, shaderData);
        });

        for (const mapName of additionalNames) {
            getInfoData(mapName, addition.get(mapName) as WebGPUShaderData);
            cacheKey += `,${mapName}`;
        }

        textureExits &= textureExitsMask;

        textureStates &= textureExits;

        cacheKey = `${cacheKey}_${textureExits}_${textureStates}`;

        if (texOffset > 31) {
            console.warn("WebGPUBindGroupCache: texture bits exceed 32, this may cause issues with texture binding.");
        }

        return cacheKey;
    }

    // todo
    // cache bindgrouplayout
    getLayoutInfo(commands: string[], shaderData: WebGPUShaderData, addition: Map<string, ShaderData>, resources: WebGPUUniformPropertyBindingInfo[], textureExitsMask: number) {

        // 缓存键和绑定组布局共用同一排序，避免插入顺序不同导致纹理掩码的位序不一致。
        const additionalNames = addition ? Array.from(addition.keys()).sort() : empthArray;
        const cacheKey = this.getInfoCacheKey(commands, shaderData, addition, additionalNames, textureExitsMask);
        const cached = this.layoutCache.get(cacheKey);
        if (cached) return cached;

        let entries: GPUBindGroupLayoutEntry[] = [];
        let properties: number[] = [];
        let values: string[] = [];

        let bindIndex = 0;

        let textureStates = 0;
        let textureExits = 0;

        let bitOffset = 0;

        const func2 = (name: string, data: WebGPUShaderData) => {
            let map = LayaGL.renderDeviceFactory.createGlobalUniformMap(name) as WebGPUCommandUniformMap;

            resources.forEach(resource => {
                let propertyID = resource.propertyId;
                if (map.hasPtrID(propertyID)) {
                    let entry: GPUBindGroupLayoutEntry = {
                        binding: bindIndex++,
                        visibility: resource.visibility,
                    };
                    entries.push(entry);
                    properties.push(propertyID);
                    let value = data._data[propertyID];
                    values.push(name);

                    switch (resource.type) {
                        case WebGPUBindingInfoType.buffer:
                            entry.buffer = {
                                type: resource.buffer.type,
                                hasDynamicOffset: resource.buffer.hasDynamicOffset,
                                minBindingSize: resource.buffer.minBindingSize,
                            };
                            break;
                        case WebGPUBindingInfoType.texture:
                            entry.texture = {
                                viewDimension: resource.texture.viewDimension,
                                sampleType: resource.texture.sampleType,
                                multisampled: resource.texture.multisampled
                            };
                            if (value) {
                                let tex = (value as WebGPUInternalTex);
                                tex._getGPUTextureBindingLayout(entry.texture);
                            }
                            break;
                        case WebGPUBindingInfoType.sampler:
                            entry.sampler = {
                                type: resource.sampler.type,
                            };
                            if (value) {
                                let tex = (value as WebGPUInternalTex);
                                tex._getSampleBindingLayout(entry.sampler);
                            }
                            let textureBit = map._textureBits.get(propertyID) + bitOffset;
                            let posMask = 1 << textureBit;
                            textureExits |= posMask;
                            if (entry.sampler.type != "filtering") {
                                textureStates |= posMask;
                            }
                            break;
                        case WebGPUBindingInfoType.storageBuffer:
                            entry.buffer = {
                                type: resource.buffer.type,
                                hasDynamicOffset: resource.buffer.hasDynamicOffset,
                                minBindingSize: resource.buffer.minBindingSize,
                            };
                            break;
                        case WebGPUBindingInfoType.storageTexture:
                            entry.storageTexture = {
                                access: resource.storageTexture.access,
                                format: resource.storageTexture.format,
                                viewDimension: resource.storageTexture.viewDimension,
                            };
                            if (value) {
                                let tex = (value as WebGPUInternalTex);
                                tex._getStorageBindingLayout(entry.storageTexture);
                            }
                            break;
                        default:
                            break;
                    }
                }
            });

            bitOffset += map._textureCount;
        }

        commands?.forEach(mapName => {
            func2(mapName, shaderData);
        });

        for (const mapName of additionalNames) {
            func2(mapName, addition.get(mapName) as WebGPUShaderData);
        }

        let info = new WebGPUBindGroupLayoutInfo(entries, properties, values, textureStates, textureExits);

        this.layoutCache.set(cacheKey, info);
        return info;
    }

    private getBindGroupLayout(info: WebGPUBindGroupLayoutInfo) {

        let descriptor: GPUBindGroupLayoutDescriptor = {
            label: `Layout_${info.id}`,
            entries: info.entries,
        };

        const device = WebGPURenderEngine._instance.getDevice();
        let layout = device.createBindGroupLayout(descriptor);

        return layout;
    }

    getBindGroup(commands: string[], shaderData: WebGPUShaderData, addition: Map<string, ShaderData>, resource: WebGPUUniformPropertyBindingInfo[], textureExitsMask: number): WebGPUBindGroup {

        commands = commands || empthArray;

        let info = this.getLayoutInfo(commands, shaderData, addition, resource, textureExitsMask);
        if (!info.layout) {
            info.layout = this.getBindGroupLayout(info);
        }

        let layout = info.layout;

        let cacheKey = `L:${info.id}V:`;

        let entries: GPUBindGroupEntry[] = [];

        _scratchN = 0; //复位 texRefs 复用缓冲
        _scratchBufferN = 0;

        let tempTex: Map<number, WebGPUInternalTex> = new Map();

        info.entries.forEach((layoutEntry, index) => {
            let propertyID = info.properties[index];

            let blockName = info.values[index];
            let value: IWebGPUBindGroupBuffer | WebGPUInternalTex;
            if (commands.indexOf(blockName) >= 0) {
                value = shaderData._data[propertyID];
            }
            if (addition && addition.has(blockName)) {
                value = (addition.get(blockName) as WebGPUShaderData)._data[propertyID];
            }

            if (layoutEntry.buffer) {
                let buffer = value as IWebGPUBindGroupBuffer;

                cacheKey += `_${buffer.globalId}`;

                _scratchBufferVersion[_scratchBufferN] = buffer.bindGroupResourceVersion;
                _scratchBufferVersionValue[_scratchBufferN] = buffer.bindGroupResourceVersion.value;
                _scratchBufferN++;

                let entry = buffer.getBindGroupEntry(layoutEntry.binding);

                entries.push(entry);
            }
            else if (layoutEntry.texture) {
                const origTex = value as WebGPUInternalTex;
                let texture = origTex;

                //③ 纹理未绑定 / 底层已被销毁（resource 为空）→ 退化为默认白纹理，避免取空 view 崩溃
                if (!texture || !texture.resource) {
                    texture = getDefaultTexture(layoutEntry.texture);
                    tempTex.set(propertyID, texture);
                }
                let textureView = texture.getTextureView();

                cacheKey += `_${texture.globalId}`;

                //记录原始 wrapper 的版本（而非替换后的默认纹理），以便池化 wrapper 复活时能校验到（写入复用缓冲，不分配）
                if (origTex) { _scratchTex[_scratchN] = origTex; _scratchVer[_scratchN] = origTex.resourceVersion; _scratchN++; }

                let entry: GPUBindGroupEntry = {
                    binding: layoutEntry.binding,
                    resource: textureView,
                };

                entries.push(entry);
            }
            else if (layoutEntry.sampler) {
                let texture = value as WebGPUInternalTex;

                if (!texture) {
                    texture = tempTex.get(propertyID);
                }

                let sampler = texture.sampler;

                cacheKey += `_${sampler.globalId}`;

                let entry: GPUBindGroupEntry = {
                    binding: layoutEntry.binding,
                    resource: sampler.source,
                };

                entries.push(entry);
            }
            else if (layoutEntry.storageTexture) {
                let texture = value as WebGPUInternalTex;

                cacheKey += `_${texture.globalId}`;

                if (texture) { _scratchTex[_scratchN] = texture; _scratchVer[_scratchN] = texture.resourceVersion; _scratchN++; }

                let entry: GPUBindGroupEntry = {
                    binding: layoutEntry.binding,
                    resource: texture.getTextureView()
                };

                entries.push(entry);

            }

        });

        tempTex.clear();

        if (this.bindGroupCache.has(cacheKey)) {
            const cached = this.bindGroupCache.get(cacheKey);
            //命中后校验：所引用纹理的底层未更换/销毁才复用；失效则落到下面重建并用同一 key 覆盖（Map 不增长）
            if (cached.isValid())
                return cached;
        }

        let descriptor: GPUBindGroupDescriptor = {
            label: `${cacheKey}`,
            layout: layout,
            entries: entries,
        };

        const device = WebGPURenderEngine._instance.getDevice();
        let bindGroup: GPUBindGroup = device.createBindGroup(descriptor);

        let res = new WebGPUBindGroup(info);
        res.gpuRS = bindGroup;
        res.layout = layout;
        //仅在此处（重建）才把复用缓冲快照成数组，命中缓存的常见路径零分配
        const refs: { tex: WebGPUInternalTex, ver: number }[] = [];
        for (let i = 0; i < _scratchN; i++) refs.push({ tex: _scratchTex[i], ver: _scratchVer[i] });
        res.texRefs = refs;
        const bufferRefs: { token: WebGPUBufferResourceVersion, ver: number }[] = [];
        for (let i = 0; i < _scratchBufferN; i++) bufferRefs.push({ token: _scratchBufferVersion[i], ver: _scratchBufferVersionValue[i] });
        res.bufferRefs = bufferRefs;

        this.bindGroupCache.set(cacheKey, res);

        return res;
    }

    getBindGroupByNode(resource: WebGPUUniformPropertyBindingInfo[], node: WebBaseRenderNode, textureExitsMask: number): WebGPUBindGroup {
        let commands = node?._commonUniformMap;
        let shaderData = node?.shaderData as WebGPUShaderData;
        let addition = node?.additionShaderData;

        let bindGroup = this.getBindGroup(commands, shaderData, addition, resource, textureExitsMask);
        return bindGroup;
    }

}

function getDefaultTexture(layout: GPUTextureBindingLayout) {
    switch (layout.viewDimension) {
        case "1d":
            return null;
        case "2d":
            return Texture2D.whiteTexture ? Texture2D.whiteTexture._texture as WebGPUInternalTex : null;
        case "2d-array":
            return Texture2DArray.defaultTexture?._texture as WebGPUInternalTex;
        case "cube":
            return TextureCube.whiteTexture ? TextureCube.whiteTexture._texture as WebGPUInternalTex : null;
        case "cube-array":
        case "3d":
        default:
            return null;
    }

}
