import { StatElement } from "../../../layagl/StatisticsContext";
import { DrawType } from "../../../RenderEngine/RenderEnum/DrawType";
import { WebGPUBindGroup } from "./WebGPUBindGroupCache";
import { WebGPUBuffer } from "./WebGPUBuffer";
import { WebGPURenderEngine } from "./WebGPURenderEngine";
import { WebGPURenderGeometry } from "./WebGPURenderGeometry";
import { WebGPUVertexBuffer } from "./WebGPUVertexBuffer";
import { WebGPUInternalRT } from "./WebGPUInternalRT";
import { WebGPUTextureContext } from "./WebGPUTextureContext";

export interface IGPURenderEncoder extends GPUObjectBase,
    GPUCommandsMixin,
    GPUDebugCommandsMixin,
    GPUBindingCommandsMixin,
    GPURenderCommandsMixin {

}

class BindGroupBindingInfo {
    private _bindGroup: WebGPUBindGroup;
    public get bindGroup(): WebGPUBindGroup {
        if (this.active) {
            return this._bindGroup;
        }
        else {
            return null;
        }
    }

    private _dynamicOffsetsData: Uint32Array;

    public get dynamicOffsetsData(): Uint32Array {
        return this._dynamicOffsetsData;
    }

    private _active: boolean = true;
    public get active(): boolean {
        return this._active;
    }

    private hasDynamicOffsets: boolean = false;

    constructor(bindGroup: WebGPUBindGroup, dynamicOffsetsData: Uint32Array, dynamicOffsetsDataStart: GPUSize64, dynamicOffsetsDataLength: GPUSize32) {
        this.update(bindGroup, dynamicOffsetsData, dynamicOffsetsDataStart, dynamicOffsetsDataLength);
    }

    update(bindGroup: WebGPUBindGroup, dynamicOffsetsData: Uint32Array, dynamicOffsetsDataStart: GPUSize64, dynamicOffsetsDataLength: GPUSize32) {
        this._active = true;

        this._bindGroup = bindGroup;

        if (dynamicOffsetsData) {
            this.hasDynamicOffsets = true;

            if (dynamicOffsetsDataStart === undefined) dynamicOffsetsDataStart = 0;
            if (dynamicOffsetsDataLength === undefined) dynamicOffsetsDataLength = dynamicOffsetsData.length - dynamicOffsetsDataStart;

            if (this._dynamicOffsetsData) {
                if (this._dynamicOffsetsData.byteLength >= dynamicOffsetsDataLength * Uint32Array.BYTES_PER_ELEMENT) {
                    this._dynamicOffsetsData = new Uint32Array(this._dynamicOffsetsData.buffer, 0, dynamicOffsetsDataLength);
                }
                else {
                    this._dynamicOffsetsData = new Uint32Array(dynamicOffsetsDataLength);
                }
            }
            else {
                this._dynamicOffsetsData = new Uint32Array(dynamicOffsetsDataLength);
            }

            for (let i = 0; i < dynamicOffsetsDataLength; i++) {
                this._dynamicOffsetsData[i] = dynamicOffsetsData[i + dynamicOffsetsDataStart];
            }

        }
        else {
            this.hasDynamicOffsets = false;
        }

    }

    equal(bindGroup: WebGPUBindGroup, dynamicOffsetsData?: Uint32Array, dynamicOffsetsDataStart?: number, dynamicOffsetsDataLength?: number): boolean {
        if (this.bindGroup !== bindGroup) return false;
        if (dynamicOffsetsData && this.dynamicOffsetsData && this.hasDynamicOffsets) {
            if (dynamicOffsetsDataStart === undefined) dynamicOffsetsDataStart = 0;
            if (dynamicOffsetsDataLength === undefined) dynamicOffsetsDataLength = dynamicOffsetsData.length;
            for (let i = 0; i < dynamicOffsetsDataLength; i++) {
                if (this.dynamicOffsetsData[i + dynamicOffsetsDataStart] !== dynamicOffsetsData[i]) return false;
            }
        } else if (dynamicOffsetsData || this.hasDynamicOffsets) {
            return false;
        }

        return true;
    }

    clear() {
        this._active = false;
        this._bindGroup = null;
        this.hasDynamicOffsets = false;
    }

    destroy() {
        this.clear();
        this._dynamicOffsetsData = null;
    }
};

export abstract class WebGPURenderEncoder {

    readonly isBundle: boolean = false;

    encoder: IGPURenderEncoder;

    protected currentBindGroups: Map<number, BindGroupBindingInfo> = new Map();

    protected currentPipeline: GPURenderPipeline = null;

    protected currentBindVertexBuffer: WebGPUBuffer[] = [];

    protected currentBindIndexBuffer: GPUBuffer;

    constructor(isBundle: boolean = false) {
        this.isBundle = isBundle;
    }

    /**
    * 设置渲染管线
    * @param pipeline 
    */
    setPipeline(pipeline: GPURenderPipeline) {
        if (this.currentPipeline && this.currentPipeline === pipeline) {
            return; //如果管线相同，则不需要重新设置
        }

        this.encoder.setPipeline(pipeline);
        this.currentPipeline = pipeline;
    }

    setVertexBuffer(slot: number, buffer: WebGPUBuffer) {
        if (this.currentBindVertexBuffer[slot] != buffer) {
            this.encoder.setVertexBuffer(slot, buffer._source, 0, buffer._size);
            this.currentBindVertexBuffer[slot] = buffer;
        }

    }

    setIndexBuffer(buffer: WebGPUBuffer, indexFormat: GPUIndexFormat) {
        if (this.currentBindIndexBuffer != buffer._source) {
            this.encoder.setIndexBuffer(buffer._source, indexFormat, 0, buffer._size);
            this.currentBindIndexBuffer = buffer._source;
        }
    }

    setVertexBufferWithOffset(slot: number, buffer: WebGPUBuffer, offset: number, size: number) {

    }

    /**
    * 设置绑定组
    * @param index 
    * @param bindGroup
    */
    setBindGroup(index: GPUIndex32, bindGroup: WebGPUBindGroup) {

        if (this.currentBindGroups.has(index)) {
            const bindGroupInfo = this.currentBindGroups.get(index);
            if (bindGroupInfo.equal(bindGroup)) {
                return; //如果绑定组相同，则不需要重新设置
            }
        }

        this.encoder.setBindGroup(index, bindGroup.gpuRS);

        if (this.currentBindGroups.has(index)) {
            let info = this.currentBindGroups.get(index);
            info.update(bindGroup, null, null, null);
        }
        else {
            let info = new BindGroupBindingInfo(bindGroup, null, null, null);
            this.currentBindGroups.set(index, info);
        }

    }

    setBindGroupByDataOffaset(index: GPUIndex32, bindGroup: WebGPUBindGroup, dynamicOffsetsData: Uint32Array, dynamicOffsetsDataStart: GPUSize64, dynamicOffsetsDataLength: GPUSize32) {

        if (this.currentBindGroups.has(index)) {
            const bindGroupInfo = this.currentBindGroups.get(index);
            if (bindGroupInfo.equal(bindGroup, dynamicOffsetsData, dynamicOffsetsDataStart, dynamicOffsetsDataLength)) {
                return; //如果绑定组和动态偏移数据相同，则不需要重新设置
            }
        }

        this.encoder.setBindGroup(index, bindGroup.gpuRS, dynamicOffsetsData, dynamicOffsetsDataStart, dynamicOffsetsDataLength);


        if (this.currentBindGroups.has(index)) {
            let info = this.currentBindGroups.get(index);
            info.update(bindGroup, dynamicOffsetsData, dynamicOffsetsDataStart, dynamicOffsetsDataLength);

        }
        else {
            this.currentBindGroups.set(index, new BindGroupBindingInfo(bindGroup, dynamicOffsetsData, dynamicOffsetsDataStart, dynamicOffsetsDataLength));
        }


    }

    applyGeometry(geometry: WebGPURenderGeometry) {
        let triangles1 = geometry.applyToEncoder(this as any)
        return triangles1;
    }

    applyGeometryIndex(geometry: WebGPURenderGeometry, index: number) {

        //解构geometry中的属性，减少代码重复
        const { bufferState, indexFormat, drawType, instanceCount, _drawArrayInfo, _drawElementInfo, _drawIndirectInfo } = geometry;
        const { _vertexBuffers: vertexBuffers, _bindedIndexBuffer: indexBuffer } = bufferState;

        let indexByte = 2; //index的字节数

        vertexBuffers.forEach((vb, i) => this.setVertexBuffer(i, vb.source));
        if (indexBuffer) {
            indexByte = geometry.gpuIndexByte;
            // this.encoder.setIndexBuffer(indexBuffer.source._source, geometry.gpuIndexFormat, 0, indexBuffer.source._size);
            this.setIndexBuffer(indexBuffer.source, geometry.gpuIndexFormat);
        }

        //绘制的三角形数量
        let triangles = 0;

        //根据不同的数据类型绘制
        let count = 0, start = 0;
        switch (drawType) {
            case DrawType.DrawArray:
                {
                    let info = _drawArrayInfo.elements;
                    count = info[index * 2 + 1];
                    start = info[index * 2];
                    triangles += count - 2;
                    this.encoder.draw(count, 1, start, 0);
                    break;
                }
            case DrawType.DrawElement:
                {
                    let info = _drawElementInfo.elements;
                    count = info[index * 2 + 1];
                    start = info[index * 2];
                    triangles += count / 3;
                    this.encoder.drawIndexed(count, 1, start / indexByte, 0);
                    break;
                }
            case DrawType.DrawArrayInstance:
                {
                    let info = _drawArrayInfo.elements;
                    count = info[index * 2 + 1];
                    start = info[index * 2];
                    triangles += (count - 2) * instanceCount;
                    this.encoder.draw(count, instanceCount, start, 0);
                    break;
                }
            case DrawType.DrawElementInstance:
                {
                    let info = _drawElementInfo.elements;
                    count = info[index * 2 + 1];
                    start = info[index * 2];
                    triangles += count / 3 * instanceCount;
                    this.encoder.drawIndexed(count, instanceCount, start / indexByte, 0);

                    break;
                }
            case DrawType.DrawArrayIndirect:
                {
                    let info = _drawIndirectInfo[index];
                    this.encoder.drawIndirect(info.buffer.getNativeBuffer()._source, info.offset);

                    break;
                }
            case DrawType.DrawElementIndirect:
                {
                    let info = _drawIndirectInfo[index];
                    this.encoder.drawIndexedIndirect(info.buffer.getNativeBuffer()._source, info.offset);

                    break;
                }
        }

        return triangles;
    }

    protected onFinish() {
        for (let bindGroupInfo of this.currentBindGroups.values()) {
            bindGroupInfo.clear();
        }
        this.currentPipeline = null;
        for (var i = 0; i < this.currentBindVertexBuffer.length; i++) {
            this.currentBindVertexBuffer[i] = null;
        }
        this.currentBindIndexBuffer = null;
    }

    abstract finish(lable: string): any;
}

/**
 * GPU渲染指令编码器
 */
export class WebGPURenderCommandEncoder extends WebGPURenderEncoder {
    private _engine: WebGPURenderEngine;
    private _device: GPUDevice;
    encoder: GPURenderPassEncoder;//渲染通道编码器
    private _commandEncoder: GPUCommandEncoder;
    private _renderTarget: WebGPUInternalRT;

    renderPassDesc: GPURenderPassDescriptor;

    constructor() {
        super();
        this._engine = WebGPURenderEngine._instance;
        this._device = this._engine.getDevice();
    }

    startRender(renderPassDesc: GPURenderPassDescriptor, renderTarget?: WebGPUInternalRT) {
        this._commandEncoder = this._device.createCommandEncoder();
        this.encoder = this._commandEncoder.beginRenderPass(renderPassDesc);
        this.renderPassDesc = renderPassDesc;
        this._renderTarget = renderTarget;
    }

    setViewport(x: number, y: number, width: number, height: number, minDepth: number, maxDepth: number) {
        this.encoder.setViewport(x, y, width, height, minDepth, maxDepth);
    }

    setScissorRect(x: GPUIntegerCoordinate, y: GPUIntegerCoordinate, width: GPUIntegerCoordinate, height: GPUIntegerCoordinate) {
        this.encoder.setScissorRect(x, y, width, height);
    }

    setStencilReference(ref: number) {
        this.encoder.setStencilReference(ref);
    }

    end() {
        this.encoder.end();
        // Keep rendering, resolve and mip generation in the same submission.
        // Capture the target at pass start, before a context can switch targets.
        (this._engine.getTextureContext() as WebGPUTextureContext).encodeRenderTargetMipmaps(this._renderTarget, this._commandEncoder);
        this._renderTarget = null;
    }

    finish() {
        this.onFinish();
        this.renderPassDesc = null;
        return this._commandEncoder.finish();
    }

    /**
     * 执行缓存绘图指令
     * @param bundles 
     */
    excuteBundle(bundles: GPURenderBundle[]) {
        this.currentBindGroups.forEach((info, index) => {
            info.clear();
        });
        this.currentPipeline = null;
        this.encoder.executeBundles(bundles);
    }

    /**
     * 销毁
     */
    destroy() {

    }
}
