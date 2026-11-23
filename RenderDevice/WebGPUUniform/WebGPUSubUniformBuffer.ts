import { Shader3D } from "../../../../RenderEngine/RenderShader/Shader3D";
import { IUniformLayout, UniformLayoutItem } from "../../../DriverDesign/RenderDevice/UniformBufferManager/IUniformLayout";
import { UniformBufferBlock } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferBlock";
import { UniformBufferCluster } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferCluster";
import { WebGPUShaderData } from "../WebGPUShaderData";
import { WebGPUGlobal } from "../WebGPUStatis/WebGPUGlobal";
import { IWebGPUUniformBuffer } from "./IWebGPUUniformBuffer";
import { WebGPUUniformBufferDescriptor } from "./WebGPUUniformBufferBase";
import { TypedArrayType } from "../../../../../ILaya";

/**
 * 内存池小块 + 写入器合体:本类即 UniformBufferBlock 子类,持 cluster 内 offset/size 与 setXxx 视图。
 * 归属(谁 free)由创建方管理;_observers 仅用于搬迁后通知宿主 ShaderData 失效 bind group,与归属无关。
 */
export class WebGPUSubUniformBuffer extends UniformBufferBlock implements IWebGPUUniformBuffer {
    private _observers: Set<WebGPUShaderData> = new Set(); // 搬迁观察者(≠ lifecycle owner)
    // per-block 视图,索引为 uniform.slot(dense ordinal)。descriptor 按 cacheName 全局共享,view 是 per-instance 的,不能再写在共享描述符项(u.view)上
    private _views: TypedArrayType[] = [];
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

    private _rebuildViews() {
        const uniformCount = this.descriptor.uniforms.size;
        this._views.length = uniformCount;
        this.descriptor.uniforms.forEach(u => {
            const size = u.viewByteLength / u.dataView.BYTES_PER_ELEMENT;
            this._views[u.slot] = new u.dataView(this.cluster.data, u.offset + this.offset, size);
        });
    }

    /** 描述符共享,view 归块所有:写入器经此取本块 view,不再读共享描述符项的 u.view */
    protected _getView(uniform: UniformLayoutItem): TypedArrayType {
        return this._views[uniform.slot];
    }

    /** @internal 供外部持有布局项的直写方(如蒙皮)按 index 取本块 view;relocation 后 _views 重建,须每帧重读 */
    getUniformView(index: number): TypedArrayType {
        const u = this.descriptor.uniforms.get(index);
        return u ? this._views[u.slot] : null;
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

    get bindGroupKeyGlobalId(): number {
        return (this.cluster as any)?.bindGroupGlobalId ?? this.globalId;
    }

    get bindGroupDynamicOffset(): number {
        return this.offset;
    }

    /** 共享动态偏移条目：offset 归零，draw 时用 setBindGroupByDataOffaset 传入块偏移 */
    getDynamicBindGroupEntry(binding: number): GPUBindGroupEntry {
        return {
            binding: binding,
            resource: { buffer: this.cluster.buffer, offset: 0, size: this.size }
        };
    }

    upload(): void { this.needUpload && this.markDirty(); }

    _onFreed() {
        this.bindGroupResourceVersion.value++;
        this.cluster?.manager._notifyBufferResourceChange();
        // 借用块由外部 owner 释放时,反向摘除 ShaderData 中的强引用,避免历史换绑块滞留。
        const observers = Array.from(this._observers);
        this._observers.clear();
        observers.forEach(observer => observer._removeBorrowedSubUniformBuffer(this));
        super._onFreed(); // 只把 descriptor 引用置 null,共享 descriptor 不在此 destroy
        this._views.length = 0;
        this._GPUBindGroupEntry = null;
    }
    // 不 override destroy():释放全走基类 UniformBufferBlock.destroy()→manager.freeBlock→_onFreed
}
