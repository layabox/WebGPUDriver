import { BaseCamera } from "../../../d3/core/BaseCamera";
import { CommandBuffer } from "../../../d3/core/render/command/CommandBuffer";
import { Laya3DRender } from "../../../d3/RenderObjs/Laya3DRender";
import { RenderClearFlag } from "../../../RenderEngine/RenderEnum/RenderClearFlag";
import { Texture2D } from "../../../resource/Texture2D";
import { ForwardAddClusterRP } from "../../DriverCommon/ForwardAddClusterRP";
import { RenderPassUtil } from "../../DriverCommon/RenderPassUtil";
import { IRenderContext3D, IRenderElement3D } from "../../DriverDesign/3DRenderPass/I3DRenderPass";
import { WebGPU3DRenderPassFactory } from "./WebGPU3DRenderPassFactory";
import { WebGPURenderContext3D } from "./WebGPURenderContext3D";

/**
 * WebGPU前向渲染流程
 */
export class WebGPUForwardAddClusterRP extends ForwardAddClusterRP {
    blitOpaqueBuffer: CommandBuffer = new CommandBuffer();

    constructor() {
        super();
        let context = WebGPURenderContext3D._instance;
        context._preDrawUniformMaps.add("Scene3D");

        context._preDrawUniformMaps.add("Global");

        context._preDrawUniformMaps.add("Shadow");
    }
    /**
     * 主渲染流程
     * @param context 
     */
    protected _mainPass(context: IRenderContext3D): void {
        context.pipelineMode = this.pipelineMode;
        context.setRenderTarget(this.destTarget, this.clearFlag);
        context.setClearData(this.clearFlag, this.clearColor, 1, 0);

        RenderPassUtil.renderCmd(this.beforeForwardCmds, context);
        RenderPassUtil.recoverRenderContext3D(context, this.destTarget);

        context.setClearData(this.clearFlag, this.clearColor, 1, 0);
        this._opaqueList.renderQueue(context);

        RenderPassUtil.renderCmd(this.beforeSkyboxCmds, context);
        RenderPassUtil.recoverRenderContext3D(context, this.destTarget);

        let skyClear = this.skyRenderNode && this.skyRenderNode.renderelements[0].subShader;

        if (skyClear) {
            const skyRenderElement = this.skyRenderNode.renderelements[0] as IRenderElement3D;
            context.drawRenderElementOne(skyRenderElement);
        }
        else {
            if (this._opaqueList.elements.length == 0) {
                context.clearRenderTarget();
            }
        }

        if (this.camera.opaquePass && this.camera._opaqueTexture)
            this._opaqueTexturePass(context);

        RenderPassUtil.renderCmd(this.beforeTransparentCmds, context);
        RenderPassUtil.recoverRenderContext3D(context, this.destTarget);

        context.setClearData(RenderClearFlag.Nothing, this.clearColor, 1, 0);
        this._transparent.renderQueue(context);
    }

    protected _opaqueTexturePass(context: IRenderContext3D): void {
        const cameraData = context.cameraData;
        const opaqueTexture = cameraData.getTexture(BaseCamera.OPAQUETEXTURE);
        // WebGPU validates every bound texture, even when the blit shader does not sample it.
        cameraData.setTexture(BaseCamera.OPAQUETEXTURE, Texture2D.blackTexture);
        this.blitOpaqueBuffer._apply(false);
        context.runCMDList(this.blitOpaqueBuffer._renderCMDs);
        // Transparent objects rendered afterwards must sample the completed opaque texture.
        cameraData.setTexture(BaseCamera.OPAQUETEXTURE, opaqueTexture);
    }
}
