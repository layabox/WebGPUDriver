import { SkinnedMeshRenderer } from "../../../d3/core/SkinnedMeshRenderer";
import { Stat } from "../../../utils/Stat";
import { ISkinRenderElement3D } from "../../DriverDesign/3DRenderPass/I3DRenderPass";
import { UniformProperty } from "../../DriverDesign/RenderDevice/CommandUniformMap";
import type { UniformLayoutItem } from "../../DriverDesign/RenderDevice/UniformBufferManager/IUniformLayout";
import { ShaderDataType } from "../../DriverDesign/RenderDevice/ShaderData";
import { WebGPUBindGroupCache } from "../RenderDevice/WebGPUBindGroupCache";
import { WebGPURenderBundle } from "../RenderDevice/WebGPUBundle/WebGPURenderBundle";
import { WebGPURenderCommandEncoder } from "../RenderDevice/WebGPURenderCommandEncoder";
import { WebGPURenderEngine } from "../RenderDevice/WebGPURenderEngine";
import { WebGPUShaderData } from "../RenderDevice/WebGPUShaderData";
import { WebGPUSubUniformBuffer } from "../RenderDevice/WebGPUUniform/WebGPUSubUniformBuffer";
import { WebGPUUniformBufferDescriptor } from "../RenderDevice/WebGPUUniform/WebGPUUniformBufferBase";
import { WebGPURenderContext3D } from "./WebGPURenderContext3D";

import { WebGPURenderElement3D } from "./WebGPURenderElement3D";
import { compareCahceFlag, coverCahceFlag, OneDrawCacheInfo } from "../RenderDevice/WebGPURenderDeviceFactory";


const dynamicOffsetsData = new Uint32Array(1);

/**
 * 带骨骼的基本渲染单元
 */
export class WebGPUSkinRenderElement3D extends WebGPURenderElement3D implements ISkinRenderElement3D {

    skinnedData: Float32Array[];

    objectName: string = 'WebGPUSkinRenderElement3D';

    skinnedBuffer: WebGPUSubUniformBuffer;

    private _bonesUniform: UniformLayoutItem;

    skinnedUniformMap: Map<number, UniformProperty>;

    _skinnedDataSize: number = 0;
    _skinnedBufferOffsetAlignment: number = 0;

    constructor() {
        super();
        this.skinnedUniformMap = new Map();

        this.skinnedUniformMap.set(SkinnedMeshRenderer.BONES, {
            id: SkinnedMeshRenderer.BONES,
            uniformtype: ShaderDataType.Matrix4x4,
            propertyName: "u_bones",
            arrayLength: 1,
        });

        const boneCount = 24;
        let bufferLength = boneCount * 16 * Float32Array.BYTES_PER_ELEMENT;

        const engine = WebGPURenderEngine._instance;
        const alignment = engine.getDevice().limits.minUniformBufferOffsetAlignment;

        this._skinnedBufferOffsetAlignment = Math.ceil(bufferLength / alignment) * alignment;
        this._skinnedDataSize = this._skinnedBufferOffsetAlignment / Float32Array.BYTES_PER_ELEMENT;
    }

    _preUpdatePre(context: WebGPURenderContext3D): void {
        super._preUpdatePre(context);
        //sprite ubo
        if (this._renderShaderData && this.owner._commonUniformMap.length > 0) {
            // skin data
            if (this.skinnedData) {
                let uniform = this.skinnedUniformMap.get(SkinnedMeshRenderer.BONES);
                // todo number 24 
                let arrayLength = 24 * (this.skinnedData.length);

                // create buffer
                if (arrayLength != uniform.arrayLength) {
                    uniform.arrayLength = arrayLength;
                    this.skinnedBuffer?.destroy();
                    //构造 descriptor 后申请块;observer=null,本元素负责块的 resize/销毁
                    let descriptor = new WebGPUUniformBufferDescriptor("SkinSprite3D");
                    descriptor.setUniforms(this.skinnedUniformMap);
                    this.skinnedBuffer = WebGPURenderEngine._instance.gpuBufferMgr.getBlock(descriptor.byteLength, descriptor, null) as WebGPUSubUniformBuffer;
                    this.skinnedBuffer.uniformName = "SkinSprite3D";
                    //本元素自持块,直接缓存 BONES 布局项:绕开 ShaderData property map/版本号,避开借用块生命周期缺口
                    this._bonesUniform = this.skinnedBuffer.descriptor.uniforms.get(SkinnedMeshRenderer.BONES);
                    this._spriteRenderDataChange = true;
                }

                //每帧重读块内 view(relocation 后块 _views 重建,共享描述符项上不再有 view);循环内零 map 查找
                const view = this.skinnedBuffer.getUniformView(this._bonesUniform.index);
                for (let i = 0; i < this.skinnedData.length; i++) {
                    view.set(this.skinnedData[i], this._skinnedDataSize * i);
                }
                //绕过 setter 直写 view,须显式 markDirty 登记 cluster 脏位
                this.skinnedBuffer.markDirty();
            }
        }
        return;
    }

    protected _bindGroup(context: WebGPURenderContext3D, info: OneDrawCacheInfo, command: WebGPURenderCommandEncoder | WebGPURenderBundle) {
        let shaderInstance = info.shaderInstance;

        {
            command.setBindGroup(0, context._sceneBindGroup);
        }
        {
            command.setBindGroup(1, context._cameraBindGroup);
        }
        {
            if (this.owner) {
                let bindgroupChangeFlag = this.owner.bindGroupChangeFlag;
                if (info.shaderChange || this._spriteRenderDataChange || compareCahceFlag(bindgroupChangeFlag, info.renderNodeBindGroupCacheFlag) || !info.nodeBindGroup?.isBufferValid()) {
                    info.renderNodeBindGroupCacheFlag.setValue(Stat.loopCount, WebGPURenderEngine._instance._framePassCount);

                    let shaderResource = shaderInstance.uniformSetMap.get(2);
                    let textureExitsMask = shaderInstance.uniformTextureExits.get(2);

                    let commands = this.owner?._commonUniformMap;
                    let shaderData = this.owner?.shaderData as WebGPUShaderData;
                    let addition = this.owner?.additionShaderData;
                    shaderData._cacheSubUniformBuffer(this.skinnedBuffer, "SkinSprite3D", "SkinSprite3D", this.skinnedUniformMap);
                    info.nodeBindGroup = WebGPURenderEngine._instance.bindGroupCache.getBindGroup(commands, shaderData, addition, shaderResource, textureExitsMask);
                    coverCahceFlag(this.owner.bindGroupLayoutChangeFlag, this._pipelineChangeFlag);
                }
            } else {
                info.nodeBindGroup = WebGPUBindGroupCache.emptyBindGroup;
            }
        }
        {
            if (this._materialShaderData) {
                if (info.shaderChange || this._materialRenderDataChange || compareCahceFlag(this._matBindGroupChangeFlag, info.matBindGroupCacheFlag) || !info.matBindGroup?.isBufferValid()) {
                    info.matBindGroupCacheFlag.setValue(Stat.loopCount, WebGPURenderEngine._instance._framePassCount);
                    let shaderResource = shaderInstance.uniformSetMap.get(3);
                    let textureExitsMask = shaderInstance.uniformTextureExits.get(3);
                    info.matBindGroup = WebGPURenderEngine._instance.bindGroupCache.getBindGroup([this._subShader._owner.name], this._materialShaderData, null, shaderResource, textureExitsMask);
                    coverCahceFlag(this._matBindGroupLayoutFlag, this._pipelineChangeFlag);
                }
            } else {
                info.matBindGroup = WebGPUBindGroupCache.emptyBindGroup;
            }
            command.setBindGroup(3, info.matBindGroup);
        }
    }

    /**
     * 渲染
     * @param context 
     * @param command
     */
    _render(context: WebGPURenderContext3D, command: WebGPURenderCommandEncoder | WebGPURenderBundle) {
        if (!this.isRender) {
            return 0;
        }

        if (this._drawCacheArray && this._drawCacheArray.length == 0) return 0;

        for (let j: number = 0, m: number = this._drawCacheArray.length; j < m; j++) {
            let drawInfo = this._drawCacheArray[j];
            let shaderInstance = drawInfo.shaderInstance;
            if (!shaderInstance.complete)
                return 0;

            //set BindGroup
            this._bindGroup(context, drawInfo, command); //绑定资源组
            let pipelineCache = drawInfo.pipeLineCacheFlag;
            //1、context的pipeline变化(destRT和BindGroup资源引起的pipelineLayout变化)
            //2、自身属性变化引起的pipeline变化
            if (drawInfo.shaderChange ||
                compareCahceFlag(context._pipelineChange, pipelineCache) ||
                compareCahceFlag(this._pipelineChangeFlag, pipelineCache)) {
                this._bindGroupMap.clear();
                this._bindGroupMap.set(0, context._sceneBindGroup);
                this._bindGroupMap.set(1, context._cameraBindGroup);
                this._bindGroupMap.set(2, drawInfo.nodeBindGroup);
                this._bindGroupMap.set(3, drawInfo.matBindGroup);
                drawInfo.shaderChange = false;
                drawInfo.pipeline = this._getWebGPURenderPipeline(drawInfo.shaderInstance, context.destRT, context);
                drawInfo.pipeLineCacheFlag.setValue(Stat.loopCount, WebGPURenderEngine._instance._framePassCount);
            }
            command.setPipeline(drawInfo.pipeline);
            if (!command.isBundle && this.depthStencilParam.stencilEnable) {
                (command as WebGPURenderCommandEncoder).setStencilReference(this.depthStencilParam.stencilRef);
            }
            {
                let bindgroup = drawInfo.nodeBindGroup;
                for (let i = 0; i < this.skinnedData.length; i++) {
                    dynamicOffsetsData[0] = i * this._skinnedBufferOffsetAlignment;
                    command.setBindGroupByDataOffaset(2, bindgroup, dynamicOffsetsData, 0, 1);
                    this._uploadGeometryIndex(command, i);
                }
            }
        }
        return 1;
    }


    destroy(): void {
        super.destroy();
        this.skinnedBuffer?.destroy();
        this.skinnedBuffer = null;
        this._bonesUniform = null;
        this.skinnedData = null;
    }
}
