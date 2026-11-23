import { Stat } from "../../../utils/Stat";
import { WebGPUComputeShaderInstance } from "./compute/WebGPUComputeShaderInstance";
import { WebGPUBindGroup } from "./WebGPUBindGroupCache";
import { WebGPUInternalRT } from "./WebGPUInternalRT";
import { WebGPURenderEngine } from "./WebGPURenderEngine";
import { IRenderPipelineInfo, WebGPUPrimitiveState } from "./WebGPURenderPipelineHelper";
import { WebGPUShaderInstance } from "./WebGPUShaderInstance";

class WebGPUPipelineLayout {

    private static _idCounter: number = 0;

    readonly id: number;

    layout: GPUPipelineLayout;

    constructor(layout: GPUPipelineLayout) {
        this.id = WebGPUPipelineLayout._idCounter++;
        this.layout = layout;
    }
}


export class WebGPUPipelineCache {

    private pipelineLayoutCache: Map<string, WebGPUPipelineLayout> = new Map();

    private pipelineCache: Map<string, GPURenderPipeline> = new Map();

    private computePipelineCache: Map<string, GPUComputePipeline> = new Map();

    // 与三个 cache 平行的最近使用帧号，供节流扫描做 LRU 驱逐
    private _layoutLastUsed: Map<string, number> = new Map();
    private _pipelineLastUsed: Map<string, number> = new Map();
    private _computeLastUsed: Map<string, number> = new Map();

    /** 超过该帧数未被命中的条目在节流扫描时驱逐 */
    unusedFrameThreshold: number = 600;
    /** 扫描间隔（帧），避免空闲帧全量遍历 */
    sweepIntervalFrames: number = 120;
    /** 每个 cache 的条目数上限，超出时按 LRU 驱逐；<=0 不受限 */
    maxEntriesPerCache: number = 2048;

    clearCache() {
        this.pipelineCache.clear();
        this.computePipelineCache.clear();
        this.pipelineLayoutCache.clear();
        this._pipelineLastUsed.clear();
        this._computeLastUsed.clear();
        this._layoutLastUsed.clear();
    }

    /**
     * 帧末节流清扫：驱逐长期未用条目并按 LRU 上限收缩，避免管线/布局缓存无限增长。
     * 由 WebGPURenderEngine.endFrame 驱动。
     */
    sweep(): void {
        const frame = Stat.loopCount;
        if ((frame % this.sweepIntervalFrames) !== 0)
            return;
        this._sweepMap(this.pipelineLayoutCache, this._layoutLastUsed, frame);
        this._sweepMap(this.pipelineCache, this._pipelineLastUsed, frame);
        this._sweepMap(this.computePipelineCache, this._computeLastUsed, frame);
    }

    private _sweepMap<T>(cache: Map<string, T>, lastUsed: Map<string, number>, frame: number): void {
        const threshold = this.unusedFrameThreshold;
        cache.forEach((_v, key) => {
            if (frame - (lastUsed.get(key) ?? 0) > threshold)
                cache.delete(key);
        });
        const max = this.maxEntriesPerCache;
        if (max > 0 && cache.size > max) {
            const entries: [string, number][] = [];
            lastUsed.forEach((f, key) => { if (cache.has(key)) entries.push([key, f]); });
            entries.sort((a, b) => a[1] - b[1]);
            const removeCount = cache.size - max;
            for (let i = 0; i < removeCount; i++)
                cache.delete(entries[i][0]);
        }
        // 同步清理 lastUsed，避免与 cache 不一致地膨胀
        lastUsed.forEach((_f, key) => { if (!cache.has(key)) lastUsed.delete(key); });
    }

    private getPipelineLayoutCacheKey(bindGroups: Map<number, WebGPUBindGroup>) {
        // 对键进行排序以确保一致性
        const sortedKeys = Array.from(bindGroups.keys()).sort((a, b) => a - b);

        // 创建包含所有绑定组信息的字符串
        let key = '';
        for (const bindingIndex of sortedKeys) {
            const bindGroup = bindGroups.get(bindingIndex);
            // 使用绑定索引和绑定组的ID（或布局哈希）
            key += `${bindingIndex}:${bindGroup.info.id}_`;
        }

        return key;
    }

    getPipelinelayout(bindGroups: Map<number, WebGPUBindGroup>): WebGPUPipelineLayout {

        const cacheKey = this.getPipelineLayoutCacheKey(bindGroups);
        if (this.pipelineLayoutCache.has(cacheKey)) {
            this._layoutLastUsed.set(cacheKey, Stat.loopCount);
            return this.pipelineLayoutCache.get(cacheKey);
        }

        let bindGroupLayouts: GPUBindGroupLayout[] = [];

        bindGroups.forEach((bindGroup, index) => {
            bindGroupLayouts[index] = bindGroup.layout;
        });

        let descriptor: GPUPipelineLayoutDescriptor = {
            label: "pipelineLayout",
            bindGroupLayouts: bindGroupLayouts
        };

        const device = WebGPURenderEngine._instance.getDevice();
        let pipelineLayout = device.createPipelineLayout(descriptor);

        let layout = new WebGPUPipelineLayout(pipelineLayout);

        this.pipelineLayoutCache.set(cacheKey, layout);
        this._layoutLastUsed.set(cacheKey, Stat.loopCount);

        return layout;
    }

    getPipeline(bindGroups: Map<number, WebGPUBindGroup>, info: IRenderPipelineInfo, shaderInstance: WebGPUShaderInstance, renderTarget: WebGPUInternalRT): GPURenderPipeline {
        if (renderTarget.destroyed)
            throw new Error("Cannot create or reuse a pipeline for a destroyed WebGPU render target.");
        const device = WebGPURenderEngine._instance.getDevice();

        let layout = this.getPipelinelayout(bindGroups);

        // 生成描述性键
        const descKey = `${info.geometry.getStateCacheID()}_${info.blendState.key}_${info.depthStencilState?.id || 0}_${info.cullMode}_${info.frontFace}_${shaderInstance._id}_${layout.id}_${renderTarget.stateCacheID}`;
        if (this.pipelineCache.has(descKey)) {
            this._pipelineLastUsed.set(descKey, Stat.loopCount);
            return this.pipelineCache.get(descKey);
        }

        renderTarget._renderPassDescriptor.colorAttachments;

        const primitive = WebGPUPrimitiveState.getGPUPrimitiveState(info.geometry.mode, info.frontFace, info.cullMode);

        const blendState = info.blendState.state;
        const depthState = info.depthStencilState?.state;
        const primitiveState = primitive.state;
        const vertexState = info.geometry.bufferState.vertexState;

        let descriptor: GPURenderPipelineDescriptor = {
            label: descKey,
            layout: layout.layout,
            vertex: {
                buffers: vertexState,
                module: shaderInstance.vertexModule,
                entryPoint: "main"
            },
            primitive: primitiveState,
            depthStencil: null,
            multisample: {
                count: renderTarget._samples
            },
            fragment: {
                module: shaderInstance.fragmentModule,
                entryPoint: "main",
                targets: [], // todo
            }
        };

        descriptor.vertex.buffers = vertexState;
        const textureNum = renderTarget._textures.length;
        if (renderTarget._textures[0]._webGPUFormat === 'depth16unorm'
            || renderTarget._textures[0]._webGPUFormat === 'depth24plus-stencil8'
            || renderTarget._textures[0]._webGPUFormat === 'depth32float') {
            renderTarget._colorStates.length = 0;
            // renderTarget._colorStates[0] = {
            //     format: renderTarget._depthTexture._webGPUFormat,
            //     writeMask: GPUColorWrite.ALL,
            // };
            // blendState && (renderTarget._colorStates[0].blend = blendState);
        } else {
            renderTarget._colorStates.length = textureNum;
            for (let i = 0; i < textureNum; i++) {
                const texture = renderTarget._textures[i];
                if (!texture) {
                    renderTarget._colorStates[i] = null;
                    continue;
                }
                const state = renderTarget._colorStates[i] || (renderTarget._colorStates[i] = {
                    format: texture._webGPUFormat,
                    writeMask: GPUColorWrite.ALL,
                });
                state.format = texture._webGPUFormat;
                delete state.blend;
                if (blendState) state.blend = blendState;
            }
        }
        descriptor.fragment.targets = renderTarget._colorStates;
        descriptor.primitive = primitiveState;
        if (renderTarget._textures[0]._webGPUFormat === 'depth16unorm'
            || renderTarget._textures[0]._webGPUFormat === 'depth24plus-stencil8'
            || renderTarget._textures[0]._webGPUFormat === 'depth32float') {
            descriptor.depthStencil = {
                format: renderTarget._textures[0]._webGPUFormat,
                depthWriteEnabled: true,
                depthCompare: 'less',
            };
        } else {
            if (depthState)
                descriptor.depthStencil = depthState;
            else delete descriptor.depthStencil;
        }
        descriptor.layout = layout.layout;
        descriptor.multisample.count = renderTarget._samples;

        let pipeline = device.createRenderPipeline(descriptor);
        this.pipelineCache.set(descKey, pipeline);
        this._pipelineLastUsed.set(descKey, Stat.loopCount);

        return pipeline;
    }

    getComputePipeline(bindGroups: Map<number, WebGPUBindGroup>, shaderInstance: WebGPUComputeShaderInstance, kernal: string): GPUComputePipeline {
        const device = WebGPURenderEngine._instance.getDevice();

        let layout = this.getPipelinelayout(bindGroups);

        // 生成描述性键
        const descKey = `${shaderInstance._id}_${layout.id}_${kernal}`;
        if (this.computePipelineCache.has(descKey)) {
            this._computeLastUsed.set(descKey, Stat.loopCount);
            return this.computePipelineCache.get(descKey);
        }

        let descriptor: GPUComputePipelineDescriptor = shaderInstance.getPipelineDescriptor(kernal);
        descriptor.layout = layout.layout;


        let pipeline = device.createComputePipeline(descriptor);
        this.computePipelineCache.set(descKey, pipeline);
        this._computeLastUsed.set(descKey, Stat.loopCount);
        return pipeline;
    }

}
