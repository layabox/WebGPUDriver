/** Mutable version token that does not retain the owning buffer or ShaderData. */
export interface WebGPUBufferResourceVersion {
    value: number;
}

/** Buffer resource contract required by WebGPU BindGroup caching. */
export interface IWebGPUBindGroupBuffer {
    globalId: number;
    readonly bindGroupResourceVersion: WebGPUBufferResourceVersion;
    getBindGroupEntry(binding: number): GPUBindGroupEntry;
}
