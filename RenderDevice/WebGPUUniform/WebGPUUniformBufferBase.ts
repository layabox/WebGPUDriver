import { ShaderDataType } from "../../../DriverDesign/RenderDevice/ShaderData";
import { UniformProperty } from "../../../DriverDesign/RenderDevice/CommandUniformMap";
import { IUniformLayout, UniformLayoutItem } from "../../../DriverDesign/RenderDevice/UniformBufferManager/IUniformLayout";
import { wgsl } from "./StructBuffer";
import { TypedArrayConstructor } from "../../../../../ILaya";

type uniformInfo = { offset: number, size: number };

// 布局项字段与设备无关的 UniformLayoutItem 完全一致,直接别名复用
export type WebGPUUnifrom = UniformLayoutItem;

export class WebGPUUniformBufferDescriptor implements IUniformLayout {
    lable: string;
    uniforms: Map<number, UniformLayoutItem>;

    private _byteLength: number;

    constructor(lable: string) {
        this.lable = lable;
        this.uniforms = new Map();
    }
    get byteLength() {
        return this._byteLength;
    }

    private _getPrimitive(type: ShaderDataType): wgsl.Primitive {
        switch (type) {
            case ShaderDataType.Int:
            case ShaderDataType.Bool:
                return "i32"
            case ShaderDataType.Float:
                return "f32"
            case ShaderDataType.Vector2:
                return "vec2f"
            case ShaderDataType.Vector3:
                return "vec3f"
            case ShaderDataType.Vector4u:
                return "vec4u"
            case ShaderDataType.Vector4:
            case ShaderDataType.Color:
                return "vec4f"
            case ShaderDataType.Matrix3x3:
                return "mat3x3f"
            case ShaderDataType.Matrix4x4:
                return "mat4x4f"
            case ShaderDataType.Buffer:
            case ShaderDataType.Texture2D:
            case ShaderDataType.Texture3D:
            case ShaderDataType.TextureCube:
            case ShaderDataType.Texture2DArray:
            case ShaderDataType.None:
            default:
                return null;
        }
    }

    private _getsize(type: ShaderDataType) {
        switch (type) {
            case ShaderDataType.Int:
            case ShaderDataType.Bool:
            case ShaderDataType.Float:
                return 1;
            case ShaderDataType.Vector2:
                return 2;
            case ShaderDataType.Vector3:
                return 3;
            case ShaderDataType.Vector4u:
            case ShaderDataType.Vector4:
            case ShaderDataType.Color:
                return 4;
            case ShaderDataType.Matrix3x3:
                return 9
            case ShaderDataType.Matrix4x4:
                return 16
            case ShaderDataType.Buffer:
            case ShaderDataType.Texture2D:
            case ShaderDataType.Texture3D:
            case ShaderDataType.TextureCube:
            case ShaderDataType.Texture2DArray:
            case ShaderDataType.None:
            default:
                return null;
        }
    }

    setUniforms(uniforms: Map<number, UniformProperty>) {
        //生成string
        let bufferStruct: wgsl.Struct = {};
        for (const [key, value] of uniforms) {
            let structKey = value.propertyName;
            let primitive: wgsl.Primitive;
            primitive = this._getPrimitive(value.uniformtype);
            if (!primitive)
                continue;
            if (value.arrayLength < 1) {
                bufferStruct[structKey] = primitive;
            } else {
                let arraystruct: wgsl.Array = [
                    {
                        structKey: primitive
                    },
                    value.arrayLength
                ]
                bufferStruct[structKey] = arraystruct;
            }
        }
        let strucbuffer = new wgsl.StructBuffer(bufferStruct, false, true);
        let infos = strucbuffer.info;
        this._byteLength = strucbuffer.buffer.length;
        this._byteLength = (Math.ceil(this._byteLength / 16)) * 16;//ubo最小16的倍数
        let slot = 0;
        for (const [key, value] of uniforms) {
            let offset, viewByteLength, size, alignStride;
            size = this._getsize(value.uniformtype);
            if (!size) continue;
            let tsc: TypedArrayConstructor = Float32Array;
            if (value.uniformtype == ShaderDataType.Int || value.uniformtype == ShaderDataType.Bool)
                tsc = Int32Array;
            if (value.uniformtype == ShaderDataType.Vector4u)
                tsc = Uint32Array;
            if (value.arrayLength > 1) {
                let info: Array<{ structKey: uniformInfo }> = infos[value.propertyName];
                //第一个的offset  最后一个的offset+size
                offset = info[0].structKey.offset;
                let oneElementbyte = info[1].structKey.offset - offset;
                viewByteLength = oneElementbyte * info.length;
                alignStride = oneElementbyte / tsc.BYTES_PER_ELEMENT;

            } else {
                let info: uniformInfo = infos[value.propertyName];
                offset = info.offset;
                viewByteLength = info.size;
                alignStride = info.size / tsc.BYTES_PER_ELEMENT;
            }

            let uniform: UniformLayoutItem = {
                index: key,
                slot: slot++,
                view: null,
                size: size,
                alignStride: alignStride,
                offset: offset,
                dataView: tsc,
                viewByteLength: viewByteLength,
                arrayLength: value.arrayLength,
            }
            this.uniforms.set(key, uniform)
        }
    }
    destroy() {
        this.uniforms.clear();
    }
}
