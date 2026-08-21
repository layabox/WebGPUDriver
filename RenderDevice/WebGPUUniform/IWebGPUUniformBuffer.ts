import { UniformBufferWriter } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferWriter";
import { IWebGPUBindGroupBuffer } from "../WebGPUBindGroupBuffer";

export type { WebGPUBufferResourceVersion } from "../WebGPUBindGroupBuffer";

/**
 * WebGPU 侧 UBO 的调用方类型:池化块(WebGPUSubUniformBuffer)与独立 buffer(WebGPUUniformBuffer)的公共面。
 * extends UniformBufferWriter 自动带上 descriptor / needUpload / 所有 setXxx。
 */
export interface IWebGPUUniformBuffer extends UniformBufferWriter, IWebGPUBindGroupBuffer {
    uniformName: string;
    upload(): void;
    destroy(): void;
}
