import { IUniformLayout } from "../../../DriverDesign/RenderDevice/UniformBufferManager/IUniformLayout";
import { ShaderData } from "../../../DriverDesign/RenderDevice/ShaderData";
import { UniformBufferCluster } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferCluster";
import { WebGPUShaderData } from "../WebGPUShaderData";
import { WebGPUGlobal } from "../WebGPUStatis/WebGPUGlobal";
import { WebGPUSubUniformBuffer } from "./WebGPUSubUniformBuffer";

/**
 * WebGPU 后端大内存块:覆写块工厂,产出 WebGPUSubUniformBuffer(块即写入器)。
 */
export class WebGPUBufferCluster extends UniformBufferCluster {
    /** cluster 级稳定 id：共享动态偏移的 bindGroup 以此作为缓存 key（expand 后 cluster 对象不变，buffer 换新由 token 失效重建） */
    readonly bindGroupGlobalId: number = WebGPUGlobal.getId(this);

    protected _createBufferBlock(index: number, size: number, alignedSize: number, descriptor: IUniformLayout, owner: ShaderData): WebGPUSubUniformBuffer {
        return new WebGPUSubUniformBuffer(this, index, size, alignedSize, descriptor, owner as WebGPUShaderData);
    }
}
