const byDevice = new WeakMap();

function getColorBlitWGSL(invertY: boolean) {
    const uvY = invertY ? '1.0 - uv.y' : 'uv.y';
    return `
        @group(0) @binding(0) var srcSampler: sampler;
        @group(0) @binding(1) var srcTexture: texture_2d<f32>;

        struct VSOutput {
            @builtin(position) position: vec4f,
            @location(0) texcoord: vec2f,
        };

        @vertex fn vs(@builtin(vertex_index) vertexIndex: u32) -> VSOutput {
            var pos = array<vec2f, 3>(
                vec2f(-1.0, -1.0),
                vec2f(-1.0,  3.0),
                vec2f( 3.0, -1.0),
            );
            var vsOutput: VSOutput;
            let xy = pos[vertexIndex];
            vsOutput.position = vec4f(xy, 0.0, 1.0);
            vsOutput.texcoord = xy * vec2f(0.5, -0.5) + vec2f(0.5);
            return vsOutput;
        }

        @fragment fn fs(fsInput: VSOutput) -> @location(0) vec4f {
            let uv = fsInput.texcoord;
            return textureSample(srcTexture, srcSampler, vec2f(uv.x, ${uvY}));
        }
    `;
}

function getDepthBlitWGSL(invertY: boolean, msaa: boolean) {
    const yExpr = invertY
        ? 'i32(dims.y) - 1 - coord.y'
        : 'coord.y';
    if (msaa) {
        return `
        @group(0) @binding(0) var srcTexture: texture_depth_multisampled_2d;

        struct VSOutput {
            @builtin(position) position: vec4f,
        };

        @vertex fn vs(@builtin(vertex_index) vertexIndex: u32) -> VSOutput {
            var pos = array<vec2f, 3>(
                vec2f(-1.0, -1.0),
                vec2f(-1.0,  3.0),
                vec2f( 3.0, -1.0),
            );
            var vsOutput: VSOutput;
            vsOutput.position = vec4f(pos[vertexIndex], 0.0, 1.0);
            return vsOutput;
        }

        @fragment fn fs(fsInput: VSOutput) -> @builtin(frag_depth) f32 {
            let coord = vec2i(fsInput.position.xy);
            let dims = textureDimensions(srcTexture);
            return textureLoad(srcTexture, vec2i(coord.x, ${yExpr}), 0);
        }
    `;
    }
    return `
        @group(0) @binding(0) var srcTexture: texture_depth_2d;

        struct VSOutput {
            @builtin(position) position: vec4f,
        };

        @vertex fn vs(@builtin(vertex_index) vertexIndex: u32) -> VSOutput {
            var pos = array<vec2f, 3>(
                vec2f(-1.0, -1.0),
                vec2f(-1.0,  3.0),
                vec2f( 3.0, -1.0),
            );
            var vsOutput: VSOutput;
            vsOutput.position = vec4f(pos[vertexIndex], 0.0, 1.0);
            return vsOutput;
        }

        @fragment fn fs(fsInput: VSOutput) -> @builtin(frag_depth) f32 {
            let coord = vec2i(fsInput.position.xy);
            let dims = textureDimensions(srcTexture, 0);
            return textureLoad(srcTexture, vec2i(coord.x, ${yExpr}), 0);
        }
    `;
}

/**
 * 兼容 WebGL 的 blitFramebuffer 功能
 * 通过 render pass + 全屏三角形实现颜色和深度的拷贝，支持 invertY
 * @param device GPUDevice
 * @param srcColorTexture 源颜色纹理
 * @param dstColorTexture 目标颜色纹理（GPUTexture）
 * @param dstColorFormat 目标颜色格式（GPUTextureFormat）
 * @param srcDepthTexture 源深度纹理（可选）
 * @param dstDepthTexture 目标深度纹理（可选，GPUTexture）
 * @param dstDepthFormat 目标深度格式（可选，GPUTextureFormat）
 * @param width 拷贝宽度
 * @param height 拷贝高度
 * @param invertY 是否翻转Y轴
 * @param commandEncoder 可选，传入时仅录制命令，由调用方提交
 */
export function blitFramebuffer(
    device: GPUDevice,
    srcColorTexture: GPUTexture,
    dstColorTexture: GPUTexture,
    dstColorFormat: GPUTextureFormat,
    srcDepthTexture: GPUTexture | null,
    dstDepthTexture: GPUTexture | null,
    dstDepthFormat: GPUTextureFormat | null,
    width: number,
    height: number,
    invertY: boolean,
    commandEncoder?: GPUCommandEncoder
): void {
    let perDeviceInfo = byDevice.get(device);
    if (!perDeviceInfo) {
        perDeviceInfo = {
            colorSampler: null,
            colorPipelines: {},
            depthPipelines: {},
        };
        byDevice.set(device, perDeviceInfo);
    }

    if (!perDeviceInfo.colorSampler) {
        perDeviceInfo.colorSampler = device.createSampler({
            minFilter: 'nearest',
            magFilter: 'nearest',
        });
    }
    const colorSampler = perDeviceInfo.colorSampler;

    const encoder = commandEncoder || device.createCommandEncoder({ label: 'blitFramebuffer encoder' });

    // 颜色拷贝
    {
        const key = `${dstColorFormat}_${invertY}`;
        if (!perDeviceInfo.colorPipelines[key]) {
            const module = device.createShaderModule({
                label: `blitFramebuffer color module (invertY=${invertY})`,
                code: getColorBlitWGSL(invertY),
            });
            perDeviceInfo.colorPipelines[key] = device.createRenderPipeline({
                label: `blitFramebuffer color pipeline`,
                layout: 'auto',
                vertex: { module, entryPoint: 'vs' },
                fragment: {
                    module,
                    entryPoint: 'fs',
                    targets: [{ format: dstColorFormat }],
                },
            });
        }
        const pipeline = perDeviceInfo.colorPipelines[key];

        const bindGroup = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: colorSampler },
                { binding: 1, resource: srcColorTexture.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
            ],
        });

        const pass = encoder.beginRenderPass({
            label: 'blitFramebuffer color pass',
            colorAttachments: [{
                view: dstColorTexture.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
                loadOp: 'clear',
                storeOp: 'store',
            }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.draw(3);
        pass.end();
    }

    // 深度拷贝
    if (srcDepthTexture && dstDepthTexture && dstDepthFormat) {
        const srcDepthMSAA = srcDepthTexture.sampleCount > 1;
        const key = `${dstDepthFormat}_${invertY}_msaa${srcDepthMSAA}`;
        if (!perDeviceInfo.depthPipelines[key]) {
            const module = device.createShaderModule({
                label: `blitFramebuffer depth module (invertY=${invertY}, msaa=${srcDepthMSAA})`,
                code: getDepthBlitWGSL(invertY, srcDepthMSAA),
            });
            perDeviceInfo.depthPipelines[key] = device.createRenderPipeline({
                label: `blitFramebuffer depth pipeline`,
                layout: 'auto',
                vertex: { module, entryPoint: 'vs' },
                fragment: {
                    module,
                    entryPoint: 'fs',
                    targets: [],
                },
                depthStencil: {
                    format: dstDepthFormat,
                    depthWriteEnabled: true,
                    depthCompare: 'always',
                },
            });
        }
        const pipeline = perDeviceInfo.depthPipelines[key];

        const bindGroup = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: srcDepthTexture.createView({ aspect: 'depth-only' }) },
            ],
        });

        const hasStencil = dstDepthFormat === 'depth24plus-stencil8'
            || dstDepthFormat === 'depth32float-stencil8';

        const depthStencilAttachment: GPURenderPassDepthStencilAttachment = {
            view: dstDepthTexture.createView(),
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
            depthClearValue: 1.0,
        };
        if (hasStencil) {
            depthStencilAttachment.stencilLoadOp = 'load';
            depthStencilAttachment.stencilStoreOp = 'store';
        }

        const pass = encoder.beginRenderPass({
            label: 'blitFramebuffer depth pass',
            colorAttachments: [],
            depthStencilAttachment,
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.draw(3);
        pass.end();
    }

    if (!commandEncoder) device.queue.submit([encoder.finish()]);
}
