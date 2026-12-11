import { LayaGL } from "../../../layagl/LayaGL";
import { Sprite3D } from "../../../d3/core/Sprite3D";
import { Matrix4x4 } from "../../../maths/Matrix4x4";
import { Vector2 } from "../../../maths/Vector2";
import { Vector4 } from "../../../maths/Vector4";
import type { UniformBufferField } from "../../DriverDesign/RenderDevice/UniformBufferManager/UniformBufferField";
import { WebBaseRenderNode } from "../../RenderModuleData/WebModuleData/3D/WebBaseRenderNode";
import { WebGPUCommandUniformMap } from "../RenderDevice/WebGPUCommandUniformMap";
import { WebGPUShaderData } from "../RenderDevice/WebGPUShaderData";

export class WebGPUBaseRenderNode extends WebBaseRenderNode {
    //bindGroup的改动值
    bindGroupChangeFlag: Vector2 = new Vector2();
    //bindGroup值改动引起Layout改动的标签
    bindGroupLayoutChangeFlag: Vector2 = new Vector2();

    defineDataChangeFlag: Vector2 = new Vector2();

    declare protected _shaderData: WebGPUShaderData;
    declare protected _additionShaderData: Map<string, WebGPUShaderData>;

    private _worldMatrixField: UniformBufferField;
    private _worldInvertFrontField: UniformBufferField;

    customData: any;

    public get shaderData() {
        return this._shaderData;
    }
    public set shaderData(value) {
        if (this._shaderData != value) {
            this._worldMatrixField = null;
            this._worldInvertFrontField = null;
            let oldCommandMap = this._commonUniformMap.slice();
            if (this._shaderData) {
                //移除之前的资源绑定
                this.setCommonUniformMap([]);
            }
            this._shaderData = value;
            this.setCommonUniformMap(oldCommandMap);
        }
    }

    protected _setTransformWorldMatrix(value: Matrix4x4): void {
        const field = this._worldMatrixField
            || (this._worldMatrixField = this._shaderData.getUniformField(Sprite3D.WORLDMATRIX));
        if (!field.setMatrix4x4(value))
            this._shaderData.setMatrix4x4(Sprite3D.WORLDMATRIX, value);
    }

    protected _setTransformWorldInvertFront(value: Vector4): void {
        const field = this._worldInvertFrontField
            || (this._worldInvertFrontField = this._shaderData.getUniformField(Sprite3D.WORLDINVERTFRONT));
        if (!field.setVector4(value))
            this._shaderData.setVector(Sprite3D.WORLDINVERTFRONT, value);
    }

    public set additionShaderData(value: Map<string, WebGPUShaderData>) {
        if (this._additionShaderData && this._additionShaderData.size > 0) {
            if (!value)
                for (var [key, date] of this._additionShaderData) {//全删
                    date.removeBindGroupChangeFlag(key, this.bindGroupChangeFlag, this.bindGroupLayoutChangeFlag);
                    date._defineDatas.removeChangeFlagInfo(this.defineDataChangeFlag);
                }
            else {

                for (var [key, date] of this._additionShaderData) {//删部分
                    if (!value.has(key)) {
                        date.removeBindGroupChangeFlag(key, this.bindGroupChangeFlag, this.bindGroupLayoutChangeFlag);
                        date._defineDatas.removeChangeFlagInfo(this.defineDataChangeFlag);
                    }
                }
            }
        }

        this._additionShaderData = value;
        if (value && value.size > 0) {
            // 编译着色器时，附加数据块的排列顺序必须与绑定组布局一致。
            this._additionShaderDataKeys = Array.from(value.keys()).sort();
            for (var [key, shaderdate] of value) {
                shaderdate.addBindGroupChangeFlag(key, this.bindGroupChangeFlag, this.bindGroupLayoutChangeFlag);
                shaderdate._defineDatas.addChangeFlagInfo(this.defineDataChangeFlag);
            }
        }
        else {
            this._additionShaderDataKeys = [];
        }
    }

    public get additionShaderData() {
        return this._additionShaderData;
    }

    public setCommonUniformMap(value: string[]): void {
        //消除之前的影响
        //判断没有了的uniformMap,删除link
        this._commonUniformMap.forEach(element => {
            if (value.indexOf(element) == -1) {
                let unifomrMap = <WebGPUCommandUniformMap>LayaGL.renderDeviceFactory.createGlobalUniformMap(element);
                this._shaderData.removeBindGroupChangeLink(element, unifomrMap._idata);
            }
        })
        this._commonUniformMap.length = 0;
        value.forEach(element => {
            this._commonUniformMap.push(element);
            if (this.shaderData) {
                let unifomrMap = <WebGPUCommandUniformMap>LayaGL.renderDeviceFactory.createGlobalUniformMap(element);
                //仅建/缓存块(登记 propertyMap + bindgroup link);数据经 setXxx 写穿透标脏,渲染前统一上传
                this.shaderData.createSubUniformBuffer(element, element, unifomrMap._idata);
                this._shaderData.addBindGroupChangeLink(element, unifomrMap._idata);
                this._shaderData.addBindGroupChangeFlag(element, this.bindGroupChangeFlag, this.bindGroupLayoutChangeFlag);
                this._shaderData._defineDatas.addChangeFlagInfo(this.defineDataChangeFlag);
            }
        });
    }

}
