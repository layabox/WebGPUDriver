//https://github.com/greggman/webgpu-utils

/**
 * 是否是TypedArray
 * @param arr 
 */
const isTypedArray = (arr: any) =>
    arr && typeof arr.length === 'number' && arr.buffer instanceof ArrayBuffer && typeof arr.byteLength === 'number';

function guessTextureBindingViewDimensionForTexture(texture: GPUTexture): GPUTextureViewDimension {
    switch (texture.dimension) {
        case '1d':
            return '1d';
        case '3d':
            return '3d';
        default: // to shut up TS
        case '2d':
            return texture.depthOrArrayLayers > 1 ? '2d-array' : '2d';
    }
}

function normalizeGPUExtent3Dict(size: GPUExtent3DDict) {
    return [size.width, size.height || 1, size.depthOrArrayLayers || 1];
}

/**
 * Converts a `GPUExtent3D` into an array of numbers
 *
 * `GPUExtent3D` has two forms `[width, height?, depth?]` or
 * `{width: number, height?: number, depthOrArrayLayers?: number}`
 *
 * You pass one of those in here and it returns an array of 3 numbers
 * so that your code doesn't have to deal with multiple forms.
 *
 * @param size
 * @returns an array of 3 numbers, [width, height, depthOrArrayLayers]
 */
export function normalizeGPUExtent3D(size: GPUExtent3D): number[] {
    return (Array.isArray(size) || isTypedArray(size))
        ? [...(size as Iterable<number>), 1, 1].slice(0, 3)
        : normalizeGPUExtent3Dict(size as GPUExtent3DDict);
}

/**
 * Given a GPUExtent3D returns the number of mip levels needed
 *
 * @param size
 * @returns number of mip levels needed for the given size
 */
export function numMipLevels(size: GPUExtent3D, dimension?: GPUTextureDimension) {
    const sizes = normalizeGPUExtent3D(size);
    const maxSize = Math.max(...sizes.slice(0, dimension === '3d' ? 3 : 2));
    return 1 + Math.log2(maxSize) | 0;
}

function getMipmapGenerationWGSL(textureBindingViewDimension: GPUTextureViewDimension) {
    let textureSnippet;
    let sampleSnippet;
    switch (textureBindingViewDimension) {
        case '2d':
            textureSnippet = 'texture_2d<f32>';
            sampleSnippet = 'textureSampleLevel(ourTexture, ourSampler, uv, 0.0)';
            break;
        case '2d-array':
            textureSnippet = 'texture_2d_array<f32>';
            sampleSnippet = `
          textureSampleLevel(
              ourTexture,
              ourSampler,
              uv,
              layer, 0.0)`;
            break;
        case 'cube':
            textureSnippet = 'texture_cube<f32>';
            sampleSnippet = `
          textureSampleLevel(
              ourTexture,
              ourSampler,
              faceMat[layer] * vec3f(fract(uv), 1), 0.0)`;
            break;
        case 'cube-array':
            textureSnippet = 'texture_cube_array<f32>';
            sampleSnippet = `
          textureSampleLevel(
              ourTexture,
              ourSampler,
              faceMat[layer % 6u] * vec3f(fract(uv), 1), layer / 6u, 0.0)`;
            break;
        default:
            throw new Error(`unsupported view: ${textureBindingViewDimension}`);
    }
    return `
        const faceMat = array(
          mat3x3f( 0,  0,  -2,  0, -2,   0,  1,  1,   1),   // pos-x
          mat3x3f( 0,  0,   2,  0, -2,   0, -1,  1,  -1),   // neg-x
          mat3x3f( 2,  0,   0,  0,  0,   2, -1,  1,  -1),   // pos-y
          mat3x3f( 2,  0,   0,  0,  0,  -2, -1, -1,   1),   // neg-y
          mat3x3f( 2,  0,   0,  0, -2,   0, -1,  1,   1),   // pos-z
          mat3x3f(-2,  0,   0,  0, -2,   0,  1,  1,  -1));  // neg-z

        struct VSOutput {
          @builtin(position) position: vec4f,
          @location(0) texcoord: vec2f,
          @location(1) @interpolate(flat) layer: u32,
        };

        @vertex fn vs(
          @builtin(vertex_index) vertexIndex : u32,
          @builtin(instance_index) layer : u32
        ) -> VSOutput {
          var pos = array<vec2f, 3>(
            vec2f(-1.0, -1.0),
            vec2f(-1.0,  3.0),
            vec2f( 3.0, -1.0),
          );

          var vsOutput: VSOutput;
          let xy = pos[vertexIndex];
          vsOutput.position = vec4f(xy, 0.0, 1.0);
          vsOutput.texcoord = xy * vec2f(0.5, -0.5) + vec2f(0.5);
          vsOutput.layer = layer;
          return vsOutput;
        }

        @group(0) @binding(0) var ourSampler: sampler;
        @group(0) @binding(1) var ourTexture: ${textureSnippet};

        fn sampleAt(uv: vec2f, layer: u32) -> vec4f {
          return ${sampleSnippet};
        }

        @fragment fn fs(fsInput: VSOutput) -> @location(0) vec4f {
          return sampleAt(fsInput.texcoord, fsInput.layer);
        }

        // Floor-halving an odd axis covers up to three source texels per pixel.
        // Weight their overlap so the last row/column contributes to the mip.
        // Sampling texel centers retains the format's sRGB decode/encode behavior.
        @fragment fn fsArea(fsInput: VSOutput) -> @location(0) vec4f {
          let sourceSize = vec2f(textureDimensions(ourTexture, 0));
          let targetSize = max(floor(sourceSize * 0.5), vec2f(1.0));
          let pixel = floor(fsInput.position.xy);
          let start = pixel * sourceSize / targetSize;
          let end = (pixel + 1.0) * sourceSize / targetSize;
          let origin = floor(start);
          var color = vec4f(0.0);
          for (var y = 0; y < 3; y++) {
            for (var x = 0; x < 3; x++) {
              let texel = origin + vec2f(f32(x), f32(y));
              let overlap = max(vec2f(0.0), min(end, texel + 1.0) - max(start, texel));
              let weight = overlap.x * overlap.y;
              if (weight > 0.0) {
                color += sampleAt((texel + 0.5) / sourceSize, fsInput.layer) * weight;
              }
            }
          }
          let area = end - start;
          return color / (area.x * area.y);
        }
      `;
}

interface MipmapPassInfo {
    pipeline: GPURenderPipeline;
    descriptor: GPURenderPassDescriptor;
    bindGroup: GPUBindGroup;
    layer: number;
}

interface MipmapTextureInfo {
    passes: MipmapPassInfo[];
}

interface MipmapDeviceInfo {
    sampler: GPUSampler;
    pipelineByFormatAndView: Map<string, GPURenderPipeline>;
    moduleByViewType: Map<GPUTextureViewDimension, GPUShaderModule>;
    textures: WeakMap<GPUTexture, Map<GPUTextureViewDimension, MipmapTextureInfo>>;
}

// GPUTexture identity changes on recreation. Weak keys keep these caches from
// retaining textures or devices after their owners release them.
const byDevice = new WeakMap<GPUDevice, MipmapDeviceInfo>();

/**
 * Generates mip levels from level 0 to the last mip for an existing texture
 *
 * The texture must be single-sampled, filterable and color-renderable, with
 * TEXTURE_BINDING and RENDER_ATTACHMENT usage and allocated mip levels.
 * All mip passes are submitted together. Use encodeMipmaps to control submission.
 *
 * @param device A GPUDevice
 * @param texture The texture to create mips for
 * @param textureBindingViewDimension This is only needed in compatibility mode
 *   and it is only needed when the texture is going to be used as a cube map.
 */
export function genMipmap(
    device: GPUDevice,
    texture: GPUTexture,
    textureBindingViewDimension?: GPUTextureViewDimension) {
    if (texture.mipLevelCount <= 1) return;
    const encoder = device.createCommandEncoder({ label: 'mip gen encoder' });
    encodeMipmaps(device, encoder, texture, textureBindingViewDimension);
    device.queue.submit([encoder.finish()]);
}

/**
 * Records mip generation into an existing encoder without finishing or submitting
 * it. End any active pass before calling. Each mip uses a separate render pass
 * so the previous mip can transition from an attachment to a sampled texture.
 * The texture requirements are the same as genMipmap.
 */
export function encodeMipmaps(
    device: GPUDevice,
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    textureBindingViewDimension?: GPUTextureViewDimension) {
    if (texture.mipLevelCount <= 1) return;
    const dimension = textureBindingViewDimension || guessTextureBindingViewDimensionForTexture(texture);
    const info = getMipmapTextureInfo(device, texture, dimension);
    for (const step of info.passes) {
        const pass = encoder.beginRenderPass(step.descriptor);
        pass.setPipeline(step.pipeline);
        pass.setBindGroup(0, step.bindGroup);
        // firstInstance supplies a stable layer index without queue.writeBuffer.
        pass.draw(3, 1, 0, step.layer);
        pass.end();
    }
}

function getMipmapTextureInfo(
    device: GPUDevice,
    texture: GPUTexture,
    textureBindingViewDimension: GPUTextureViewDimension): MipmapTextureInfo {
    let perDeviceInfo = byDevice.get(device);
    if (!perDeviceInfo) {
        perDeviceInfo = {
            sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }),
            pipelineByFormatAndView: new Map(),
            moduleByViewType: new Map(),
            textures: new WeakMap(),
        };
        byDevice.set(device, perDeviceInfo);
    }
    let textureInfos = perDeviceInfo.textures.get(texture);
    if (!textureInfos) {
        textureInfos = new Map();
        perDeviceInfo.textures.set(texture, textureInfos);
    }
    const cached = textureInfos.get(textureBindingViewDimension);
    if (cached) return cached;

    const { sampler, pipelineByFormatAndView, moduleByViewType } = perDeviceInfo;
    let module = moduleByViewType.get(textureBindingViewDimension);
    if (!module) {
        const code = getMipmapGenerationWGSL(textureBindingViewDimension);
        module = device.createShaderModule({
            label: `mipLevelGeneration for ${textureBindingViewDimension}`,
            code,
        });
        moduleByViewType.set(textureBindingViewDimension, module);
    }

    const shaderModule = module;
    const getPipeline = (areaFilter: boolean): GPURenderPipeline => {
        const entryPoint = areaFilter ? 'fsArea' : 'fs';
        const id = `${texture.format}.${textureBindingViewDimension}.${entryPoint}`;
        let pipeline = pipelineByFormatAndView.get(id);
        if (!pipeline) {
            pipeline = device.createRenderPipeline({
                label: `mipLevelGenerator for ${id}`,
                layout: 'auto',
                vertex: { module: shaderModule, entryPoint: 'vs' },
                fragment: { module: shaderModule, entryPoint, targets: [{ format: texture.format }] },
            });
            pipelineByFormatAndView.set(id, pipeline);
        }
        return pipeline;
    };
    const info: MipmapTextureInfo = { passes: [] };
    // For ordinary 2D textures, each mip view serves both as the previous pass's
    // attachment and the next pass's sampled view.
    const views = new Map<string, GPUTextureView>();
    const bindGroups = new Map<string, GPUBindGroup>();
    const getView = (dimension: GPUTextureViewDimension, mip: number, layer: number): GPUTextureView => {
        const key = `${dimension}.${mip}.${layer}`;
        let view = views.get(key);
        if (!view) {
            view = texture.createView({
                dimension,
                baseMipLevel: mip,
                mipLevelCount: 1,
                baseArrayLayer: layer < 0 ? 0 : layer,
                arrayLayerCount: layer < 0 ? undefined : 1,
            });
            views.set(key, view);
        }
        return view;
    };
    for (let baseMipLevel = 1; baseMipLevel < texture.mipLevelCount; baseMipLevel++) {
        const sourceWidth = Math.max(1, texture.width >> (baseMipLevel - 1));
        const sourceHeight = Math.max(1, texture.height >> (baseMipLevel - 1));
        // Exact halves (including 1xN tails) need only one bilinear sample.
        const pipeline = getPipeline((sourceWidth > 1 && sourceWidth % 2 !== 0)
            || (sourceHeight > 1 && sourceHeight % 2 !== 0));
        const layout = pipeline.getBindGroupLayout(0);
        for (let baseArrayLayer = 0; baseArrayLayer < texture.depthOrArrayLayers; baseArrayLayer++) {
            const sourceLayer = textureBindingViewDimension === '2d' ? baseArrayLayer : -1;
            const key = `${baseMipLevel}.${sourceLayer}`;
            let bindGroup = bindGroups.get(key);
            if (!bindGroup) {
                bindGroup = device.createBindGroup({
                    layout,
                    entries: [
                        { binding: 0, resource: sampler },
                        { binding: 1, resource: getView(textureBindingViewDimension, baseMipLevel - 1, sourceLayer) },
                    ],
                });
                bindGroups.set(key, bindGroup);
            }
            const view = getView('2d', baseMipLevel, baseArrayLayer);
            const descriptor: GPURenderPassDescriptor = {
                label: 'mip gen renderPass',
                colorAttachments: [
                    {
                        view,
                        loadOp: 'clear',
                        storeOp: 'store',
                    },
                ],
            };

            info.passes.push({ pipeline, descriptor, bindGroup, layer: baseArrayLayer });
        }
    }
    textureInfos.set(textureBindingViewDimension, info);
    return info;
}
