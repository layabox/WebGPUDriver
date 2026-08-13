/**
 * Huawei WebGE vendor feature for creating shader modules from Vulkan GLSL.
 * This is not part of the WebGPU standard and must remain isolated in the
 * WebGPU driver.
 * @internal
 */
export const WEBGE_GLSL_SUPPORT = "webge-glsl-support" as GPUFeatureName;

/** @internal */
export type WebGEGLSLShaderStage = "vertex" | "fragment";

/** @internal */
interface WebGEGLSLShaderModuleDescriptor {
    label?: string;
    glsl: string;
    stage: GPUShaderStageFlags;
}

/**
 * Requests the vendor feature only when it is advertised by the adapter.
 * @internal
 */
export function requestWebGEGLSLSupport(adapter: GPUAdapter, descriptor: GPUDeviceDescriptor): boolean {
    if (!adapter.features.has(WEBGE_GLSL_SUPPORT)) {
        return false;
    }

    const requiredFeatures = Array.from(descriptor.requiredFeatures || []);
    if (requiredFeatures.indexOf(WEBGE_GLSL_SUPPORT) === -1) {
        requiredFeatures.push(WEBGE_GLSL_SUPPORT);
    }
    descriptor.requiredFeatures = requiredFeatures;
    return true;
}

/** @internal */
export function isWebGEGLSLSupportEnabled(device: GPUDevice): boolean {
    return device.features.has(WEBGE_GLSL_SUPPORT);
}

/**
 * Creates a Huawei WebGE render shader module from Vulkan GLSL. The string
 * stage type intentionally prevents stage 0 and combined stage flags, both of
 * which are invalid for this vendor descriptor.
 * @internal
 */
export function createWebGEGLSLShaderModule(
    device: GPUDevice,
    glsl: string,
    stage: WebGEGLSLShaderStage,
    label?: string
): GPUShaderModule {
    const descriptor: WebGEGLSLShaderModuleDescriptor = {
        label,
        glsl,
        stage: stage === "vertex" ? GPUShaderStage.VERTEX : GPUShaderStage.FRAGMENT
    };

    return device.createShaderModule(descriptor as unknown as GPUShaderModuleDescriptor);
}
