import { UniformBufferWriter } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferWriter";

/**
 * WebGPU 侧 UBO 的调用方类型:池化块(WebGPUSubUniformBuffer)与独立 buffer(WebGPUUniformBuffer)的公共面。
 * extends UniformBufferWriter 自动带上 descriptor / needUpload / 所有 setXxx。
 */
export interface IWebGPUUniformBuffer extends UniformBufferWriter {
    globalId: number;
    uniformName: string;
    getBindGroupEntry(binding: number): GPUBindGroupEntry;
    upload(): void;
    destroy(): void;
}
