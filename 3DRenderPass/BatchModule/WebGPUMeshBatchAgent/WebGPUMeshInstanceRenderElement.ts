import { MeshSprite3DShaderDeclaration } from "../../../../../d3/core/MeshSprite3DShaderDeclaration";
import { WebGPURenderContext3D } from "../../WebGPURenderContext3D";
import { WebGPURenderElement3D } from "../../WebGPURenderElement3D";

export class WebGPUMeshInstanceRenderElement extends WebGPURenderElement3D {
    private readonly _batchInvertFrontFace: boolean;

    constructor(invertFrontFace: boolean) {
        super();
        this._batchInvertFrontFace = invertFrontFace;
    }

    protected _getInvertFront(): boolean {
        return this._batchInvertFrontFace;
    }

    protected _getShaderInstanceDefines(context: WebGPURenderContext3D) {
        let comDef = WebGPURenderElement3D._compileDefine;

        const globalShaderDefines = context._cacheGlobalDefines;

        globalShaderDefines.cloneTo(comDef);

        if (this._renderShaderData) {
            comDef.addDefineDatas(this._renderShaderData.getDefineData());
        }

        if (this._materialShaderData) {
            comDef.addDefineDatas(this._materialShaderData._defineDatas);
        }

        if (this.owner) {
            let additionShaderData = this.owner.additionShaderData;
            if (additionShaderData.size > 0) {
                for (let [key, value] of additionShaderData.entries()) {
                    comDef.addDefineDatas(value.getDefineData());
                }
            }
        }
        comDef.add(MeshSprite3DShaderDeclaration.SHADERDEFINE_GPU_INSTANCE);
        return comDef;
    }
}

