import { WasmAdapter } from "../../../../utils/WasmAdapter";
import type { GLSLForVulkanGenerator } from "../GLSLForVulkanGenerator";

/** @internal */
export type WebGPUTranslatedStages = { vertex: string | ArrayBuffer, fragment: string | ArrayBuffer };
type TranslationResult = WebGPUTranslatedStages | { error: string } | null;

/** @internal Lazily shares a single translation worker across a device's render shaders. */
export class WebGPUShaderTranslationWorker {
    private static readonly _devices = new WeakMap<GPUDevice, WebGPUShaderTranslationWorker>();

    static forDevice(device: GPUDevice): WebGPUShaderTranslationWorker {
        let translator = this._devices.get(device);
        if (!translator) {
            translator = new WebGPUShaderTranslationWorker();
            this._devices.set(device, translator);
            device.lost?.then(() => translator._close({ error: "WebGPU device lost during shader translation." }));
        }
        return translator;
    }

    private _worker: Worker;
    private _unavailable = false;
    private _startupTimer: ReturnType<typeof setTimeout>;
    private _nextId = 0;
    private _jobs = new Map<number, (result: TranslationResult) => void>();

    translate(source: ReturnType<typeof GLSLForVulkanGenerator.process>, nativeGLSL: boolean, useSPIRV: boolean): Promise<WebGPUTranslatedStages | null> | null {
        if (this._unavailable || (nativeGLSL && !source.vertexSamplerParams && !source.fragmentSamplerParams))
            return null;
        if (typeof Worker !== "function" || typeof document === "undefined" || !document.scripts
            || WasmAdapter.instantiateWasm || WasmAdapter.locateFile)
            return null;

        return new Promise<TranslationResult>(resolve => {
            if (!this._worker) this._start();
            if (!this._worker) {
                this._unavailable = true;
                resolve(null);
                return;
            }
            const id = ++this._nextId;
            this._worker.postMessage({ id, source, nativeGLSL, useSPIRV });
            this._jobs.set(id, resolve);
        }).then(result => {
            if (result && "error" in result) throw new Error(result.error);
            return result;
        }, () => {
            this._close();
            return null;
        });
    }

    private _start(): void {
        const scripts = Array.from(document.scripts, script => script.src);
        const glslang = scripts.find(src => /\/shader_compiler_web\.js(?:[?#]|$)/.test(src));
        const naga = scripts.find(src => /\/nagabind\.js(?:[?#]|$)/.test(src));
        if (!glslang || !naga) return;

        const wasmPath = WasmAdapter.locateFileDefault("shader_compiler_web.wasm", new URL(".", glslang).href);
        const glslangWasm = new URL(wasmPath, document.baseURI).href;
        const worker = this._worker = new Worker(new URL("laya.shaderCompiler.worker.js", glslang));
        this._startupTimer = setTimeout(() => this._close(), 30000);
        worker.onerror = worker.onmessageerror = () => this._close();
        worker.onmessage = ({ data }) => {
            if (data.ready) {
                clearTimeout(this._startupTimer);
                return;
            }
            const resolve = this._jobs.get(data.id);
            if (!resolve || data.unavailable) {
                this._close();
                return;
            }
            this._jobs.delete(data.id);
            resolve(data);
        };
        worker.postMessage({ init: { glslang, glslangWasm, naga } });
    }

    private _close(result: TranslationResult = null): void {
        this._unavailable = true;
        clearTimeout(this._startupTimer);
        this._worker?.terminate();
        this._worker = null;
        for (const resolve of this._jobs.values()) resolve(result);
        this._jobs.clear();
    }
}
