import { LayaGL } from "../../../../layagl/LayaGL";
import { StatElement } from "../../../../layagl/StatisticsContext";
import { UniformBufferManager } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferManager";
import { WebGPURenderEngine } from "../WebGPURenderEngine";
import { WebGPUBufferCluster } from "./WebGPUBufferCluster";

/**
 * Uniform内存块管理
 */
export class WebGPUBufferManager extends UniformBufferManager {
    constructor(engine: WebGPURenderEngine, useBigBuffer: boolean) {
        super(useBigBuffer);
        engine.on("endFrame", this, this.endFrame);
        engine.on("startFrame", this, this.startFrame);
    }

    /** @internal 缓冲资源身份变化：epoch 自增之外，还置位 bindGroupCache 待清扫标记，帧末统一驱逐引用了已搬迁/释放块的失效条目 */
    _notifyBufferResourceChange() {
        super._notifyBufferResourceChange();
        WebGPURenderEngine._instance?.bindGroupCache?.requestInvalidGroupsCleanup();
    }

    protected _createBufferCluster(size: number, blockNum: number): WebGPUBufferCluster {
        return new WebGPUBufferCluster(size, blockNum, this);
    }

    /**
     * 销毁
     */
    destroy() {
        super.destroy();
        return false;
    }

    /**
     * 创建GPU内存对象
     * @param size 字节长度
     * @param name 名称
     */
    createGPUBuffer(size: number, name?: string) {
        return WebGPURenderEngine._instance.getDevice().createBuffer({
            label: name,
            size,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
    }

    /**
     * 将数据写入GPU内存
     * @param buffer GPU内存对象
     * @param data CPU数据对象
     * @param offset 数据在大内存中的偏移量（字节）
     * @param size 写入的数据长度（字节）
     */
    writeBuffer(buffer: any, data: ArrayBuffer, offset: number, size: number) {
        WebGPURenderEngine._instance.getDevice().queue.writeBuffer(buffer, offset, data, offset, size);
        LayaGL.statAgent.recordCTData(StatElement.CT_UBOBufferUploadCount, 1);
        LayaGL.statAgent.recordCTData(StatElement.CT_UBOBufferUploadMemory, size / 1048576);
        LayaGL.statAgent.recordCTData(StatElement.CT_BufferUploadCount, 1);
    }
}