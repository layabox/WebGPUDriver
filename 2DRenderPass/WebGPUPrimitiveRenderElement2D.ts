import { LayaGL } from "../../../layagl/LayaGL";
import { Shader3D } from "../../../RenderEngine/RenderShader/Shader3D";
import { IPrimitiveRenderElement2D } from "../../DriverDesign/2DRenderPass/IRenderElement2D";
import type { WebRenderStruct2D } from "../../RenderModuleData/WebModuleData/2D/WebRenderStruct2D";
import { RenderState } from "../../RenderModuleData/Design/RenderState";
import type { WebGPURenderBundle } from "../RenderDevice/WebGPUBundle/WebGPURenderBundle";
import { WebGPUCommandUniformMap } from "../RenderDevice/WebGPUCommandUniformMap";
import type { WebGPURenderCommandEncoder } from "../RenderDevice/WebGPURenderCommandEncoder";
import { WebGPUShaderData } from "../RenderDevice/WebGPUShaderData";
import type { WebGPURenderContext2D } from "./WebGPURenderContext2D";
import { WebGPURenderElement2D } from "./WebGPURenderElement2D";
import { compareCahceFlag, WebGPUGlobalPipeLineCacheInfo } from "../RenderDevice/WebGPURenderDeviceFactory";

export class WebGPUPrimitiveRenderElement2D extends WebGPURenderElement2D implements IPrimitiveRenderElement2D {
    declare owner: WebRenderStruct2D;
    typeKey: number = 0;
    textureKey: number = 0;

    private _primitiveShaderData: WebGPUShaderData;
    private _preparedPass: WebGPUGlobalPipeLineCacheInfo;
    private _preparedWithStencilOverride: boolean;

    override _prepare(context: WebGPURenderContext2D): void {
        const node = this._value2DShaderData;
        const clip = this.stencilClipState;
        const pass = this._drawPassInfo;
        const simple = this.renderStateIsBySprite && !this._materialShaderData && node && !clip?.enabled;

        // A disabled clip overrides material stencil. An absent clip inherits it.
        if (simple && pass && this._preparedPass === context._curRenderCacheInfo
            && this._preparedWithStencilOverride === !!clip
            && this._materialStateRevision === pass.materialStateRevision
            && !compareCahceFlag(this._valueChangeFlag, pass.nodeCacheFlag)
            && !compareCahceFlag(this._value2DDefChangeFlag, pass.passDefineCacheFlag)
            && !compareCahceFlag(context._curDefineChangeFlag, pass.passDefineCacheFlag)
            && (this.owner?.globalRenderData?.globalShaderData ?? null) == this.globalShaderData
            && this.geometry.getStateCacheID() === pass.geometryStateID
            && (node.getInt(Shader3D.CULL) || RenderState.CULL_NONE) === this._cacheMatCullMode
            && node.depthStencilStateKey === this._cacheMatDepthStencilID
            && (node.blendStateCache?.id ?? -1) === this._cacheMatBlendStateID) {
            this._materialRenderDataChange = false;
            this._value2DRenderDataChange = false;
            return;
        }

        super._prepare(context);
        this._preparedPass = simple ? context._curRenderCacheInfo : null;
        this._preparedWithStencilOverride = !!clip;
    }

    override _render(context: WebGPURenderContext2D, command: WebGPURenderCommandEncoder | WebGPURenderBundle, previous?: WebGPURenderElement2D) {
        const standard = WebGPUPrimitiveRenderElement2D.prototype;
        if (this._drawCacheArray.length !== 1 || !(previous instanceof WebGPUPrimitiveRenderElement2D)
            || previous._drawCacheArray?.length !== 1 || !previous.geometry
            || previous._render !== standard._render || previous._renderByShaderInstance !== standard._renderByShaderInstance
            || previous._bindGroup !== standard._bindGroup)
            return super._render(context, command);

        const draw = this._drawCacheArray[0];
        const lastDraw = previous._drawCacheArray[0];
        const sameGraphicsState = this.typeKey === previous.typeKey && draw.shaderInstance === lastDraw.shaderInstance
            && typeof this.owner?.getClipInfo === "function" && typeof previous.owner?.getClipInfo === "function"
            && this.owner.renderType === previous.owner.renderType && this.owner.getClipInfo() === previous.owner.getClipInfo();

        this._renderByShaderInstance(draw, context, command, sameGraphicsState ? lastDraw.matBindGroup : undefined);
        return 0;
    }

    public get primitiveShaderData(): WebGPUShaderData {
        return this._primitiveShaderData;
    }

    public set primitiveShaderData(value: WebGPUShaderData) {
        if (this._primitiveShaderData == value)
            return;
        this._preparedPass = null;
        let primitiveAdditionalKey = "Sprite2DGraphics";
        this._primitiveShaderData = value;
        let oldData = this._additionShaderData.get(primitiveAdditionalKey);
        if (oldData) {
            oldData.removeBindGroupChangeFlag(primitiveAdditionalKey, this._value2DBindGroupChangeFlag, this._value2DBindGroupLayoutFlag);
            oldData._defineDatas.removeChangeFlagInfo(this._value2DDefChangeFlag);
            this._additionShaderData.delete(primitiveAdditionalKey);
            this._additinalArray.delete(primitiveAdditionalKey);
        }
        if (value) {
            this._additionShaderData.set(primitiveAdditionalKey, value);
            let unifomrMap = <WebGPUCommandUniformMap>LayaGL.renderDeviceFactory.createGlobalUniformMap(primitiveAdditionalKey);
            value.createSubUniformBuffer(primitiveAdditionalKey, primitiveAdditionalKey, unifomrMap._idata);
            value.addBindGroupChangeLink(primitiveAdditionalKey, unifomrMap._idata);
            value.addBindGroupChangeFlag(primitiveAdditionalKey, this._value2DBindGroupChangeFlag, this._value2DBindGroupLayoutFlag);
            value._defineDatas.addChangeFlagInfo(this._value2DDefChangeFlag);
            this._additinalArray.add(primitiveAdditionalKey);
        }
    }

    constructor() {
        super();
    }
}
