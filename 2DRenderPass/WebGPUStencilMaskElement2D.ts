import { Shader3D } from "../../../RenderEngine/RenderShader/Shader3D";
import { LayaGL } from "../../../layagl/LayaGL";
import { Color } from "../../../maths/Color";
import { Vector3 } from "../../../maths/Vector3";
import { BaseRenderNode2D } from "../../../NodeRender2D/BaseRenderNode2D";
import { ShaderDefines2D } from "../../../webgl/shader/d2/ShaderDefines2D";
import { Shader2D } from "../../../webgl/shader/d2/Shader2D";
import { IClipInfo } from "../../RenderModuleData/Design/2D/IRenderStruct2D";
import { RenderState } from "../../RenderModuleData/Design/RenderState";
import { WebRenderStruct2D } from "../../RenderModuleData/WebModuleData/2D/WebRenderStruct2D";
import { WebGPURenderGeometry } from "../RenderDevice/WebGPURenderGeometry";
import { WebGPUShaderData } from "../RenderDevice/WebGPUShaderData";
import { WebGPURenderElement2D } from "./WebGPURenderElement2D";

/**
 * @en Internal WebGPU render element that writes a 2D clip rectangle into the stencil buffer.
 * @zh WebGPU 内部渲染元素，用于将 2D 裁剪矩形写入模板缓冲区。
 * @internal
 */
export class WebGPUStencilMaskElement2D extends WebGPURenderElement2D {

    noBatch: boolean = true;

    private _nMatrix0: Vector3 = new Vector3();
    private _nMatrix1: Vector3 = new Vector3();
    private _stencilRef: number = -1;
    private _stencilOpZPass: number = -1;
    private _clipInfo: IClipInfo = null;
    private _clipUpdateFrame: number = -1;

    static create(): WebGPUStencilMaskElement2D {
        const element = new WebGPUStencilMaskElement2D();
        element.geometry = ShaderDefines2D._stencilGeo as WebGPURenderGeometry;
        element.subShader = Shader2D.stencilShader.getSubShaderAt(0);
        element.nodeCommonMap = ["BaseRender2D"];
        element.renderStateIsBySprite = true;
        element.value2DShaderData = LayaGL.renderDeviceFactory.createShaderData(null) as WebGPUShaderData;
        element.value2DShaderData.addDefine(BaseRenderNode2D.SHADERDEFINE_BASERENDER2D);
        element.value2DShaderData.setColor(BaseRenderNode2D.BASERENDER2DCOLOR, Color.WHITE);
        element.value2DShaderData.setInt(Shader3D.CULL, RenderState.CULL_NONE);
        element.value2DShaderData.setInt(Shader3D.BLEND, RenderState.BLEND_ENABLE_ALL);
        element.value2DShaderData.setInt(Shader3D.BLEND_SRC, RenderState.BLENDPARAM_ZERO);
        element.value2DShaderData.setInt(Shader3D.BLEND_DST, RenderState.BLENDPARAM_ONE);
        element.value2DShaderData.setInt(Shader3D.DEPTH_TEST, RenderState.DEPTHTEST_OFF);
        element.value2DShaderData.setBool(Shader3D.DEPTH_WRITE, false);
        element.value2DShaderData.setInt(Shader3D.STENCIL_TEST, RenderState.STENCILTEST_EQUAL);
        element.value2DShaderData.setBool(Shader3D.STENCIL_WRITE, true);
        element.value2DShaderData.setInt(Shader3D.STENCIL_READ_MASK, 0xFF);
        element.value2DShaderData.setInt(Shader3D.STENCIL_WRITE_MASK, 0xFF);
        element.value2DShaderData.setVector3(Shader3D.STENCIL_Op, new Vector3(RenderState.STENCILOP_KEEP, RenderState.STENCILOP_KEEP, RenderState.STENCILOP_INCR));
        return element;
    }

    setClip(owner: WebRenderStruct2D, clipInfo: IClipInfo, ref: number, opZPass: number): void {
        this.owner = owner;
        this._clipInfo = clipInfo;
        this._clipUpdateFrame = -1;
        this._updateClipUniforms();

        if (this._stencilRef !== ref) {
            this._stencilRef = ref;
            this.value2DShaderData.setInt(Shader3D.STENCIL_Ref, ref);
        }
        if (this._stencilOpZPass !== opZPass) {
            this._stencilOpZPass = opZPass;
            this.value2DShaderData.setVector3(Shader3D.STENCIL_Op, new Vector3(RenderState.STENCILOP_KEEP, RenderState.STENCILOP_KEEP, opZPass));
            this._needUpdatePipeline();
        }
    }

    private _updateClipUniforms(): void {
        const clipInfo = this._clipInfo;
        if (!clipInfo || this._clipUpdateFrame === clipInfo._updateFrame)
            return;

        const dir = clipInfo.clipMatDir;
        const mat = clipInfo.clipMatrix;
        this._clipUpdateFrame = clipInfo._updateFrame;
        this._nMatrix0.setValue(dir.x, dir.z, mat.tx);
        this._nMatrix1.setValue(dir.y, dir.w, mat.ty);
        this.value2DShaderData.setVector3(ShaderDefines2D.UNIFORM_NMATRIX_0, this._nMatrix0);
        this.value2DShaderData.setVector3(ShaderDefines2D.UNIFORM_NMATRIX_1, this._nMatrix1);
    }

    override _prepare(context: any): void {
        this._updateClipUniforms();
        super._prepare(context);
    }
}
