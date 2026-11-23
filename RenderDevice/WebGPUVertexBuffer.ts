import { BufferTargetType, BufferUsage } from "../../../RenderEngine/RenderEnum/BufferTargetType";
import { VertexDeclaration } from "../../../RenderEngine/VertexDeclaration";
import { VertexElementFormat } from "../../../renders/VertexElementFormat";
import { IGPUBuffer } from "../../DriverDesign/RenderDevice/ComputeShader/IComputeContext";
import { EDeviceBufferUsage } from "../../DriverDesign/RenderDevice/IDeviceBuffer";
import { IVertexBuffer } from "../../DriverDesign/RenderDevice/IVertexBuffer";
import { WebGPUDeviceBuffer } from "./compute/WebGPUStorageBuffer";
import { WebGPUBuffer } from "./WebGPUBuffer";
import { WebGPUVertexStepMode } from "./WebGPUBufferState";
import { WebGPUGlobal } from "./WebGPUStatis/WebGPUGlobal";

export class WebGPUVertexBuffer implements IVertexBuffer, IGPUBuffer {
    private static _bufferLayoutConterMap: Map<string, number> = new Map();
    private static _bufferLayoutIDConter: number = 0;

    private _vertexDeclaration: VertexDeclaration;

    source: WebGPUBuffer;
    globalId: number = WebGPUGlobal.getId(this);
    private _instanceBuffer: boolean = false;
    public get instanceBuffer(): boolean {
        return this._instanceBuffer;
    }
    public set instanceBuffer(value: boolean) {
        this._instanceBuffer = value;
        if (this._vertexDeclaration) {
            this._getCacheInfo();
        }
    }

    /**
     * 上传后保留的 CPU 副本（指向 setData 传入的 ArrayBuffer）。
     * @en CPU copy retained after upload (references the ArrayBuffer passed to setData).
     * 默认不保留：WebGPU 上传后不再需要 CPU 数据，保留会让 JS 堆长期持有与 GPU 副本等大的内存。
     * 仅当显式置 keepCPUData=true（如需要 CPU 侧读回/合批的缓冲）时才在 setData 中赋值。
     */
    buffer: ArrayBuffer = null;
    /**
     * @zh 是否在 setData 后保留 CPU 副本（buffer 字段）。默认 false，不保留以节省内存。
     * @en Whether to retain the CPU copy (buffer field) after setData. Default false: do not retain, to save memory.
     */
    keepCPUData: boolean = false;
    //绑定信息
    verteBufferLayout: GPUVertexBufferLayout;
    //缓存信息
    stateCacheKey: string = '';
    //缓存ID
    stateCacheID: number;

    private _webGPUDeviceBuffer: WebGPUDeviceBuffer;

    getStorageBuffer(): WebGPUDeviceBuffer {
        return this._webGPUDeviceBuffer;
    }


    constructor(targetType: BufferTargetType, bufferUsageType: BufferUsage) {
        let usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
        if (targetType & BufferTargetType.TRANSFORM_FEEDBACK_BUFFER) {
            let usage = EDeviceBufferUsage.VERTEX | EDeviceBufferUsage.COPY_DST | EDeviceBufferUsage.COPY_SRC;
            usage |= EDeviceBufferUsage.STORAGE;
            this._webGPUDeviceBuffer = new WebGPUDeviceBuffer(usage);
            this.source = this._webGPUDeviceBuffer._buffer;
        } else {
            this.source = new WebGPUBuffer(usage, 0);
        }

    }
    getNativeBuffer() {
        return this.source;
    }

    public get vertexDeclaration(): VertexDeclaration {
        return this._vertexDeclaration;
    }

    public set vertexDeclaration(value: VertexDeclaration) {
        this._vertexDeclaration = value;
        this._getCacheInfo();
    }

    private _getCacheInfo() {
        //记录GPUVertexBufferLayout
        this.stateCacheKey = this.instanceBuffer ? "instance" : "vertex";
        const vertexDec = this._vertexDeclaration
        const vertexAttribute: GPUVertexAttribute[] = new Array<GPUVertexAttribute>();
        for (let i in vertexDec._shaderValues) {
            const vertexState = vertexDec._shaderValues[i];
            const format = this._getvertexAttributeFormat(vertexState.elementString);
            vertexAttribute.push({
                format,
                offset: vertexState.elementOffset,
                shaderLocation: parseInt(i) as GPUIndex32
            });
            this.stateCacheKey += `{${i}_${format},${vertexState.elementOffset}},`
        }
        if (WebGPUVertexBuffer._bufferLayoutConterMap.has(this.stateCacheKey)) {
            this.stateCacheID = WebGPUVertexBuffer._bufferLayoutConterMap.get(this.stateCacheKey);
        } else {
            this.stateCacheID = WebGPUVertexBuffer._bufferLayoutIDConter;
            WebGPUVertexBuffer._bufferLayoutConterMap.set(this.stateCacheKey, this.stateCacheID);
            WebGPUVertexBuffer._bufferLayoutIDConter++;
        }
        this.verteBufferLayout = {
            arrayStride: vertexDec.vertexStride,
            stepMode: this.instanceBuffer ? WebGPUVertexStepMode.instance : WebGPUVertexStepMode.vertex,
            attributes: vertexAttribute
        };
    }

    private _getvertexAttributeFormat(elementFormat: string): GPUVertexFormat {
        switch (elementFormat) {
            case VertexElementFormat.Single:
                return "float32";
            case VertexElementFormat.Vector2:
                return "float32x2";
            case VertexElementFormat.Vector3:
                return "float32x3";
            case VertexElementFormat.Vector4:
                return "float32x4";
            case VertexElementFormat.Color:
                return "float32x4";
            case VertexElementFormat.Byte4:
                return "uint8x4";
            case VertexElementFormat.Byte2:
                return "uint8x2";
            case VertexElementFormat.Short2:
                return "float16x2";
            case VertexElementFormat.Short4:
                return "float16x4";
            case VertexElementFormat.NormalizedShort2:
                return "unorm16x2";
            case VertexElementFormat.NormalizedShort4:
                return "unorm16x4";
            case VertexElementFormat.NorByte4:
                return "unorm8x4";
            default:
                throw 'no cache has vertex mode';
        }
    }

    setData(buffer: ArrayBuffer, bufferOffset: number = 0, dataStartIndex: number = 0, dataCount: number = Number.MAX_SAFE_INTEGER): void {
        const needSubData: boolean = dataStartIndex !== 0 || dataCount !== Number.MAX_SAFE_INTEGER;
        if (needSubData) {
            this.source.setDataEx(buffer, dataStartIndex, dataCount, bufferOffset);
        } else {
            this.source.setData(buffer, bufferOffset);
        }
        // 仅在显式要求时保留 CPU 副本，避免 WebGPU 后端长期持有与 GPU 副本等大的 JS 堆内存
        if (this.keepCPUData)
            this.buffer = buffer;
    }

    /**
     * 释放保留的 CPU 副本（若有）。上传完成后不再需要 CPU 数据时调用，可立即释放 JS 堆内存。
     * @en Release the retained CPU copy (if any). Call after upload when the CPU data is no longer needed.
     */
    releaseCPUData(): void {
        this.buffer = null;
    }

    setDataLength(byteLength: number): void {
        if (this._webGPUDeviceBuffer) {
            this._webGPUDeviceBuffer.setDataLength(byteLength);
        } else {
            this.source.setDataLength(byteLength);
        }

    }

    destroy(): void {
        if (this._webGPUDeviceBuffer) {
            this._webGPUDeviceBuffer.destroy();
        } else {
            this.source.release();
        }
        this.releaseCPUData();

        // todo remove cache
        this._vertexDeclaration = null;
    }
}