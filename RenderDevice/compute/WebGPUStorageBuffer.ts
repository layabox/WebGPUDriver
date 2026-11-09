import { LayaGL } from '../../../../layagl/LayaGL';
import { StatElement } from '../../../../layagl/StatisticsContext';
import { IGPUBuffer } from '../../../DriverDesign/RenderDevice/ComputeShader/IComputeContext';
import { EDeviceBufferUsage, IDeviceBuffer } from '../../../DriverDesign/RenderDevice/IDeviceBuffer';
import { WebGPUBuffer } from '../WebGPUBuffer';
import { IWebGPUBindGroupBuffer, WebGPUBufferResourceVersion } from '../WebGPUBindGroupBuffer';
import { WebGPURenderEngine } from '../WebGPURenderEngine';
import { WebGPUShaderData } from '../WebGPUShaderData';
import { WebGPUGlobal } from '../WebGPUStatis/WebGPUGlobal';
import { WebGPUVertexBuffer } from '../WebGPUVertexBuffer';

export interface IDeviceBufferCacheData {
    gpudata: WebGPUShaderData;
    propertyID: number;
}

export class WebGPUDeviceBuffer implements IDeviceBuffer, IGPUBuffer, IWebGPUBindGroupBuffer {
    _buffer: WebGPUBuffer;
    private _GPUBindGroupEntry: GPUBindGroupEntry;
    private _cacheShaderData: Map<WebGPUShaderData, Set<number>> = new Map();
    _destroyed: boolean = false;

    objectName: string = "WebGPUDeviceBuffer";

    globalId: number = WebGPUGlobal.getId(this);

    /** Mutable token used by cached BindGroups when the native GPUBuffer changes. */
    readonly bindGroupResourceVersion: WebGPUBufferResourceVersion = { value: 0 };

    constructor(type: EDeviceBufferUsage, usages: number = 0) {
        let usage = 0;
        usage |= (type & EDeviceBufferUsage.MAP_READ) ? GPUBufferUsage.MAP_READ : 0;
        usage |= (type & EDeviceBufferUsage.MAP_WRITE) ? GPUBufferUsage.MAP_WRITE : 0;
        usage |= (type & EDeviceBufferUsage.COPY_SRC) ? GPUBufferUsage.COPY_SRC : 0;
        usage |= (type & EDeviceBufferUsage.COPY_DST) ? GPUBufferUsage.COPY_DST : 0;
        usage |= (type & EDeviceBufferUsage.STORAGE) ? GPUBufferUsage.STORAGE : 0;
        usage |= (type & EDeviceBufferUsage.INDIRECT) ? GPUBufferUsage.INDIRECT : 0;
        usage |= (type & EDeviceBufferUsage.VERTEX) ? GPUBufferUsage.VERTEX : 0;
        this._buffer = new WebGPUBuffer(usage);

        LayaGL.statAgent.recordCountData(StatElement.C_DeviceBuffer, 1);
    }

    private _reSetBindGroupEntry() {
        this._GPUBindGroupEntry = {
            binding: 0,//后续自己改
            resource: {
                buffer: this._buffer._source,
                offset: 0,
                size: this._buffer._size,
            }
        }
    }

    private _notifyBindGroupResourceChange() {
        this.globalId = WebGPUGlobal.getId(this);
        this.bindGroupResourceVersion.value++;
        WebGPURenderEngine._instance.gpuBufferMgr._notifyBufferResourceChange();
    }

    _addCacheShaderData(shaderData: WebGPUShaderData, propertyID: number) {
        if (this._destroyed) throw new Error("Cannot bind a destroyed WebGPUDeviceBuffer.");
        let properties = this._cacheShaderData.get(shaderData);
        if (!properties) {
            properties = new Set();
            this._cacheShaderData.set(shaderData, properties);
        }
        properties.add(propertyID);
    }

    _removeCacheShaderData(shaderData: WebGPUShaderData, propertyID: number) {
        const properties = this._cacheShaderData.get(shaderData);
        if (!properties) return;
        properties.delete(propertyID);
        if (properties.size === 0) this._cacheShaderData.delete(shaderData);
    }

    getNativeBuffer(): WebGPUBuffer {
        return this._buffer;
    }

    getBindGroupEntry(binding: number) {
        this._GPUBindGroupEntry.binding = binding;
        return this._GPUBindGroupEntry;
    }

    setData(buffer: ArrayBuffer | ArrayBufferView, bufferOffset: number, dataStartIndex: number, dataCount: number): void {
        const needSubData: boolean = dataStartIndex !== 0 || dataCount !== Number.MAX_SAFE_INTEGER;
        if (needSubData) {
            this._buffer.setDataEx(buffer, dataStartIndex, dataCount, bufferOffset);
        } else {
            this._buffer.setData(buffer, bufferOffset);
        }
    }

    setDataLength(byteLength: number): void {
        const hadBindGroupEntry = !!this._GPUBindGroupEntry;
        const oldSource = this._buffer._source;
        const oldSize = this._buffer._size;
        this._buffer.setDataLength(byteLength);
        if (oldSize != this._buffer._size)
            LayaGL.statAgent.recordMemoryData(StatElement.M_DeviceBuffer, this._buffer._size - oldSize);

        if (oldSource !== this._buffer._source) {
            this._reSetBindGroupEntry();
            if (hadBindGroupEntry)
                this._notifyBindGroupResourceChange();
        }

    }

    copyToBuffer(buffer: WebGPUVertexBuffer | WebGPUDeviceBuffer, sourceOffset: number, destoffset: number, bytelength: number): void {
        const device = WebGPURenderEngine._instance.getDevice();
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(
            this._buffer._source,
            sourceOffset,
            (buffer as IGPUBuffer).getNativeBuffer()._source,
            destoffset,
            bytelength
        );
        device.queue.submit([encoder.finish()]);
    }

    copyToTexture(): void {
        // 实现复制到纹理的逻辑
    }

    readData(dest: ArrayBuffer, destOffset: number, srcOffset: number, byteLength: number): Promise<void> {
        return this._buffer.readDataFromBuffer(dest, destOffset, srcOffset, byteLength);

    }

    destroy(): void {
        if (this._destroyed) return;
        this._destroyed = true;
        if (this._GPUBindGroupEntry)
            this._notifyBindGroupResourceChange();
        this._GPUBindGroupEntry = null;
        if (this._buffer) {
            if (this._buffer._size > 0)
                LayaGL.statAgent.recordMemoryData(StatElement.M_DeviceBuffer, -this._buffer._size);
            this._buffer.release();
            this._buffer = null;
            LayaGL.statAgent.recordCountData(StatElement.C_DeviceBuffer, -1);
        }
        // Detach the registry before callbacks, which can unbind other slots
        // or reenter destroy. A buffer may occupy multiple properties per data.
        const bindings = this._cacheShaderData;
        this._cacheShaderData = new Map();
        for (const [data, properties] of bindings)
            for (const property of properties)
                if (data.getData()[property] === this) data.setDeviceBuffer(property, null);
        bindings.clear();
    }
}
