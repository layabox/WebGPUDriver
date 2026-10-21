import { Color } from "../../../maths/Color";
import { WebGPUInternalRT } from "./WebGPUInternalRT";
import { RenderClearFlag } from "../../../RenderEngine/RenderEnum/RenderClearFlag";
import { RenderTargetFormat } from "../../../RenderEngine/RenderEnum/RenderTargetFormat";

export class WebGPURenderPassHelper {

    static getDescriptor(rt: WebGPUInternalRT, clearflag: RenderClearFlag,
        clearColor: Color = null, clearDepthValue: number = 1, clearStencilValue = 0,
        clearColorValues?: readonly (Color | null)[]): GPURenderPassDescriptor {

        if (rt.destroyed)
            throw new Error("Cannot begin a render pass with a destroyed WebGPU render target.");
        clearColor = clearColor || Color.BLACK;

        let colorAttachments: (GPURenderPassColorAttachment | null)[] = [];
        let desc: GPURenderPassDescriptor = {
            colorAttachments: colorAttachments,
        };

        let isClearColor = clearflag & RenderClearFlag.Color;
        let isClearDepth = clearflag & RenderClearFlag.Depth;
        let isClearStencil = clearflag & RenderClearFlag.Stencil;

        if (rt.colorFormat == RenderTargetFormat.DEPTH_16 || rt.colorFormat == RenderTargetFormat.DEPTH_32 || rt.colorFormat == RenderTargetFormat.DEPTHSTENCIL_24_8 || rt.colorFormat == RenderTargetFormat.DEPTHSTENCIL_24_Plus || rt.colorFormat == RenderTargetFormat.STENCIL_8) {

            let tex = rt._textures[0];
            if (tex.multiSamplers > 1) {
                tex = rt._texturesResolve[0];
            }

            desc.depthStencilAttachment = this._depthStencilAttachment(tex.getTextureView(true), rt.colorFormat,
                isClearDepth, isClearStencil, clearDepthValue, clearStencilValue);
        }
        else {
            for (let index = 0; index < rt._textures.length; index++) {
                let tex = rt._textures[index];
                if (!tex) {
                    // 保留 Shader location，不为空位创建纹理或清除附件。
                    colorAttachments.push(null);
                    continue;
                }
                let view = tex.dimension === 3 /* TextureDimension.Texture2DArray */ && rt._arrayLayerIndex >= 0
                    ? (tex as any).getTextureViewForArrayLayer(rt._arrayLayerIndex)
                    : tex.getTextureView(true);

                const color = clearColorValues ? clearColorValues[index] : clearColor;
                const clear = isClearColor && color != null;
                let attachment: GPURenderPassColorAttachment = {
                    view: view,
                    loadOp: clear ? 'clear' : 'load',
                    storeOp: 'store'
                };
                if (tex.multiSamplers > 1) {
                    attachment.resolveTarget = rt._texturesResolve[index].getTextureView(true);
                }

                if (clear) {
                    attachment.clearValue = {
                        r: color.r,
                        g: color.g,
                        b: color.b,
                        a: color.a
                    };
                }

                colorAttachments.push(attachment);
            }

            if (rt._depthTexture) {
                desc.depthStencilAttachment = this._depthStencilAttachment(rt._depthTexture.getTextureView(true), rt.depthStencilFormat,
                    isClearDepth, isClearStencil, clearDepthValue, clearStencilValue);
            }
        }

        rt._renderPassDescriptor = desc;

        return desc;
    }

    private static _depthStencilAttachment(view: GPUTextureView, format: RenderTargetFormat,
        clearDepth: number, clearStencil: number, depth: number, stencil: number): GPURenderPassDepthStencilAttachment {
        const attachment: GPURenderPassDepthStencilAttachment = { view };
        // 只设置纹理实际具有的深度、模板通道。
        if (format !== RenderTargetFormat.STENCIL_8) {
            attachment.depthClearValue = clearDepth ? depth : 1;
            attachment.depthLoadOp = clearDepth ? 'clear' : 'load';
            attachment.depthStoreOp = 'store';
        }
        if (format === RenderTargetFormat.DEPTHSTENCIL_24_8 || format === RenderTargetFormat.STENCIL_8) {
            attachment.stencilClearValue = clearStencil ? stencil : 0;
            attachment.stencilLoadOp = clearStencil ? 'clear' : 'load';
            attachment.stencilStoreOp = 'store';
        }
        return attachment;
    }
}
