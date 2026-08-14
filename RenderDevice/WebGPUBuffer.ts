import { LayaGL } from "../../../layagl/LayaGL";
import { StatElement } from "../../../layagl/StatisticsContext";
import { roundUp } from "../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferManager";
import { WebGPURenderEngine } from "./WebGPURenderEngine";

export class WebGPUBuffer {
    _source: GPUBuffer;
    _usage: GPUBufferUsageFlags;
    /** Logical byte length requested by the engine. */
    _byteLength: number = 0;
    /** Physical GPU allocation size, rounded up to WebGPU's 4-byte copy alignment. */
    _size: number = 0;

    private _isCreate: boolean = false;
    private _mappedAtCreation = false;

    private _statistics_M_Buffer: StatElement;
    private _statistics_RC_Buffer: StatElement;
    private _statistics_BufferUpload: StatElement;
    private _isIndirectDraw: boolean;
    private _isStorageBuffer: boolean;

    globalId: number;

    constructor(usage: GPUBufferUsageFlags, byteSize: number = 0, mappedAtCreation: boolean = false) {
        this._byteLength = byteSize;
        this._size = roundUp(byteSize, 4);
        this._usage = usage;
        this._mappedAtCreation = mappedAtCreation;
        if (usage & GPUBufferUsage.STORAGE) {
            this._isStorageBuffer = true;
        }

        if (usage & GPUBufferUsage.INDIRECT) {
            this._isIndirectDraw = true;
        }
        if (usage & GPUBufferUsage.INDEX) {
            this._statistics_M_Buffer = StatElement.M_IndexBuffer;
            this._statistics_RC_Buffer = StatElement.C_IndexBuffer;
            this._statistics_BufferUpload = StatElement.CT_GeometryBufferUploadCount;
        } else if (usage & GPUBufferUsage.UNIFORM) {
            this._statistics_M_Buffer = StatElement.M_UBOBuffer;
            this._statistics_RC_Buffer = StatElement.C_UBOBuffer;
            this._statistics_BufferUpload = StatElement.CT_UBOBufferUploadCount;
        } else if (usage & GPUBufferUsage.VERTEX) {
            this._statistics_M_Buffer = StatElement.M_VertexBuffer;
            this._statistics_RC_Buffer = StatElement.C_VertexBuffer;
            this._statistics_BufferUpload = StatElement.CT_GeometryBufferUploadCount;
        }
        if (this._size > 0)
            this._create();

    }

    private _memorychange(bytelength: number) {
        LayaGL.statAgent.recordMemoryData(StatElement.M_GPUMemory, bytelength);
        LayaGL.statAgent.recordMemoryData(StatElement.M_GPUBuffer, bytelength);
        if (this._statistics_M_Buffer != null)
            LayaGL.statAgent.recordMemoryData(this._statistics_M_Buffer, bytelength);
    }

    /**
     * @param length 
     */
    setDataLength(length: number): void {
        const size = roundUp(length, 4);
        if (!this._isCreate || this._size != size) {
            this._releaseResource();
            this._size = size;
            this._create();
        }
        this._byteLength = length;
    }

    private _create() {
        this._source = WebGPURenderEngine._instance.getDevice().createBuffer({
            size: this._size,
            usage: this._usage,
            mappedAtCreation: this._mappedAtCreation
        });
        this._isCreate = true;
        this._memorychange(this._size);
        LayaGL.statAgent.recordCountData(StatElement.C_GPUBuffer, 1);
        if (this._statistics_RC_Buffer != null)
            LayaGL.statAgent.recordCountData(this._statistics_RC_Buffer, 1);
    }

    private _getByteView(srcData: ArrayBuffer | ArrayBufferView, srcOffset: number, byteLength: number): Uint8Array {
        const sourceSize = srcData.byteLength;
        if (srcOffset < 0 ||
            byteLength < 0 ||
            srcOffset > sourceSize ||
            byteLength > sourceSize - srcOffset) {
            throw new Error("WebGPUBuffer: source range exceeds the data length.");
        }

        if (ArrayBuffer.isView(srcData)) {
            return new Uint8Array(srcData.buffer, srcData.byteOffset + srcOffset, byteLength);
        }
        return new Uint8Array(srcData, srcOffset, byteLength);
    }

    private _writeData(srcData: ArrayBuffer | ArrayBufferView, srcOffset: number, byteLength: number, dstOffset: number): number {
        const writeBytes = this._getByteView(srcData, srcOffset, byteLength);

        if (dstOffset < 0 ||
            dstOffset > this._byteLength ||
            byteLength > this._byteLength - dstOffset) {
            throw new Error("WebGPUBuffer: destination range exceeds the buffer length.");
        }
        if (dstOffset % 4 !== 0) {
            throw new Error("WebGPUBuffer: destination offset must be a multiple of 4 bytes.");
        }

        if (byteLength === 0) {
            return 0;
        }

        const remainder = byteLength % 4;
        if (remainder === 0) {
            if (this._mappedAtCreation) {
                // getMappedRange offsets must be 8-byte aligned. Use the full mapping and
                // apply the byte offset to the view instead.
                new Uint8Array(this._source.getMappedRange()).set(writeBytes, dstOffset);
                this._mappedAtCreation = false;
                this._source.unmap();
            } else {
                // Uint8Array makes dataOffset and size unambiguously byte-based.
                WebGPURenderEngine._instance.getDevice().queue.writeBuffer(this._source, dstOffset, writeBytes, 0, byteLength);
            }
            return byteLength;
        }

        if (dstOffset + byteLength !== this._byteLength) {
            throw new Error("WebGPUBuffer: write size must be a multiple of 4 bytes except at the buffer end.");
        }

        const writeSize = byteLength + 4 - remainder;
        if (this._mappedAtCreation) {
            const mappedBytes = new Uint8Array(this._source.getMappedRange());
            mappedBytes.set(writeBytes, dstOffset);
            mappedBytes.fill(0, dstOffset + byteLength, dstOffset + writeSize);
            this._mappedAtCreation = false;
            this._source.unmap();
            return writeSize;
        }

        const queue = WebGPURenderEngine._instance.getDevice().queue;
        const alignedPrefixLength = byteLength - remainder;
        if (alignedPrefixLength > 0) {
            queue.writeBuffer(this._source, dstOffset, writeBytes, 0, alignedPrefixLength);
        }

        const tail = new Uint8Array(4);
        tail.set(writeBytes.subarray(alignedPrefixLength));
        queue.writeBuffer(this._source, dstOffset + alignedPrefixLength, tail, 0, tail.byteLength);

        return writeSize;
    }

    setData(srcData: ArrayBuffer | ArrayBufferView, dstOffset: number = 0) {
        const size = this._writeData(srcData, 0, srcData.byteLength, dstOffset);
        LayaGL.statAgent.recordCTData(StatElement.CT_BufferUploadCount, 1);
        LayaGL.statAgent.recordCTData(this._statistics_BufferUpload, 1);
        if (this._statistics_BufferUpload == StatElement.CT_UBOBufferUploadCount) {
            LayaGL.statAgent.recordCTData(StatElement.CT_UBOBufferUploadMemory, size / 1048576);
        }
    }

    setDataEx(srcData: ArrayBuffer | ArrayBufferView, srcOffset: number, byteLength: number, dstOffset: number = 0) {
        this._writeData(srcData, srcOffset, byteLength, dstOffset);
        LayaGL.statAgent.recordCTData(StatElement.CT_BufferUploadCount, 1);
        LayaGL.statAgent.recordCTData(this._statistics_BufferUpload, 1);
    }

    private copyArrayBuffer(source: ArrayBuffer, destination: ArrayBuffer,
        sourceOffset = 0, destOffset = 0, length?: number): void {
        const sourceView = new Uint8Array(source, sourceOffset);
        const destView = new Uint8Array(destination, destOffset);

        // 如果length未指定，则复制尽可能多的数据（考虑源和目标的大小限制）

        // 使用 TypedArray.set 方法进行拷贝
        destView.set(sourceView.subarray(0, length), 0);
    }

    readDataFromBuffer(dest: ArrayBuffer, destOffset: number, srcOffset: number, byteLength: number): Promise<void> {

        return new Promise((resolve, reject) => {
            //映射 GPUBuffer 以供读取
            this._source.mapAsync(GPUMapMode.READ)
                .then(() => {
                    //成功映射后获取 ArrayBuffer
                    const arrayBuffer = this._source.getMappedRange(srcOffset, byteLength);
                    this.copyArrayBuffer(arrayBuffer, dest, 0, destOffset, byteLength);
                    this._source.unmap();
                    //返回读取的数据
                    resolve();
                })
                .catch(error => { //处理映射失败的情况
                    this._source.unmap(); //确保即使出错也取消映射
                    reject(error);
                });
        });
    }

    async readFromBuffer(buffer: GPUBuffer, offset: number, byteLength: number) {
        await buffer.mapAsync(GPUMapMode.READ);
        const arrayBuffer = buffer.getMappedRange(offset, byteLength);
        const data = new Float32Array(arrayBuffer).slice(byteLength / 4);  // size / 4 because Float32Array elements are 4 bytes.
        buffer.unmap();
        return data;
    }

    async writeFromBuffer(srcBuffer: ArrayBuffer, srcOffset: number, byteLength: number, dstOffset: number) {
        await this._source.mapAsync(GPUMapMode.WRITE);
        const arrayBuffer = this._source.getMappedRange(dstOffset, byteLength);
        const data = new Float32Array(arrayBuffer);
        data.set(new Float32Array(srcBuffer, srcOffset, byteLength / 4));
        this._source.unmap();
    }

    private _releaseResource() {
        if (this._source) {
            this._source.destroy();
            this._source = null;
            this._memorychange(-this._size);
            this._byteLength = 0;
            this._size = 0;
            this._isCreate = false;
            LayaGL.statAgent.recordCountData(StatElement.C_GPUBuffer, -1);
            if (this._statistics_RC_Buffer != null)
                LayaGL.statAgent.recordCountData(this._statistics_RC_Buffer, -1);
        }
    }

    release() {
        this._releaseResource();
    }
}
