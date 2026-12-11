import { Shader3D } from "../../../../RenderEngine/RenderShader/Shader3D";
import { IUniformLayout, UniformLayoutItem } from "../../../DriverDesign/RenderDevice/UniformBufferManager/IUniformLayout";
import { UniformBufferBlock } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferBlock";
import { UniformBufferCluster } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferCluster";
import { WebGPUShaderData } from "../WebGPUShaderData";
import { WebGPUGlobal } from "../WebGPUStatis/WebGPUGlobal";
import { IWebGPUUniformBuffer } from "./IWebGPUUniformBuffer";
import { WebGPUUniformBufferDescriptor } from "./WebGPUUniformBufferBase";

/**
 * 内存池小块 + 写入器合体:本类即 UniformBufferBlock 子类,持 cluster 内 offset/size 与 setXxx 视图。
 * 归属(谁 free)由创建方管理;_observers 仅用于搬迁后通知宿主 ShaderData 失效 bind group,与归属无关。
 */
export class WebGPUSubUniformBuffer extends UniformBufferBlock implements IWebGPUUniformBuffer {
    private _observers: Set<WebGPUShaderData> = new Set(); // 搬迁观察者(≠ lifecycle owner)
    private _GPUBindGroupEntry: GPUBindGroupEntry;
    globalId = WebGPUGlobal.getId(this);             // BindGroup cache key,必须初始化;getId 每次返回新 id
    readonly bindGroupResourceVersion = { value: 0 };
    uniformName: string;

    constructor(cluster: UniformBufferCluster, index: number, size: number, alignedSize: number, descriptor: IUniformLayout, observer: WebGPUShaderData) {
        super(cluster, index, size, alignedSize);
        this.descriptor = descriptor;
        if (observer)
            this._observers.add(observer);           // 创建方即观察者;借用场景传 null,由 addObserver 补
        this._rebuildViews();
        this._resetBindEntry();
        this.needUpload = true;
        this.markDirty();
    }

    /** 借用者(ShaderData._cacheSubUniformBuffer)登记为搬迁观察者 */
    addObserver(sd: WebGPUShaderData): void {
        if (sd)
            this._observers.add(sd);
    }

    /** 借用者失效时解除自己的观察登记,不影响其他 ShaderData */
    removeObserver(sd: WebGPUShaderData): void {
        if (sd)
            this._observers.delete(sd);
    }

    /** @deprecated 内部兼容入口,请使用 addObserver */
    setObserver(sd: WebGPUShaderData): void { this.addObserver(sd); }

    /** @deprecated 内部兼容入口,请使用 removeObserver */
    clearObserver(sd: WebGPUShaderData): void { this.removeObserver(sd); }

    override _writeArrayBuffer(uniform: UniformLayoutItem, value: Float32Array): void {
        // 元素间有对齐填充，或源和目标共用底层缓冲区时，沿用逐项写入逻辑。
        if (uniform.size !== uniform.alignStride || uniform.view.buffer === value.buffer) {
            super._writeArrayBuffer(uniform, value);
            return;
        }

        const count = uniform.arrayLength * uniform.size;
        uniform.view.set(value.length <= count ? value : value.subarray(0, count));
        this._dirty();
    }

    private _rebuildViews() {
        this.descriptor.uniforms.forEach(u => {
            const size = u.viewByteLength / u.dataView.BYTES_PER_ELEMENT;
            u.view = new u.dataView(this.cluster.data, u.offset + this.offset, size);
        });
    }

    private _resetBindEntry() {
        this._GPUBindGroupEntry = {
            binding: 0,
            resource: { buffer: this.cluster.buffer, offset: this.offset, size: this.size }
        };
    }

    onRelocated(info?: string) {
        super.onRelocated(info);                     // 纠正 offset
        this._rebuildViews();
        this._resetBindEntry();
        this.globalId = WebGPUGlobal.getId(this);    // 资源变了→刷新 cache key,否则复用旧 BindGroup
        this.bindGroupResourceVersion.value++;
        this.needUpload = true;
        this.markDirty();
        // 失效 key 必须用 cacheName(=descriptor.lable),不能用 uniformName(=name)。
        const cacheName = (this.descriptor as WebGPUUniformBufferDescriptor).lable;
        const cacheNameId = Shader3D.propertyNameToID(cacheName);
        this._observers.forEach(observer => observer.bindGroupUpdateBuffer(cacheNameId, this));
    }

    getBindGroupEntry(binding: number): GPUBindGroupEntry {
        this._GPUBindGroupEntry.binding = binding;
        return this._GPUBindGroupEntry;
    }

    upload(): void { this.needUpload && this.markDirty(); }

    _onFreed() {
        this.bindGroupResourceVersion.value++;
        this.cluster?.manager._notifyBufferResourceChange();
        // 借用块由外部 owner 释放时,反向摘除 ShaderData 中的强引用,避免历史换绑块滞留。
        const observers = Array.from(this._observers);
        this._observers.clear();
        observers.forEach(observer => observer._removeBorrowedSubUniformBuffer(this));
        super._onFreed();
        this._GPUBindGroupEntry = null;
    }
    // 不 override destroy():释放全走基类 UniformBufferBlock.destroy()→manager.freeBlock→_onFreed
}
