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
    buffer: ArrayBuffer;
    bufferoffset: number = 0;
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
            this.buffer = buffer;
        } else {
            this.source.setData(buffer, bufferOffset);
            this.buffer = buffer;
        }
        this.bufferoffset = dataStartIndex;
    }

    _setIndexData(data: Uint8Array | Uint16Array | Uint32Array, bufferOffset: number): void {
        this.source.setData(data, bufferOffset);
        this.buffer = data.buffer as ArrayBuffer;
        this.bufferoffset = bufferOffset;
    }

    destroy(): void {
        this.source.release();
    }
}