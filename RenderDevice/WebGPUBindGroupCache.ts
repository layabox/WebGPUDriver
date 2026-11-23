import { Stat } from "../../../utils/Stat";
import { LayaGL } from "../../../layagl/LayaGL";
import { Texture2D } from "../../../resource/Texture2D";
import { TextureCube } from "../../../resource/TextureCube";
import { Texture2DArray } from "../../../resource/Texture2DArray";
import { ShaderData } from "../../DriverDesign/RenderDevice/ShaderData";
import { WebBaseRenderNode } from "../../RenderModuleData/WebModuleData/3D/WebBaseRenderNode";
import { WebGPUBindGroupHelper, WebGPUBindingInfoType, WebGPUUniformPropertyBindingInfo } from "./WebGPUBindGroupHelper";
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

    /** 与 entries 平行：该 buffer 绑定是否为共享动态偏移（key 用 cluster id，entry offset 归零） */
    bufferShared: boolean[];

    textureStates: number;

    textureExits: number;

    layout: GPUBindGroupLayout;

    constructor(entries: GPUBindGroupLayoutEntry[], properties: number[], values: string[], bufferShared: boolean[], textureStates: number, textureExits: number) {
        this.id = WebGPUBindGroupLayoutInfo._idCounter++;
        this.entries = entries;
        this.properties = properties;
        this.values = values;
        this.bufferShared = bufferShared;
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

    /** 该条目在 bindGroupCache 中的 key，供 releaseGroup O(1) 驱逐 */
    cacheKey: string = null;

    /** 最近一次被 getBindGroup 命中/创建的帧号，供未使用扫描兜底驱逐 */
    lastUsedFrame: number = 0;

    private _validatedBufferEpoch: number;

    constructor(info: WebGPUBindGroupLayoutInfo) {
        this.info = info;
        this._validatedBufferEpoch = WebGPURenderEngine._instance.gpuBufferMgr.bufferResourceChangeEpoch;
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

export class WebGPUBindGroupCache {
    static emptyBindGroup: WebGPUBindGroup;

    private layoutCache: Map<string, WebGPUBindGroupLayoutInfo> = new Map();

    private bindGroupCache: Map<string, WebGPUBindGroup> = new Map();

    /** 有脏条目待清理：由资源销毁方置位，帧末统一清扫一次，避免每次销毁都全量扫描 */
    private _invalidGroupsPending: boolean = false;

    clearCache() {
        this._invalidGroupsPending = false;
        this.bindGroupCache.clear();
        this.layoutCache.clear();
    }

    /** @internal 标记缓存中存在可能已失效的条目（O(1)，可被同帧多次调用合并） */
    requestInvalidGroupsCleanup(): void {
        this._invalidGroupsPending = true;
    }

    /**
     * 主动驱逐某个缓存条目（如渲染元素销毁时释放其 node/mat bindGroup）：O(1)。
     * 仅当缓存中该 key 仍是此对象时删除，避免误删同 key 重建出的新条目。
     */
    releaseGroup(group: WebGPUBindGroup): void {
        if (!group || group === WebGPUBindGroupCache.emptyBindGroup || !group.cacheKey)
            return;
        if (this.bindGroupCache.get(group.cacheKey) === group)
            this.bindGroupCache.delete(group.cacheKey);
        // 布局可能因此变成孤儿，延迟到帧末统一清理
        this.requestInvalidGroupsCleanup();
    }

    /** fillDynamicOffsets 用的复用缓冲：调用方拿到返回值后应立即把它传给 setBindGroupByDataOffaset */
    static readonly dynamicOffsetsScratch: Uint32Array = new Uint32Array(16);

    /**
     * 为共享动态偏移的 bindGroup 按绑定顺序填充各 buffer 的 dynamic offset，返回数量（0 表示该组无动态绑定）。
     * 块解析逻辑与 getBindGroup 一致：commands 里的块查 shaderData，其余查 addition。
     */
    fillDynamicOffsets(group: WebGPUBindGroup, commands: string[], shaderData: WebGPUShaderData, addition: Map<string, ShaderData>): number {
        const info = group?.info;
        if (!info || !info.bufferShared)
            return 0;
        const out = WebGPUBindGroupCache.dynamicOffsetsScratch;
        let n = 0;
        info.bufferShared.forEach((shared, i) => {
            if (!shared)
                return;
            const blockName = info.values[i];
            const prop = info.properties[i];
            let buf: IWebGPUBindGroupBuffer;
            if (commands && commands.indexOf(blockName) >= 0)
                buf = shaderData?._data[prop] as IWebGPUBindGroupBuffer;
            if (!buf && addition && addition.has(blockName))
                buf = (addition.get(blockName) as WebGPUShaderData)?._data[prop] as IWebGPUBindGroupBuffer;
            out[n++] = buf?.bindGroupDynamicOffset ?? 0;
        });
        return n;
    }

    /** 未使用兜底：超过该帧数未被命中的条目在节流扫描时驱逐（防御永久有效但已无用的条目） */
    unusedFrameThreshold: number = 600;
    /** 未使用扫描间隔（帧），避免空闲帧也全量遍历 */
    sweepIntervalFrames: number = 120;
    /**
     * bindGroupCache 条目数上限：超出时在扫描中按 LRU（lastUsedFrame 最旧优先）驱逐，
     * 防止材质/纹理组合很多的长驻场景里缓存无限增长。<=0 表示不受限。
     * @en Max bindGroupCache entries; excess entries are evicted LRU-first during sweeps. <=0 disables the bound.
     */
    maxBindGroupEntries: number = 4096;

    /**
     * @internal 清扫失效条目：引用的纹理/缓冲底层已被更换或销毁的缓存 bindGroup 就此驱逐，
     * 仅剩的 JS 引用一并释放，底层 GPUBindGroup 交由 WebGPU 实现回收。
     * 保留 layoutCache（布局可复用）；无待清扫标记且未到扫描间隔的空闲帧不遍历缓存。
     * 另以节流方式兜底驱逐长期未被命中的条目，并按 maxBindGroupEntries 做 LRU 上限清理。
     */
    clearInvalidGroups(): void {
        const frame = Stat.loopCount;
        const sweepInvalid = this._invalidGroupsPending;
        this._invalidGroupsPending = false;
        const sweepUnused = (frame % this.sweepIntervalFrames) === 0;
        if (!sweepInvalid && !sweepUnused)
            return;
        this.bindGroupCache.forEach((group, key) => {
            if (sweepInvalid && !group.isValid()) {
                this.bindGroupCache.delete(key);
                return;
            }
            if (sweepUnused && frame - group.lastUsedFrame > this.unusedFrameThreshold)
                this.bindGroupCache.delete(key);
        });
        if (sweepInvalid || sweepUnused) {
            this._trimToMaxEntries();
            this._removeOrphanedLayoutInfos();
        }
    }

    /** 超出 maxBindGroupEntries 时按最久未使用（lastUsedFrame 最小）驱逐，收回 JS 侧对 GPUBindGroup 的引用 */
    private _trimToMaxEntries(): void {
        const max = this.maxBindGroupEntries;
        if (max <= 0 || this.bindGroupCache.size <= max)
            return;
        const entries: WebGPUBindGroup[] = [];
        this.bindGroupCache.forEach(group => entries.push(group));
        entries.sort((a, b) => a.lastUsedFrame - b.lastUsedFrame);
        const removeCount = this.bindGroupCache.size - max;
        for (let i = 0; i < removeCount; i++)
            this.bindGroupCache.delete(entries[i].cacheKey);
    }

    /**
     * 驱逐不再被任何存活 bindGroup 引用的布局信息：其 GPUBindGroupLayout 此时只可能被
     * pipeline layout 在 GPU 层持有，JS 侧一旦无引用即可被 GC。仍在使用的布局保持不动。
     */
    private _removeOrphanedLayoutInfos(): void {
        if (this.layoutCache.size === 0)
            return;
        const usedIds = new Set<number>();
        this.bindGroupCache.forEach(group => {
            if (group.info)
                usedIds.add(group.info.id);
        });
        this.layoutCache.forEach((info, key) => {
            if (!usedIds.has(info.id))
                this.layoutCache.delete(key);
        });
    }

    private getInfoCacheKey(commands: string[], shaderData: WebGPUShaderData, addition: Map<string, ShaderData>, textureExitsMask: number) {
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

        if (addition) {
            addition.forEach((data: ShaderData, mapName: string) => {
                getInfoData(mapName, data as WebGPUShaderData);
                cacheKey += `,${mapName}`;
            });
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

        const cacheKey = this.getInfoCacheKey(commands, shaderData, addition, textureExitsMask);
        if (this.layoutCache.has(cacheKey)) {
            return this.layoutCache.get(cacheKey);
        }

        let entries: GPUBindGroupLayoutEntry[] = [];
        let properties: number[] = [];
        let values: string[] = [];
        let bufferShared: boolean[] = [];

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
                    bufferShared.push(resource.type === WebGPUBindingInfoType.buffer && !!resource.buffer?.hasDynamicOffset && WebGPUBindGroupHelper.isSharedDynamicUniformBlock(resource.name));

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

        if (addition) {
            Array.from(addition.keys()).sort().forEach((mapName: string) => {
                func2(mapName, addition.get(mapName) as WebGPUShaderData);
            });
        }

        let info = new WebGPUBindGroupLayoutInfo(entries, properties, values, bufferShared, textureStates, textureExits);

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
                //共享动态偏移：key 用 cluster 级稳定 id、entry offset 归零（draw 时传 dynamic offset），
                //一个 layout×cluster×纹理 组合只占一个缓存条目，不再随精灵数增长
                const shared = info.bufferShared[index];

                cacheKey += `_${shared ? (buffer.bindGroupKeyGlobalId ?? buffer.globalId) : buffer.globalId}`;

                _scratchBufferVersion[_scratchBufferN] = buffer.bindGroupResourceVersion;
                _scratchBufferVersionValue[_scratchBufferN] = buffer.bindGroupResourceVersion.value;
                _scratchBufferN++;

                let entry = (shared && buffer.getDynamicBindGroupEntry) ? buffer.getDynamicBindGroupEntry(layoutEntry.binding) : buffer.getBindGroupEntry(layoutEntry.binding);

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
            if (cached.isValid()) {
                cached.lastUsedFrame = Stat.loopCount;
                return cached;
            }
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
        res.cacheKey = cacheKey;
        res.lastUsedFrame = Stat.loopCount;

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
