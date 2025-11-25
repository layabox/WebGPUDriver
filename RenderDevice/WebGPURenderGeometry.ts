import { threadId } from "worker_threads";
import { LayaGL } from "../../../layagl/LayaGL";
import { StatElement } from "../../../layagl/StatisticsContext";
import { Vector2 } from "../../../maths/Vector2";
import { DrawType } from "../../../RenderEngine/RenderEnum/DrawType";
import { IndexFormat } from "../../../RenderEngine/RenderEnum/IndexFormat";
import { MeshTopology } from "../../../RenderEngine/RenderEnum/RenderPologyMode";
import { FastSinglelist, SingletonList } from "../../../utils/SingletonList";
import { IRenderGeometryElement } from "../../DriverDesign/RenderDevice/IRenderGeometryElement";
import { WebGPUDeviceBuffer } from "./compute/WebGPUStorageBuffer";
import { WebGPUBufferState } from "./WebGPUBufferState";
import { IGPURenderEncoder } from "./WebGPURenderCommandEncoder";

export enum WebGPUPrimitiveTopology {
    point_list = "point-list",
    line_list = "line-list",
    line_strip = "line-strip",
    triangle_list = "triangle-list",
    triangle_strip = "triangle-strip"
}

interface WebGPUDrawArrayInfo {
    start?: number;
    count?: number;
}

interface WebGPUDrawElementInfo {
    elementStart?: number;
    elementCount?: number;
}

interface WebGPUDrawIndirectInfo {
    buffer: WebGPUDeviceBuffer;
    offset: number;
}

export class WebGPURenderGeometry implements IRenderGeometryElement {
    private static _geometryConterMap: Map<string, number> = new Map();
    private static _geometryIDConter: number = 0;

    private static _idCounter: number = 0;

    _id: number = ++WebGPURenderGeometry._idCounter;


    private _indexFormat: IndexFormat;


    private _mode: MeshTopology;


    private _instanceCount: number;


    _bufferState: WebGPUBufferState;

    /**@internal WebGPUDrawArrayInfo array  1 start 2 count*/
    _drawArrayInfo: SingletonList<number>;

    /**@internal  WebGPUDrawElementInfo array 1 elementStart 2 elementStart 2 elementCount*/
    _drawElementInfo: SingletonList<number>;

    /**@internal */
    _drawElementInfo0: boolean = false;    //单个_drawElementInfo的优化

    /**@internal */
    _drawIndirectInfo: WebGPUDrawIndirectInfo[];

    private _drawType: DrawType;
    set drawType(v: DrawType) {
        this._drawType = v;
        switch (v) {
            case DrawType.DrawArray:
            case DrawType.DrawArrayInstance:
                (!this._drawArrayInfo) && (this._drawArrayInfo = new FastSinglelist());
                break;
            case DrawType.DrawElement:
            case DrawType.DrawElementInstance:
                (!this._drawElementInfo) && (this._drawElementInfo = new FastSinglelist());
                break;
        }
    }

    get drawType() {
        return this._drawType;
    }

    gpuIndexFormat: GPUIndexFormat = 'uint16';

    gpuIndexByte: number = 2;

    //缓存信息
    stateCacheKey: string = '';
    //缓存ID
    private stateCacheID: number;
    private _cacheBufferStateID: number;//防止bufferState改动后，geometrycacheID错误

    isNeedReCreateCacheInfo() {
        return !(this.bufferState.stateCacheID == this._cacheBufferStateID);
    }

    getStateCacheID() {
        if (this.isNeedReCreateCacheInfo())
            this._getCacheInfo();
        return this.stateCacheID;
    }

    get instanceCount(): number {
        return this._instanceCount;
    }
    set instanceCount(value: number) {
        this._instanceCount = value;
    }

    get mode(): MeshTopology {
        return this._mode;
    }
    set mode(value: MeshTopology) {
        this._mode = value;
        this._getCacheInfo();
    }

    public get bufferState(): WebGPUBufferState {
        return this._bufferState;
    }
    public set bufferState(value: WebGPUBufferState) {
        this._bufferState = value;
        this._getCacheInfo();
    }

    get indexFormat(): IndexFormat {
        return this._indexFormat;
    }
    set indexFormat(value: IndexFormat) {
        this._indexFormat = value;
        this.gpuIndexFormat = (value === IndexFormat.UInt16) ? 'uint16' : 'uint32';
        this.gpuIndexByte = (value === IndexFormat.UInt16) ? 2 : 4;
    }

    /**@internal */
    constructor(mode: MeshTopology, drawType: DrawType) {
        this.mode = mode;
        this.drawType = drawType;
        this.indexFormat = IndexFormat.UInt16;
        this._instanceCount = 1;
        this.drawParams = new FastSinglelist();
    }
    drawParams: FastSinglelist<number>;

    private _getCacheInfo(): void {

        // 构建缓存键
        this.stateCacheKey = '';

        // 添加模式信息到缓存键
        this.stateCacheKey += `mode_${this._mode}_`;

        // 添加缓冲状态信息到缓存键
        if (this._bufferState) {
            this.stateCacheKey += `bufferState_${this._bufferState.stateCacheID}`;
            this._cacheBufferStateID = this._bufferState.stateCacheID;
        }

        // 检查是否已存在相同配置的几何体
        if (WebGPURenderGeometry._geometryConterMap.has(this.stateCacheKey)) {
            // 如果存在，使用已有的ID
            this.stateCacheID = WebGPURenderGeometry._geometryConterMap.get(this.stateCacheKey);
        } else {
            // 如果不存在，创建新ID并存储
            this.stateCacheID = WebGPURenderGeometry._geometryIDConter;
            WebGPURenderGeometry._geometryConterMap.set(this.stateCacheKey, this.stateCacheID);
            WebGPURenderGeometry._geometryIDConter++;
        }
    }

    getDrawDataParams(out: FastSinglelist<number>): void {
        out && this.drawParams.cloneTo(out);
        out.length = 0;
        if (this.drawType == DrawType.DrawArray || this.drawType == DrawType.DrawArrayInstance) {
            this._drawArrayInfo.cloneTo(out);
        } else {
            this._drawElementInfo.cloneTo(out);
        }
    }

    setDrawArrayParams(first: number, count: number): void {
        this._drawArrayInfo.add(first);
        this._drawArrayInfo.add(count);
        this.drawParams.add(first);
        this.drawParams.add(count);
    }

    setDrawElemenParams(count: number, offset: number): void {

        this._drawElementInfo.add(offset);
        this._drawElementInfo.add(count)
        this._drawElementInfo0 = (this._drawElementInfo.length == 2);
        this.drawParams.add(offset);
        this.drawParams.add(count);
    }

    setInstanceRenderOffset(offset: number, instanceCount: number) {

        //TODO
    }

    setIndirectDrawBuffer(buffer: WebGPUDeviceBuffer, offset: number): void {
        (!this._drawIndirectInfo) && (this._drawIndirectInfo = []);
        let buf = buffer;
        this._drawIndirectInfo.push({
            buffer: buf,
            offset: offset
        }
        )
    }

    clearRenderParams(): void {
        this._drawElementInfo && (this._drawElementInfo.length = 0);
        this._drawElementInfo0 = null;
        this._drawArrayInfo && (this._drawArrayInfo.length = 0);
        this._drawIndirectInfo && (this._drawIndirectInfo.length = 0);
        this.drawParams.length = 0;
    }

    cloneTo(obj: WebGPURenderGeometry) {
        obj.mode = this.mode;
        obj.drawType = this.drawType;
        obj.indexFormat = this.indexFormat;
        obj.instanceCount = this.instanceCount;
        this._drawArrayInfo?.cloneTo(obj._drawArrayInfo);
        this._drawElementInfo?.cloneTo(obj._drawElementInfo);
        obj._drawElementInfo0 = this._drawElementInfo0;
        obj._drawIndirectInfo = this._drawIndirectInfo?.slice();
        this.drawParams.elements = obj.drawParams.elements.slice();
        this.drawParams.length = obj.drawParams.length;
    }


    applyToEncoder(encoder: IGPURenderEncoder) {
        const bufferState = this.bufferState;
        const drawType = this.drawType;

        const indexBuffer = bufferState._bindedIndexBuffer;

        let indexByte = 2; //index的字节数

        let vb0 = bufferState.vb0;
        let enc = encoder;
        if (vb0) {
            let vb = vb0.source;
            enc.setVertexBuffer(0, vb._source, 0, vb._size)
        } else {
            const vertexBuffers = bufferState._vertexBuffers;
            let vbCnt = vertexBuffers.length;
            for (let i = 0; i < vbCnt; i++) {
                let vb = vertexBuffers[i].source;
                enc.setVertexBuffer(i, vb._source, 0, vb._size)
            }
        }
        if (indexBuffer) {
            indexByte = this.gpuIndexByte;
            enc.setIndexBuffer(indexBuffer.source._source, this.gpuIndexFormat, 0, indexBuffer.source._size);
        }

        //绘制的三角形数量
        let triangles = 0;
        let drawCount = 0;
        //根据不同的数据类型绘制
        let count = 0, start = 0;
        switch (drawType) {
            case DrawType.DrawArray:
                {
                    let _drawArrayInfo = this._drawArrayInfo.elements;
                    for (let i = 0; i < this._drawArrayInfo.length; i += 2) {
                        count = _drawArrayInfo[i + 1];
                        start = _drawArrayInfo[i];
                        triangles += count - 2;
                        enc.draw(count, 1, start, 0);
                    }
                    drawCount = this._drawArrayInfo.length / 2;
                }
                break;
            case DrawType.DrawElement:
                {
                    let info0 = this._drawElementInfo0;
                    if (info0) {
                        count = this._drawElementInfo.elements[1];
                        enc.drawIndexed(count, 1, this._drawElementInfo.elements[0] / indexByte, 0);
                        triangles += count / 3;
                        drawCount = 1;
                    } else {
                        let element = this._drawElementInfo.elements;
                        for (let i = 0; i < this._drawElementInfo.length; i += 2) {

                            count = element[i + 1];
                            enc.drawIndexed(count, 1, element[i] / indexByte, 0);
                            triangles += count / 3;
                        }
                        drawCount = this._drawElementInfo.length / 2;
                    }
                }
                break;
            case DrawType.DrawArrayInstance:
                {
                    let _drawArrayInfo = this._drawArrayInfo.elements;
                    const instanceCount = this.instanceCount;
                    for (let i = 0; i < this._drawArrayInfo.length; i += 2) {
                        count = _drawArrayInfo[i + 1];
                        start = _drawArrayInfo[i];
                        triangles += (count - 2) * instanceCount;
                        enc.draw(count, instanceCount, start, 0);
                    }
                    LayaGL.statAgent.recordCTData(StatElement.CT_Instancing_DrawCall, _drawArrayInfo.length);
                    drawCount = this._drawArrayInfo.length / 2;
                }
                break;
            case DrawType.DrawElementInstance:
                {
                    let element = this._drawElementInfo.elements;
                    const instanceCount = this.instanceCount;

                    for (let i = 0; i < this._drawElementInfo.length; i += 2) {
                        count = element[i + 1];
                        start = element[i];
                        triangles += count / 3 * instanceCount;
                        enc.drawIndexed(count, instanceCount, start / indexByte, 0);
                    }
                    drawCount = this._drawElementInfo.length / 2;
                    LayaGL.statAgent.recordCTData(StatElement.CT_Instancing_DrawCall, drawCount);
                }
                break;
            case DrawType.DrawArrayIndirect:
                {
                    let _drawIndirectInfo = this._drawIndirectInfo;
                    for (let i = _drawIndirectInfo.length - 1; i > -1; i--) {
                        enc.drawIndirect(_drawIndirectInfo[i].buffer.getNativeBuffer()._source, _drawIndirectInfo[i].offset);
                    }
                    LayaGL.statAgent.recordCTData(StatElement.CT_IndirectDrawCall, _drawIndirectInfo.length);
                    drawCount = _drawIndirectInfo.length;
                }
                break;
            case DrawType.DrawElementIndirect:
                {
                    let _drawIndirectInfo = this._drawIndirectInfo;
                    for (let i = _drawIndirectInfo.length - 1; i > -1; i--) {
                        enc.drawIndexedIndirect(_drawIndirectInfo[i].buffer.getNativeBuffer()._source, _drawIndirectInfo[i].offset);
                    }
                    LayaGL.statAgent.recordCTData(StatElement.CT_IndirectDrawCall, _drawIndirectInfo.length);
                    drawCount = _drawIndirectInfo.length;
                }
                break;
        }
        LayaGL.statAgent.recordCTData(StatElement.CT_Triangle, triangles);
        LayaGL.statAgent.recordCTData(StatElement.CT_DrawCall, drawCount);
        return triangles;
    }

    destroy(): void {
        delete this.drawParams;
    }
}