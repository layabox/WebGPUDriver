/** Mutable version token that does not retain the owning buffer or ShaderData. */
export interface WebGPUBufferResourceVersion {
    value: number;
}

/** Buffer resource contract required by WebGPU BindGroup caching. */
export interface IWebGPUBindGroupBuffer {
    globalId: number;
    readonly bindGroupResourceVersion: WebGPUBufferResourceVersion;
    getBindGroupEntry(binding: number): GPUBindGroupEntry;
    /** 共享动态偏移绑定下的稳定 key id（cluster 级 globalId），缺省回退到 globalId */
    readonly bindGroupKeyGlobalId?: number;
    /** 共享动态偏移条目：offset 归零，块偏移在 draw 时以 dynamic offset 传入；缺省回退 getBindGroupEntry */
    getDynamicBindGroupEntry?(binding: number): GPUBindGroupEntry;
    /** draw 时作为 dynamic offset 的块偏移（cluster 内偏移），缺省 0 */
    readonly bindGroupDynamicOffset?: number;
}
