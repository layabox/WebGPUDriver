import { BufferTargetType, BufferUsage } from "../../../RenderEngine/RenderEnum/BufferTargetType";
import { IndexFormat } from "../../../RenderEngine/RenderEnum/IndexFormat";
import { IGPUBuffer } from "../../DriverDesign/RenderDevice/ComputeShader/IComputeContext";
import { IIndexBuffer } from "../../DriverDesign/RenderDevice/IIndexBuffer";
import { WebGPUBuffer } from "./WebGPUBuffer";
import { WebGPUGlobal } from "./WebGPUStatis/WebGPUGlobal";

export class WebGPUIndexBuffer implements IIndexBuffer, IGPUBuffer {
    source: WebGPUBuffer;
    indexType: IndexFormat;
    indexCount: number;

    globalId: number = WebGPUGlobal.getId(this);
    objectName: string = 'WebGPUIndexBuffer';
    /**
     * 上传后保留的 CPU 副本（指向 setData/_setIndexData 传入的数据 buffer）。
     * @en CPU copy retained after upload. 默认不保留，避免 JS 堆长期持有与 GPU 副本等大的内存；
     * 仅当显式置 keepCPUData=true（如 GPU 合批需要 CPU 侧读回）时才赋值。
     */
    buffer: ArrayBuffer = null;
    bufferoffset: number = 0;
    /**
     * @zh 是否在上传后保留 CPU 副本。默认 false，不保留以节省内存。
     * @en Whether to retain the CPU copy after upload. Default false: do not retain, to save memory.
     */
    keepCPUData: boolean = false;
    constructor(targetType: BufferTargetType, bufferUsageType: BufferUsage) {
        let usage = GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
        this.source = new WebGPUBuffer(usage, 0);
    }

    getNativeBuffer() {
        return this.source;
    }

    _setIndexDataLength(length: number): void {
        this.source.setDataLength(length);
    }

    setData(buffer: ArrayBuffer, bufferOffset: number = 0, dataStartIndex: number = 0, dataCount: number = Number.MAX_SAFE_INTEGER) {
        const needSubData: boolean = dataStartIndex !== 0 || dataCount !== Number.MAX_SAFE_INTEGER;
        if (needSubData) {
            this.source.setDataEx(buffer, dataStartIndex, dataCount, bufferOffset);
        } else {
            this.source.setData(buffer, bufferOffset);
        }
        // 仅在显式要求时保留 CPU 副本，避免 WebGPU 后端长期持有与 GPU 副本等大的 JS 堆内存
        if (this.keepCPUData) {
            this.buffer = buffer;
            this.bufferoffset = dataStartIndex;
        }
    }

    _setIndexData(data: Uint8Array | Uint16Array | Uint32Array, bufferOffset: number): void {
        this.source.setData(data, bufferOffset);
        if (this.keepCPUData) {
            this.buffer = data.buffer as ArrayBuffer;
            this.bufferoffset = bufferOffset;
        }
    }

    /**
     * 释放保留的 CPU 副本（若有）。上传完成后不再需要 CPU 数据时调用，可立即释放 JS 堆内存。
     * @en Release the retained CPU copy (if any). Call after upload when the CPU data is no longer needed.
     */
    releaseCPUData(): void {
        this.buffer = null;
        this.bufferoffset = 0;
    }

    destroy(): void {
        this.source.release();
        this.releaseCPUData();
    }
}