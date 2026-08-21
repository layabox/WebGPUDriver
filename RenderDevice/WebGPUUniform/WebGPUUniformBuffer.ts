import { LayaGL } from "../../../../layagl/LayaGL";
import { StatElement } from "../../../../layagl/StatisticsContext";
import { UniformProperty } from "../../../DriverDesign/RenderDevice/CommandUniformMap";
import { UniformBufferWriter } from "../../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferWriter";
import { WebGPURenderEngine } from "../WebGPURenderEngine";
import { WebGPUGlobal } from "../WebGPUStatis/WebGPUGlobal";
import { IWebGPUUniformBuffer } from "./IWebGPUUniformBuffer";
import { WebGPUUniformBufferDescriptor } from "./WebGPUUniformBufferBase";

/**
 * 独立 UBO:自带 GPUBuffer(非池化块),extends 共享写入器。
 */
export class WebGPUUniformBuffer extends UniformBufferWriter implements IWebGPUUniformBuffer {

    lable: string;
    private _data: Float32Array;

    uniformName: string;
    bytelength: number;

    globalId = WebGPUGlobal.getId(this);             // BindGroup cache key(独立 buffer 不搬迁,无需刷新)
    readonly bindGroupResourceVersion = { value: 0 };
    protected _GPUBindGroupEntry: GPUBindGroupEntry;
    protected _gpuBuffer: GPUBuffer;

    constructor(lable: string, uniformMap: Map<number, UniformProperty>) {
        super();
        this.uniformName = lable;
        let descriptor = this.descriptor = new WebGPUUniformBufferDescriptor(lable);
        descriptor.setUniforms(uniformMap);
        this.bytelength = descriptor.byteLength; // byteLength 单位为字节
        let _data = this._data = new Float32Array(descriptor.byteLength / 4); // 字节数→Float32 元素数,原先按字节数分配导致 4× 超额
        let buffer = _data.buffer;
        for (const [key, uniform] of descriptor.uniforms) {
            uniform.view = new uniform.dataView(buffer, uniform.offset, uniform.viewByteLength / uniform.dataView.BYTES_PER_ELEMENT);
        }

        this._gpuBuffer = WebGPURenderEngine._instance.getDevice().createBuffer({
            label: this.lable,
            size: buffer.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });

        this._GPUBindGroupEntry = {
            binding: 0,//后续自己改
            resource: {
                buffer: this._gpuBuffer,
                offset: 0,
                size: this.bytelength,
            }
        }
        this.needUpload = true;
    }

    getBindGroupEntry(binding: number): GPUBindGroupEntry {
        this._GPUBindGroupEntry.binding = binding;
        return this._GPUBindGroupEntry;
    }


    upload(): void {
        if (this.needUpload) {
            WebGPURenderEngine._instance.getDevice().queue.writeBuffer(this._gpuBuffer, 0, this._data);
            this.needUpload = false;
            LayaGL.statAgent.recordCTData(StatElement.CT_UBOBufferUploadCount, 1);
            LayaGL.statAgent.recordCTData(StatElement.CT_UBOBufferUploadMemory, this._data.byteLength / 1048576);
            LayaGL.statAgent.recordCTData(StatElement.CT_BufferUploadCount, 1);
        }

    }

    destroy(): void {
        this.bindGroupResourceVersion.value++;
        WebGPURenderEngine._instance.gpuBufferMgr._notifyBufferResourceChange();
        this.needUpload = false;
        this._GPUBindGroupEntry = null;
        if (this._gpuBuffer) {
            this._gpuBuffer.destroy();
            this._gpuBuffer = null;
        }
        if (this.descriptor) {
            (this.descriptor as WebGPUUniformBufferDescriptor).destroy();
            this.descriptor = null;
        }
        this._data = null;
    }

}
