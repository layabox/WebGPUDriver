import { IUniformLayout } from "../../../DriverDesign/RenderDevice/UniformBufferManager/IUniformLayout";
import { ShaderData } from "../../../DriverDesign/RenderDevice/ShaderData";
import { UniformBufferCluster } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferCluster";
import { WebGPUShaderData } from "../WebGPUShaderData";
import { WebGPUSubUniformBuffer } from "./WebGPUSubUniformBuffer";

/**
 * WebGPU 后端大内存块:覆写块工厂,产出 WebGPUSubUniformBuffer(块即写入器)。
 */
export class WebGPUBufferCluster extends UniformBufferCluster {
    /** @internal Whether the block is already registered for the next upload. */
    _isUploadBlockPending(index: number): boolean {
        return this._needUpload[index];
    }

    protected _createBufferBlock(index: number, size: number, alignedSize: number, descriptor: IUniformLayout, owner: ShaderData): WebGPUSubUniformBuffer {
        return new WebGPUSubUniformBuffer(this, index, size, alignedSize, descriptor, owner as WebGPUShaderData);
    }
}
