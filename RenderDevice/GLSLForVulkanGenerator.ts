import { Config3D } from "../../../../Config3D";
import { LayaGL } from "../../../layagl/LayaGL";
import { RenderParams } from "../../../RenderEngine/RenderEnum/RenderParams";
import { Shader3D } from "../../../RenderEngine/RenderShader/Shader3D";
import { ShaderMRT } from "../../../RenderEngine/RenderShader/ShaderMRT";
import { ShaderNode } from "../../../webgl/utils/ShaderNode";
import { UniformProperty } from "../../DriverDesign/RenderDevice/CommandUniformMap";
import { ShaderData, ShaderDataType } from "../../DriverDesign/RenderDevice/ShaderData";
import { getTypeDefaultString, getTypeString, isSamplerType } from "./GLSLGeneratorHelper";
import { WebGPU_GLSLProcess } from "./GLSLProcess/WebGPU_GLSLProcess";
import { WebGPUBindGroupHelper, WebGPUBindingInfoType, WebGPUUniformPropertyBindingInfo } from "./WebGPUBindGroupHelper";
import { WebGPUCommandUniformMap } from "./WebGPUCommandUniformMap";
import { WebGPURenderEngine } from "./WebGPURenderEngine";


const uniformRegex = /(?:layout\s*\([^)]*\)\s*)?\buniform\s+(?:(lowp|mediump|highp)\s+)?(?:(?:readonly|writeonly|coherent|volatile|restrict)\s+)*(\w+)\s+(\w+)(\s*\[\s*(\d+)\s*\])?\s*;/gm;

const uniformBlockRegex = /(?:layout\s*\([^)]*\)\s*)?uniform\s+(\w+)\s*\{([\s\S]*?)\}\s*;/g;

// matches `uniform [precision] [access] image2D <name>;` (storage image declaration).
// ES 3.00 preprocess does not accept `image2D` type, so we strip these before preprocess and re-inject after.
const storageImageRegex = /(?:layout\s*\([^)]*\)\s*)?\buniform\s+((?:(?:readonly|writeonly|coherent|volatile|restrict|highp|mediump|lowp)\s+)*)image2D\s+([A-Za-z_]\w*)\s*;/g;

const glFragColorRegex = /gl_FragColor/g;

function removeBindingSuffix(name: string, suffix: "_Texture" | "_Sampler"): string {
    return name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}

/**
 * Strip storage image declarations (`uniform ... image2D ...;`) from a shader
 * source before it reaches the later `uniformRegex` pass (which would silently
 * consume them). SSBO blocks are *not* extracted: they survive `glsl300es_preprocess`
 * (which only macro-expands) and are rewritten in-place via `ssboStrings`.
 */
function extractStorageImages(source: string): { stripped: string, images: Map<string, { qualifiers: string }> } {
    const images = new Map<string, { qualifiers: string }>();
    const stripped = source.replace(storageImageRegex, (_match, qualifiers, imageName) => {
        images.set(imageName, { qualifiers: (qualifiers || "").trim() });
        return "\n";
    });
    storageImageRegex.lastIndex = 0;
    return { stripped, images };
}

/**
 * Re-emit storage image declarations with proper layout(format, set, binding).
 * The user-supplied access qualifier is dropped (we rely on the registered access);
 * precision qualifiers are preserved.
 */
function emitImageDeclarations(
    images: Map<string, { qualifiers: string }>,
    imageBindings: Map<string, { set: number, binding: number, format: string, access: GPUStorageTextureAccess }>,
    shaderName: string
): string {
    let res = "";
    images.forEach((info, imageName) => {
        const b = imageBindings.get(imageName);
        if (!b) {
            console.warn(`Shader ${shaderName}: storage image '${imageName}' is declared in source but not registered in uniform map; ignored.`);
            return;
        }
        const accessKeyword = wgslAccessToGlsl(b.access);
        const precQuals = info.qualifiers
            .split(/\s+/)
            .filter(q => q === "highp" || q === "mediump" || q === "lowp")
            .join(" ");
        const precOut = precQuals ? `${precQuals} ` : "";
        res += `layout(${b.format}, set=${b.set}, binding=${b.binding}) uniform ${accessKeyword} ${precOut}image2D ${imageName};\n`;
    });
    return res;
}

interface CollectUniform {
    samplerType?: GPUTextureSampleType,
    arrayLength?: number,
    demision?: GPUTextureViewDimension,
    type: ShaderDataType
    set?: number
}

/**
 * attribute列表
 */
type WebGPUAttributeMapType = {
    [key: string]: [ //主键，attribute名称
        number, //attribute位置绑定
        ShaderDataType, //attribute类型
    ]
};

/**
 * @internal
 * generate glsl for vulkan
 */
export class GLSLForVulkanGenerator {

    /**
     * 
     * @param defines 
     * @param attributeMap //0:useAttributeMap  1:nouseAttributeMap
     * @param uniformMap 
     * @param shaderPassName 
     * @param materialMap 
     * @param VS 
     * @param FS 
     * @param useTexArray 
     * @param checkSetNumber 
     * @param appendSet 
     * @returns 
     */
    static process(defines: string[], attributeMap: WebGPUAttributeMapType[], uniformMap: Map<number, WebGPUUniformPropertyBindingInfo[]>, shaderPassName: string, materialMap: Map<number, UniformProperty>, VS: ShaderNode, FS: ShaderNode, useTexArray: Set<string>, checkSetNumber: number, appendSet: number) {

        const engine = WebGPURenderEngine._instance;

        let defMap: { [key: string]: boolean } = {};
        for (const define of defines) {
            defMap[define] = true;
        }

        // todo 
        defMap["GRAPHICS_API_GLES3"] = true;
        // Both stages use WebGL clip-space Z until the vertex shader returns.
        defMap["REMAP_Z"] = true;

        // particle uniform 
        defMap["COLORKEYCOUNT_8"] = true;
        defMap["COLOROVERLIFETIME_COLORKEY_8"] = true;
        defMap["GRADIENTKEYCOUNT_8"] = true;

        let vs = VS.toscript(defMap, []);
        let fs = FS.toscript(defMap, []);

        let vsVersion = "";
        if (vs[0].indexOf("#version") == 0) {
            vsVersion = vs[0] + '\n';
        }

        let fsVersion = "";
        if (fs[0].indexOf("#version") == 0) {
            fsVersion = fs[0] + '\n';
        }

        let vertexCode = vs.join('\n');
        let fragmentCode = fs.join('\n');
        const mrtTargetCount = ShaderMRT.getTargetCount(defines);
        const mrt = mrtTargetCount > 0 || defines.indexOf(ShaderMRT.defineName) !== -1;
        if (mrtTargetCount) fragmentCode = ShaderMRT.prepare(fragmentCode, mrtTargetCount);

        // Strip storage image declarations from user source before the later
        // `uniformRegex` pass (which would silently consume them). SSBO blocks
        // are left in source - `glsl300es_preprocess` only macro-expands so
        // `buffer { }` survives, and we rewrite layout(set,binding) in-place
        // via `ssboStrings` (same as compute path).
        const vsImagesExtract = extractStorageImages(vertexCode);
        const fsImagesExtract = extractStorageImages(fragmentCode);
        vertexCode = vsImagesExtract.stripped;
        fragmentCode = fsImagesExtract.stripped;

        const defineStrs = defineString(defMap);

        const additionDefineStrs = additionDefineString();

        const precision = `precision highp float;
        precision highp int;`;

        {
            let vs = `layout(std140, column_major) uniform;
#define attribute in
#define varying out
#define textureCube texture
#define texture2D texture

${defineStrs}

${additionDefineStrs}

${vertexCode}
`;
            let resVS = engine.shaderCompiler.glslang.glsl300es_preprocess(vs, "vertex");

            if (!resVS.success) {
                console.error("vertex shader preprocess error", resVS.info_log);
            }
            vertexCode = wrapVertexMain(resVS.preprocessed_code);

            let fs = `layout(std140, column_major) uniform;
#define varying in
${mrt ? "" : "out highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor"}
#define gl_FragDepthEXT gl_FragDepth
#define texture2D texture
#define textureCube texture
#define texture2DProj textureProj
#define texture2DLodEXT textureLod
#define texture2DProjLodEXT textureProjLod
#define textureCubeLodEXT textureLod
#define texture2DGradEXT textureGrad
#define texture2DProjGradEXT textureProjGrad
#define textureCubeGradEXT textureGrad

${defineStrs}

${additionDefineStrs}

${fragmentCode}
`;
            let resFS = engine.shaderCompiler.glslang.glsl300es_preprocess(fs, "fragment");

            if (!resFS.success) {
                if (mrt) throw new Error(`LAYA_MRT fragment preprocessing failed: ${resFS.info_log}`);
                console.error("fragment shader preprocess error", resFS.info_log);
            }
            fragmentCode = resFS.preprocessed_code;
        }

        const attributeStrs = attributeString(attributeMap[0], attributeMap[1]);

        const { varyings, vsOnlyVaryings } = executeVaryings(fragmentCode, vertexCode);

        const vertexVaryingStrs = varyingString(varyings, "out");
        const fragmentVaryingStrs = varyingString(varyings, "in");

        // 将只在 VS 中出现的 varying 声明为全局变量，避免赋值语句报错
        let vsOnlyGlobalStrs = "";
        for (const v of vsOnlyVaryings) {
            vsOnlyGlobalStrs += `${v}\n`;
        }

        // Extract only after GLSL preprocessing: #if defined(), includes and location macros
        // must be resolved by the compiler, not guessed from the unexpanded source.
        const mrtOutputs = mrt ? ShaderMRT.extract(fragmentCode, mrtTargetCount > 0) : null;
        const fragmentOutStrs = mrtOutputs ? mrtOutputs.declarations : fragmentOutString(fragmentCode);
        if (mrtOutputs) fragmentCode = mrtOutputs.source;

        let collectionUniforms = new Map<string, CollectUniform>();

        const uniformCollect = (match: string, precision: string, type: string, name: string, arrayDecl: string, arrayLength: string) => {
            // todo
            let u: CollectUniform = {
                type: getShaderDataType(type),
            };

            if (u.type != ShaderDataType.None) {
                collectionUniforms.set(name, u);
            }

            if (type == "sampler2DShadow" || type == "samplerCubeShadow" || type == "sampler2DArrayShadow") {
                u.samplerType = "depth";
            }

            // todo
            if (type == "sampler2DArray") {
                u.demision = "2d-array";
            }
            if (type == "samplerCube") {
                u.demision = "cube";
            }

            if (arrayLength) {
                let length = parseInt(arrayLength);
                u.arrayLength = length;
            }

            return "\n";
        }

        // remove original uniforms
        vertexCode = vertexCode.replace(uniformRegex, uniformCollect);
        fragmentCode = fragmentCode.replace(uniformRegex, uniformCollect);

        let textureNames: string[] = [];

        const executeUniforms = (value: WebGPUUniformPropertyBindingInfo[], key: number) => {

            value.forEach(uniform => {
                if (uniform.type == WebGPUBindingInfoType.texture) {
                    let name = removeBindingSuffix(uniform.name, "_Texture");

                    textureNames.push(name);

                    let collect = collectionUniforms.get(name);
                    if (collect) {
                        collect.set = uniform.set;
                    }
                }

                if (uniform.type == WebGPUBindingInfoType.sampler) {
                    let name = removeBindingSuffix(uniform.name, "_Sampler");
                    let collect = collectionUniforms.get(name);

                    if (collect) {
                        collect.set = uniform.set;
                    }
                    else if (key < checkSetNumber) {
                        let samplerType: GPUTextureSampleType = uniform.texture.sampleType;
                        if (uniform.sampler?.type == "comparison") {
                            samplerType = "depth";
                        }
                        // 这里的 type 无意义
                        collectionUniforms.set(name, { type: ShaderDataType.Texture2D, set: uniform.set });
                    }
                }

                if (uniform.type == WebGPUBindingInfoType.storageBuffer) {
                    let collect = collectionUniforms.get(uniform.name);
                    if (collect) {
                        collect.set = uniform.set;
                    }
                }

                if (uniform.type == WebGPUBindingInfoType.buffer) {
                    let name = uniform.name;

                    let commandMap = LayaGL.renderDeviceFactory.createGlobalUniformMap(name) as WebGPUCommandUniformMap;

                    commandMap._idata.forEach((u, i) => {
                        let collect = collectionUniforms.get(u.propertyName);
                        if (collect) {
                            collect.set = uniform.set;
                        }
                    });
                }
            });
        };

        uniformMap.forEach(executeUniforms);

        // Build the material set from registered declarations and newly discovered uniforms.
        // 使用已注册声明及新检出的参数构建材质绑定组。
        let appendNewUniform = false;
        {
            collectionUniforms.forEach((value, name) => {
                if (value.set == undefined) {
                    const id = Shader3D.propertyNameToID(name);
                    // An unset binding set does not mean unregistered; keep declared types such as Color.
                    // 尚未分配绑定组不代表未注册；保留原始类型，避免把 Color 覆盖成 Vector4。
                    if (materialMap.has(id)) return;
                    appendNewUniform = true;
                    let uniform: UniformProperty = {
                        id,
                        propertyName: name,
                        uniformtype: value.type,
                        arrayLength: value.arrayLength || 0
                    };
                    materialMap.set(uniform.id, uniform);
                }
            });
            if (!uniformMap.has(appendSet)) {
                uniformMap.set(appendSet, WebGPUBindGroupHelper.createBindGroupInfosByUniformMap(appendSet, "Material", shaderPassName, materialMap));

                executeUniforms(uniformMap.get(appendSet), appendSet);
            }
        }

        // remove original uniform blocks
        vertexCode = vertexCode.replace(uniformBlockRegex, '\n');
        fragmentCode = fragmentCode.replace(uniformBlockRegex, '\n');
        // remove original varyings
        vertexCode = vertexCode.replace(vertexVaryingRegex, '\n');
        fragmentCode = fragmentCode.replace(fragmentVaryingRegex, '\n');
        // replace texture samplers function

        // fragment out 
        // MRT outputs were extracted structurally; do not strip function out parameters.
        if (!mrt) fragmentCode = fragmentCode.replace(vertexVaryingRegex, "");

        vertexCode = replaceTextureSampler(vertexCode, useTexArray);
        fragmentCode = replaceTextureSampler(fragmentCode, useTexArray);

        // const vertexProcess = new WebGPU_GLSLProcess();
        // vertexProcess.process(vertexCode, textureNames);
        // vertexCode = vertexProcess.glslCode;

        // const fragmentProcess = new WebGPU_GLSLProcess();
        // fragmentProcess.process(fragmentCode, textureNames);
        // fragmentCode = fragmentProcess.glslCode;

        // 将所有 gl_VertexID 替换为 gl_VertexIndex
        vertexCode = vertexCode.replace(/gl_VertexID/g, "gl_VertexIndex");
        fragmentCode = fragmentCode.replace(/gl_VertexID/g, "gl_VertexIndex");

        // ssboBindings / imageBindings are populated by uniformString2 using the
        // same local binding counter that drives its own GLSL emission - this is
        // what the BindGroupLayout's getLayoutInfo will also produce after texture
        // culling, so layout and shader bindings stay aligned.
        const ssboBindings = new Map<string, { set: number, binding: number }>();
        const imageBindings = new Map<string, { set: number, binding: number, format: string, access: GPUStorageTextureAccess }>();
        const vertexSamplerParams = collectSamplerArguments(vertexCode, textureNames, useTexArray);
        const fragmentSamplerParams = collectSamplerArguments(fragmentCode, textureNames, useTexArray);
        const combinedDeclarations: string[] = vertexSamplerParams || fragmentSamplerParams ? [] : undefined;
        const uniformStrs = uniformString2(uniformMap, materialMap, useTexArray, collectionUniforms, checkSetNumber, appendSet, ssboBindings, imageBindings, combinedDeclarations);
        const combinedUniforms = combinedDeclarations?.join("\n");

        // Rewrite SSBO blocks in-place: prepend layout(std430, set, binding) to user-written buffer blocks.
        vertexCode = ssboStrings(ssboBindings, vertexCode);
        fragmentCode = ssboStrings(ssboBindings, fragmentCode);
        // Re-emit storage image declarations stripped earlier, now with proper layout.
        const vsStorageStrs = emitImageDeclarations(vsImagesExtract.images, imageBindings, shaderPassName);
        const fsStorageStrs = emitImageDeclarations(fsImagesExtract.images, imageBindings, shaderPassName);

        const glslVersion = "#version 450\n";

        let vertex = `${glslVersion}
${precision}

${defineStrs}

${attributeStrs}

${vertexSamplerParams ? combinedUniforms : uniformStrs}

${vsStorageStrs}

${vertexVaryingStrs}

${vsOnlyGlobalStrs}

${vertexCode}
`;

        let fragment = `${glslVersion}
${precision}

${fragmentOutStrs}

${additionDefineStrs}

${defineStrs}

${fragmentSamplerParams ? combinedUniforms : uniformStrs}

${fsStorageStrs}

${fragmentVaryingStrs}

${fragmentCode}
`;

        return {
            vertex,
            fragment,
            vertexSamplerParams,
            fragmentSamplerParams,
            appendNewUniform
        };

    }

    static proccessCompute(defines: string[], uniformCommandMaps: WebGPUCommandUniformMap[], uniformMaps: Map<number, WebGPUUniformPropertyBindingInfo[]>, node: ShaderNode, shaderName: string) {
        const engine = WebGPURenderEngine._instance;

        let defMap: { [key: string]: boolean } = {};
        for (const define of defines) {
            defMap[define] = true;
        }

        let code = node.toscript(defMap, []);

        let computeCode = code.join('\n');

        const defineStrs = defineString(defMap);

        const glslVersion = "#version 450\n";

        const ssboBindingMap = new Map<string, { set: number, binding: number }>();

        const getUniformDeclaration = (uniformMaps: Map<number, WebGPUUniformPropertyBindingInfo[]>, usedTex?: Map<string, { type: string, format?: string, access?: "readonly" | "writeonly" | "readwrite" }>, withSetBinding: boolean = true) => {
            let res = "";
            uniformMaps.forEach((value, set) => {
                let binding = 0;
                for (let uniform of value) {
                    switch (uniform.type) {
                        case WebGPUBindingInfoType.storageBuffer: {
                            let setIndex = set;
                            let bindingIndex = binding++;
                            ssboBindingMap.set(uniform.name, { set: setIndex, binding: bindingIndex });
                            break;
                        }
                        case WebGPUBindingInfoType.storageTexture:
                            {
                                let access = wgslAccessToGlsl(uniform.storageTexture.access);
                                let formatStr = uniform.format ? uniform.format : "rgba8";
                                res = withSetBinding
                                    ? `${res}layout(${formatStr}, set=${set}, binding=${binding++}) uniform ${access} image2D ${uniform.name};\n`
                                    : `${res}layout(${formatStr}) uniform ${access} image2D ${uniform.name};\n`;
                                break;
                            }
                        case WebGPUBindingInfoType.buffer: {
                            let commandMap = (LayaGL.renderDeviceFactory.createGlobalUniformMap(uniform.name) as WebGPUCommandUniformMap)
                            if (commandMap._hasUniformBuffer) {
                                let uniformMap = commandMap._idata;
                                res = `${res}${uniformMapString(uniformMap, uniform.name, uniform.set, binding++, true, new Map(), withSetBinding).code}\n`;
                            }
                            break;
                        }
                        case WebGPUBindingInfoType.texture: {
                            const textureName = removeBindingSuffix(uniform.name, "_Texture");

                            if (!usedTex || usedTex.has(textureName)) {
                                const textureType = getSamplerTextureType(uniform.texture.sampleType, uniform.texture.viewDimension);
                                res = withSetBinding
                                    ? `${res}layout(set=${set}, binding=${binding}) uniform ${textureType} ${textureName};\n`
                                    : `${res}uniform ${textureType} ${textureName};\n`;
                            }
                            binding += 2;
                            break;
                        }
                        default:
                            break;
                    }
                }
            });

            return res;
        }

        const uniformStr = getUniformDeclaration(uniformMaps, undefined, false);

        // // 为 ssbo 声明添加 set binding index
        // const preprocessCode = ssboStrings(ssboBindingMap, computeCode);

        let resCode = getComputeCode(glslVersion, defineStrs, uniformStr, computeCode);

        // 预处理
        let preprocessRes = engine.shaderCompiler.glslang.preprocess_compute(resCode, 'compute');
        if (!preprocessRes.success) {
            console.error(`WebGPUComputeShaderInstance ${shaderName} preprocess error:`, preprocessRes.info_log);
            return {};
        }

        // 移除 uniform 声明
        computeCode = computeCode.replace(uniformRegex, "");

        if (preprocessRes.uniforms.size > 0 || preprocessRes.ssbos.size > 0) {
            // 检查是否有新增的 uniform
            const exists = new Map<number, WebGPUUniformPropertyBindingInfo>();
            uniformMaps.forEach(properties => {
                for (let uniform of properties) {
                    // 当前 shader 中都是 匿名 ubo, 
                    // 新增的游离 uniform 不应与 ubo 中属性重名
                    // 因此这里不与 ubo 中每个属性值进行检测
                    exists.set(uniform.propertyId, uniform);
                }
            });

            // let toremove = [];

            // 保证至少存在一个map
            let additionMaps = uniformCommandMaps[0];

            let addNewUniform = false;
            let uniformNames = preprocessRes.uniforms.keys();
            for (let name of uniformNames) {
                let propertyId = Shader3D.propertyNameToID(name);
                if (!exists.has(propertyId)) {
                    // 添加新的 uniform
                    let info = preprocessRes.uniforms.get(name);
                    let type = info!.type;
                    let access = info!.access;

                    let arrayLength = getArrayLength(type);
                    if (arrayLength > 0) {
                        type = type.substring(0, type.lastIndexOf('['));
                        additionMaps.addShaderUniformArray(propertyId, name, getShaderDataType(type), arrayLength);
                    }
                    else {
                        additionMaps.addShaderUniform(propertyId, name, getShaderDataType(type), info);
                    }

                    addNewUniform = true;

                    // if (!glslTypeIsSampler(type)) {
                    // toremove.push(name);
                    // }
                }
            }
            let addNewSSBO = false;
            let ssboNames = preprocessRes.ssbos.keys();
            for (let name of ssboNames) {
                let propertyId = Shader3D.propertyNameToID(name);
                if (!exists.has(propertyId)) {
                    // 添加新的 ssbo

                    let shaderType = ShaderDataType.DeviceBuffer;

                    const access = preprocessRes.ssbos.get(name);
                    if (access == "readonly") {
                        shaderType = ShaderDataType.ReadOnlyDeviceBuffer;
                    }

                    additionMaps.addShaderUniform(propertyId, name, shaderType, { access });

                    addNewSSBO = true;
                }
                else {
                    let uniform = exists.get(propertyId)!;
                    const access = preprocessRes.ssbos.get(name);

                    switch (uniform.buffer.type) {
                        case "storage":
                            if (access == "readonly") {
                                // 访问类型不匹配
                                console.warn(`Shader ${shaderName} ssbo access type mismatch for ${name}`);
                            }
                            break;
                        case "read-only-storage":
                            if (access != "readonly") {
                                // 访问类型不匹配
                                console.warn(`Shader ${shaderName} ssbo access type mismatch for ${name}`);
                            }
                            break;
                        case "uniform":
                        default:
                            break;
                    }
                }
            }

            if (addNewUniform || addNewSSBO) {
                // const namesStr = toremove.join("|");
                // const removeRegex = new RegExp(`\\buniform\\s+(?:(?:lowp|mediump|highp)\\s+)?\\w+\\s+(?:${namesStr})\\b(?:\\s*\\[\\s*\\d+\\s*\\])?\\s*;`, "g");

                // 生成新的 resource
                uniformMaps.set(0, WebGPUBindGroupHelper.createBindPropertyInfoArrayByCommandMap(0, [additionMaps._stateName], true, true));
            }

            ssboBindingMap.clear();
            const newUniformStr = getUniformDeclaration(uniformMaps, preprocessRes.uniforms);
            computeCode = ssboStrings(ssboBindingMap, computeCode);

            resCode = getComputeCode(glslVersion, defineStrs, newUniformStr, computeCode);

            return {
                code: resCode,
                hasSampler: preprocessRes.samplers.size > 0
            };
        }

        // 移除 ssob 声明
        computeCode = ssboStrings(ssboBindingMap, computeCode);
        resCode = getComputeCode(glslVersion, defineStrs, getUniformDeclaration(uniformMaps), computeCode);

        return {
            code: resCode,
            hasSampler: preprocessRes.samplers.size > 0
        };
    }

}

function defineString(defines: { [key: string]: boolean }) {
    let res = "";

    for (const key in defines) {
        if (defines[key]) {
            res += `#define ${key}\n`;
        }
    }

    return res;
}

function attributeString(attributeMap: WebGPUAttributeMapType, nouseAttributeMap: WebGPUAttributeMapType) {
    let res = "";

    let location = 0;

    let attributeDefines = "";

    for (const key in attributeMap) {
        let type = getTypeString(attributeMap[key][1]);

        // todo
        if (key == "a_BoneIndices") {
            type = "uvec4";
        }

        location = attributeMap[key][0];
        if (type != "") {
            if (type == "mat4") {
                res = `${res}layout(location = ${location++}) in vec4 ${key}_0;\n`;
                res = `${res}layout(location = ${location++}) in vec4 ${key}_1;\n`;
                res = `${res}layout(location = ${location++}) in vec4 ${key}_2;\n`;
                res = `${res}layout(location = ${location}) in vec4 ${key}_3;\n`;

                attributeDefines = `${attributeDefines}#define ${key} mat4(${key}_0, ${key}_1, ${key}_2, ${key}_3)\n`;
            }
            else {
                res = `${res}layout(location = ${location}) in ${type} ${key};\n`;
            }
        }
    }

    for (const key in nouseAttributeMap) {//兼容gles可以有没有绑定的Attribute的方案
        let type = getTypeString(nouseAttributeMap[key][1]);
        let defaultValue = getTypeDefaultString(nouseAttributeMap[key][1]);
        // todo
        if (key == "a_BoneIndices") {
            type = "uvec4";
            defaultValue = "uvec4(0)"
        }

        nouseAttributeMap[key][0];
        if (type != "") {
            if (type == "mat4") {
                res = `${res}const vec4 ${key}_0 = vec4(0.0);\n`;
                res = `${res}const vec4 ${key}_1 = vec4(0.0);\n`;
                res = `${res}const vec4 ${key}_2 = vec4(0.0);\n`;
                res = `${res}const vec4 ${key}_3 = vec4(0.0);\n`;

                attributeDefines = `${attributeDefines}#define ${key} mat4(${key}_0, ${key}_1, ${key}_2, ${key}_3);\n`;
            }
            else {
                res = `${res}const ${type} ${key} =${defaultValue};\n`;
            }
        }
    }

    return `${res}
${attributeDefines}
`;
}

function uniformMapString(uniformMap: Map<number, UniformProperty>, name: string, set: number, bindOffset: number, skipTexture: boolean, collectUniforms: Map<string, CollectUniform>, withSetBinding: boolean = true) {
    let textureUniforms: UniformProperty[] = [];
    let blockUniforms: UniformProperty[] = [];

    uniformMap.forEach(uniform => {
        if (isSamplerType(uniform.uniformtype)) {
            textureUniforms.push(uniform);
        }
        else {
            blockUniforms.push(uniform);
        }
    });

    let res = "";
    let binding = bindOffset;
    if (blockUniforms.length > 0) {
        res = withSetBinding
            ? `${res}layout(std140, set=${set}, binding=${binding++}) uniform ${name} {`
            : `${res}layout(std140) uniform ${name} {`;

        for (let uniform of blockUniforms) {
            let uniformName = uniform.propertyName;
            if (uniform.arrayLength > 0) {
                let arrayLength = collectUniforms.get(uniformName)?.arrayLength || uniform.arrayLength;
                uniformName = `${uniformName}[${arrayLength}]`;
            }

            let typeStr = getTypeString(uniform.uniformtype);
            if (typeStr != "") {
                res = `${res}
    ${typeStr} ${uniformName};`;
            }

        }

        res = `${res}
};
`
    }

    if (!skipTexture && textureUniforms.length > 0) {
        for (let uniform of textureUniforms) {

            switch (uniform.uniformtype) {
                case ShaderDataType.Texture2D:
                    res = `${res}layout(set=${set}, binding=${binding++}) uniform texture2D ${uniform.propertyName}_Texture;
 layout(set=${set}, binding=${binding++}) uniform sampler ${uniform.propertyName}_Sampler;
`;
                    break;
                case ShaderDataType.TextureCube:
                    res = `${res}layout(set=${set}, binding=${binding++}) uniform texture2D ${uniform.propertyName}_Texture;
layout(set=${set}, binding=${binding++}) uniform sampler ${uniform.propertyName}_Sampler;
`;
                    break;
                // todo
                case ShaderDataType.Texture2DArray:
                case ShaderDataType.Texture3D:
                default:
                    break;
            }
        }
    }


    return {
        code: res,
        binding: binding
    }
}

function uniformString2(
    uniformSetMap: Map<number, WebGPUUniformPropertyBindingInfo[]>,
    materialMap: Map<number, UniformProperty>,
    usedTexSet: Set<string>,
    collectUniforms: Map<string, CollectUniform>,
    checkSetNumber: number,
    appendSet: number,
    ssboBindings?: Map<string, { set: number, binding: number }>,
    imageBindings?: Map<string, { set: number, binding: number, format: string, access: GPUStorageTextureAccess }>,
    combinedDeclarations?: string[]
) {
    let res = "";

    let samplerMap = new Map<string, WebGPUUniformPropertyBindingInfo>();

    uniformSetMap.forEach((value, key) => {
        let binding = 0;
        if (value.length > 0) {
            for (let uniform of value) {
                switch (uniform.type) {
                    case WebGPUBindingInfoType.storageBuffer:
                        // record set/binding aligned with this local counter (which is
                        // what the BindGroupLayout's getLayoutInfo will also see after
                        // texture culling). DO NOT use uniform.binding here - that value
                        // is computed pre-cull and may not match the layout entry index.
                        ssboBindings?.set(uniform.name, { set: uniform.set, binding });
                        binding++;
                        break;
                    case WebGPUBindingInfoType.storageTexture:
                        imageBindings?.set(uniform.name, {
                            set: uniform.set,
                            binding,
                            format: uniform.format ?? "rgba8",
                            access: uniform.storageTexture.access,
                        });
                        binding++;
                        break;
                    case WebGPUBindingInfoType.buffer:
                        {
                            let uniformMap = (LayaGL.renderDeviceFactory.createGlobalUniformMap(uniform.name) as WebGPUCommandUniformMap)._idata;
                            if (key == appendSet) {
                                uniformMap = materialMap;
                            }

                            const block = uniformMapString(uniformMap, uniform.name, uniform.set, binding++, true, collectUniforms).code;
                            res += block + "\n";
                            combinedDeclarations?.push(block);
                            break;
                        }
                    case WebGPUBindingInfoType.texture:
                        if (key < checkSetNumber || usedTexSet.has(uniform.name)) {

                            let textureName = removeBindingSuffix(uniform.name, "_Texture");
                            let collectUniform = collectUniforms.get(textureName);
                            if (collectUniform) {
                                uniform.texture.sampleType = uniform.texture.sampleType;
                                uniform.texture.viewDimension = collectUniform.demision || uniform.texture.viewDimension;
                            }

                            if (combinedDeclarations) {
                                const type = getSamplerTextureType(collectUniform?.samplerType || uniform.texture.sampleType, uniform.texture.viewDimension);
                                // glslang splits this uniform into the same consecutive texture and sampler slots.
                                combinedDeclarations.push(`layout(set=${uniform.set}, binding=${binding}) uniform ${type} ${textureName};`);
                            }
                            let textureType = getDimensionTextureType(uniform.texture?.viewDimension);

                            res = `${res}layout(set=${uniform.set}, binding=${binding++}) uniform ${textureType} ${uniform.name};\n`

                            let samplerName = removeBindingSuffix(uniform.name, "_Texture");

                            samplerMap.set(samplerName, uniform);

                        }
                        break;
                    case WebGPUBindingInfoType.sampler:
                        if (key < checkSetNumber || usedTexSet.has(uniform.name)) {
                            let sampler = "sampler";
                            let samplerName = removeBindingSuffix(uniform.name, "_Sampler");

                            let collectUniform = collectUniforms.get(samplerName);
                            if (collectUniform) {
                                if (collectUniform.samplerType == "depth") {
                                    uniform.sampler.type = "comparison";
                                }
                            }

                            res = `${res}layout(set=${uniform.set}, binding=${binding++}) uniform ${sampler} ${uniform.name};\n`;
                        }
                        break;
                    default:
                        break;
                }
            }
        }
    });

    let samplerDefStrs = "\n";
    samplerMap.forEach((uniform, key) => {
        let sampleType = collectUniforms.get(key)?.samplerType || uniform.texture.sampleType;
        let sampler = getSamplerTextureType(sampleType, uniform.texture.viewDimension);
        samplerDefStrs += `#define ${key} ${sampler}(${uniform.name}, ${key}_Sampler)\n`;
        uniform.texture.sampleType = sampleType;
    });

    return res + samplerDefStrs;
}


// GLSL has already been preprocessed and uniform declarations have been removed.
function collectSamplerArguments(source: string, textureNames: string[], usedTextures: Set<string>): boolean {
    const samplerParameter = /[(,]\s*(?:(?:const|in|lowp|mediump|highp)\s+)*sampler2D(?:\s+[A-Za-z_]\w*)?\s*(?=[,)])/;
    if (!samplerParameter.test(source)) return false;

    const identifiers = new Set(source.match(/\b[A-Za-z_]\w*\b/g));
    for (const name of textureNames) {
        if (identifiers.has(name)) {
            usedTextures.add(name + "_Texture");
            usedTextures.add(name + "_Sampler");
        }
    }
    return true;
}

function getVaryingRegex(ioType: string): RegExp {
    return new RegExp(`(?:(flat|smooth|noperspective)\\s+)?${ioType}\\s+(?:(lowp|mediump|highp)\\s+)?(\\w+)\\s+(\\w+)\\s*;`, 'g');
}

const vertexVaryingRegex = getVaryingRegex("out");
const fragmentVaryingRegex = getVaryingRegex("in");

function findVaryings(source: string, regex: RegExp): string[] {
    let varyings: string[] = [];
    let result;

    while ((result = regex.exec(source)) !== null) {
        // 修饰符
        const interpolation = result[1] ? `${result[1]} ` : '';
        // 判断是否有精度限定符
        const precision = result[2] ? `${result[2]} ` : '';
        const type = result[3].trim();
        const name = result[4].trim();

        varyings.push(`${interpolation} ${precision} ${type} ${name};`);
    }

    return varyings;
}

function varyingString(varyings: string[], io: string) {

    let res = "";
    for (let i = 0; i < varyings.length; i++) {
        res += `layout(location = ${i}) ${io} ${varyings[i]}\n`;
    }
    return res;

}

function executeVaryings(fsSource: string, vsSource: string) {

    let vertexVaryings = findVaryings(vsSource, vertexVaryingRegex);
    let fragmentVaryings = findVaryings(fsSource, fragmentVaryingRegex);

    let varyings = vertexVaryings.filter(item => fragmentVaryings.includes(item));

    // 只在 VS 中存在的 varying，需要声明为全局变量以避免赋值报错
    let vsOnlyVaryings = vertexVaryings.filter(item => !fragmentVaryings.includes(item));

    return { varyings, vsOnlyVaryings };

}

function fragmentOutString(source: string) {
    // Legacy single-output interface. MRT declarations are extracted by ShaderMRT.
    return "layout(location = 0) out vec4 pc_fragColor;"
}

/**
 * 
 * @param source 
 * @out usedTexSet 
 * @returns 
 */
function replaceTextureSampler(source: string, usedTexSet: Set<string>) {

    const textureRegx = /texture\s*\(\s*([\w_]+)\s*,\s*([^)]*)\s*\)/g;
    let newSource = source.replace(textureRegx, (match, textureName, uvName) => {
        usedTexSet.add(`${textureName}_Texture`);
        usedTexSet.add(`${textureName}_Sampler`);
        return match;
        return `texture(sampler2D(${textureName}_Texture, ${textureName}_Sampler), ${uvName})`;
    });

    const textureProjRegx = /textureProj\s*\(\s*([\w_]+)\s*,\s*([^)]*)\s*\)/g;
    newSource = newSource.replace(textureProjRegx, (match, textureName, uvName) => {
        usedTexSet.add(`${textureName}_Texture`);
        usedTexSet.add(`${textureName}_Sampler`);
        return match;
        return `textureProj(sampler2D(${textureName}_Texture, ${textureName}_Sampler), ${uvName})`;
    });

    const textureLodRegx = /textureLod\s*\(\s*([\w_]+)\s*,\s*([^,]+)\s*,\s*([^)]*)\s*\)/g;
    newSource = newSource.replace(textureLodRegx, (match, textureName, uvName, lodName) => {
        usedTexSet.add(`${textureName}_Texture`);
        usedTexSet.add(`${textureName}_Sampler`);
        return match;
        return `textureLod(sampler2D(${textureName}_Texture, ${textureName}_Sampler), ${uvName}, ${lodName})`;
    });

    const textureProjLodRegx = /textureProjLod\s*\(\s*([\w_]+)\s*,\s*([^,]+)\s*,\s*([^)]*)\s*\)/g;
    newSource = newSource.replace(textureProjLodRegx, (match, textureName, uvName, lodName) => {
        usedTexSet.add(`${textureName}_Texture`);
        usedTexSet.add(`${textureName}_Sampler`);
        return match;
        return `textureProjLod(sampler2D(${textureName}_Texture, ${textureName}_Sampler), ${uvName}, ${lodName})`;
    });

    const textureGradRegx = /textureGrad\s*\(\s*([\w_]+)\s*,\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^)]*)\s*\)/g;
    newSource = newSource.replace(textureGradRegx, (match, textureName, uvName, ddxName, ddyName) => {
        usedTexSet.add(`${textureName}_Texture`);
        usedTexSet.add(`${textureName}_Sampler`);
        return match;
        return `textureGrad(sampler2D(${textureName}_Texture, ${textureName}_Sampler), ${uvName}, ${ddxName}, ${ddyName})`;
    });

    const textureProjGradRegx = /textureProjGrad\s*\(\s*([\w_]+)\s*,\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^)]*)\s*\)/g;
    newSource = newSource.replace(textureProjGradRegx, (match, textureName, uvName, ddxName, ddyName) => {
        usedTexSet.add(`${textureName}_Texture`);
        usedTexSet.add(`${textureName}_Sampler`);
        return match;
        return `textureProjGrad(sampler2D(${textureName}_Texture, ${textureName}_Sampler), ${uvName}, ${ddxName}, ${ddyName})`;
    });
    return newSource;
}

function additionDefineString() {

    return `
#define MAX_LIGHT_COUNT ${Config3D.maxLightCount}
#define MAX_LIGHT_COUNT_PER_CLUSTER ${Config3D._maxAreaLightCountPerClusterAverage}
#define CLUSTER_X_COUNT ${Config3D.lightClusterCount.x}
#define CLUSTER_Y_COUNT ${Config3D.lightClusterCount.y}
#define CLUSTER_Z_COUNT ${Config3D.lightClusterCount.z}
#define MORPH_MAX_COUNT ${Config3D.maxMorphTargetCount}
#define SHADER_CAPAILITY_LEVEL ${LayaGL.renderEngine.getParams(RenderParams.SHADER_CAPAILITY_LEVEL)}
`

}

// todo
function getSamplerTextureType(type: GPUTextureSampleType = "float", dimension: GPUTextureViewDimension = "2d") {
    if (dimension == "2d") {
        switch (type) {
            case "depth":
                return "sampler2DShadow";
            case "float":
            case "unfilterable-float":
            case "sint":
            case "uint":
            default:
                return "sampler2D";
        }
    }
    else if (dimension == "cube") {
        switch (type) {
            case "depth":
                return "samplerCubeShadow";
            default:
                return "samplerCube";
        }
    }
    else if (dimension == "2d-array") {
        switch (type) {
            case "depth":
                return "sampler2DArrayShadow";
            default:
                return "sampler2DArray";
        }
    }
    else if (dimension == "3d") {
        switch (type) {
            case "depth":
                return "sampler3DShadow";
            default:
                return "sampler3D";
        }
    }
    else if (dimension == "cube-array") {
        switch (type) {
            case "depth":
                return "samplerCubeArrayShadow";
            default:
                return "samplerCubeArray";
        }
    }
    else if (dimension == "1d") {
        switch (type) {
            case "depth":
                return "sampler1DShadow";
            default:
                return "sampler1D";
        }
    }
    else {
        return "sampler2D";
    }
}

function getDimensionTextureType(type: GPUTextureViewDimension) {
    switch (type) {
        case "1d":
            return "texture1D";
        case "2d":
            return "texture2D";
        case "2d-array":
            return "texture2DArray";
        case "cube":
            return "textureCube";
        case "cube-array":
            return "textureCubeArray";
        case "3d":
            return "texture3D";
        default:
            return "texture2D";
    }
}

function getShaderDataType(type: string) {
    // todo types
    switch (type) {
        case "float":
            return ShaderDataType.Float;
        case "int":
        case "uint":
            return ShaderDataType.Int;
        case "bool":
            return ShaderDataType.Bool;
        case "vec2":
            return ShaderDataType.Vector2;
        case "vec3":
            return ShaderDataType.Vector3;
        case "vec4":
            return ShaderDataType.Vector4;
        case "mat3":
            return ShaderDataType.Matrix3x3;
        case "mat4":
            return ShaderDataType.Matrix4x4;
        case "sampler2D":
            return ShaderDataType.Texture2D;
        case "samplerCube":
            return ShaderDataType.TextureCube;
        case "sampler2DArray":
            return ShaderDataType.Texture2DArray;
        case "image2D":
            return ShaderDataType.StorageTexture2D;
        default:
            return ShaderDataType.None;
    }
}

function wgslAccessToGlsl(access: GPUStorageTextureAccess) {
    switch (access) {
        case "read-only":
            return "readonly";
        case "read-write":
            return "";
        case "write-only":
        default:
            return "writeonly";
    }
}

function glslTypeIsSampler(type: string) {
    switch (type) {
        case "sampler2D":
        case "samplerCube":
        case "sampler2DArray":
        case "sampler3D":
        case "samplerCubeArray":
        case "sampler1D":
        case "sampler2DShadow":
        case "samplerCubeShadow":
        case "sampler2DArrayShadow":
        case "sampler3DShadow":
        case "samplerCubeArrayShadow":
        case "sampler1DShadow":
            return true;
        default:
            return false;
    }
}

function getArrayLength(name: string): number {
    let endPos = name.lastIndexOf(']');
    let startPos = name.lastIndexOf('[');

    if (startPos != -1 && endPos == name.length - 1) {
        let arrayLengthStr = name.slice(startPos + 1, endPos);
        let arrayLength = parseInt(arrayLengthStr);

        if (!isNaN(arrayLength) && arrayLength > 0) {
            return arrayLength;
        }
    }
    return 0;
}

function getComputeCode(glslVersion: string, defineStrs: string, uniformStr: string, computeCode: string) {
    return `${glslVersion}

layout(std140, column_major) uniform;
layout(std430, column_major) buffer;

${defineStrs}

${uniformStr}

${computeCode}
`
}

function wrapVertexMain(source: string) {
    let userMain = "laya_VertexMain";
    while (source.includes(userMain)) userMain += "_";
    const body = source.replace(/\bvoid\s+main\s*\(\s*(?:void\s*)?\)/g, `void ${userMain}()`);
    // The backend calls main_vs. Convert the final position even when the user's main returns early.
    return `${body}
void main_vs() {
    ${userMain}();
    gl_Position.z = (gl_Position.z + gl_Position.w) * 0.5;
}`;
}


const ssboRegexCompat =
    /((?:layout\s*\([^)]*\)\s*)*)\s*((?:(?:readonly|writeonly|coherent|volatile|restrict)\s+)*)buffer\s+([A-Za-z_]\w*)\s*\{([\s\S]*?)\}\s*([A-Za-z_]\w*)?\s*;/g;
function ssboStrings(ssboBindingMap: Map<string, { set: number, binding: number }>, code: string) {
    code = code.replace(ssboRegexCompat, (match, layoutStr, readonlyStr, blockName, body, instanceName) => {
        let bindingInfo = ssboBindingMap.get(blockName);
        if (bindingInfo) {
            let newLayoutStr = `layout(std430, set = ${bindingInfo.set}, binding = ${bindingInfo.binding}) `;
            // writeonly 转换为 readwrite
            if (readonlyStr.startsWith("writeonly")) {
                readonlyStr = " ";
            }
            return `${newLayoutStr}${readonlyStr}buffer ${blockName} {${body}} ${instanceName || ""};\n`
        }
        else {
            return "";
        }
    });

    return code;
}
