import { WasmAdapter } from "../../../../utils/WasmAdapter";
import { IWorker, WorkerFactory } from "../../../../platform/WorkerFactory";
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

    private _worker: IWorker;
    private _unavailable = false;
    private _startupTimer: ReturnType<typeof setTimeout>;
    private _nextId = 0;
    private _jobs = new Map<number, (result: TranslationResult) => void>();

    translate(source: ReturnType<typeof GLSLForVulkanGenerator.process>, nativeGLSL: boolean, useSPIRV: boolean): Promise<WebGPUTranslatedStages | null> | null {
        if (this._unavailable || (nativeGLSL && !source.vertexSamplerParams && !source.fragmentSamplerParams))
            return null;
        if (!WorkerFactory.create || (!WorkerFactory.scriptPath && (typeof document === "undefined"
            || !document.scripts || WasmAdapter.instantiateWasm || WasmAdapter.locateFile)))
            return null;

        return new Promise<TranslationResult>(resolve => {
            if (!this._worker) this._start();
            if (!this._worker) {
                this._unavailable = true;
                resolve(null);
                return;
            }
            const id = ++this._nextId;
            this._jobs.set(id, resolve);
            const { vertex, fragment, vertexSamplerParams, fragmentSamplerParams } = source;
            this._worker.postMessage({ id, source: { vertex, fragment, vertexSamplerParams, fragmentSamplerParams }, nativeGLSL, useSPIRV });
        }).then(result => {
            if (result && "error" in result) throw new Error(result.error);
            return result;
        }, () => {
            this._close();
            return null;
        });
    }

    private _start(): void {
        if (WorkerFactory.scriptPath) {
            this._open(WorkerFactory.scriptPath, {
                glslangWasm: WasmAdapter.locateFileDefault("shader_compiler_web.wasm"),
                nagaWasm: WasmAdapter.locateFileDefault("nagabind_bg.wasm")
            });
            return;
        }
        const scripts = Array.from(document.scripts, script => script.src);
        const glslang = scripts.find(src => /\/shader_compiler_web\.js(?:[?#]|$)/.test(src));
        const naga = scripts.find(src => /\/nagabind\.js(?:[?#]|$)/.test(src));
        if (!glslang || !naga) return;

        const wasmPath = WasmAdapter.locateFileDefault("shader_compiler_web.wasm", new URL(".", glslang).href);
        const glslangWasm = new URL(wasmPath, document.baseURI).href;
        this._open(new URL("laya.shaderCompiler.worker.js", glslang), { glslang, glslangWasm, naga });
    }

    private _open(script: string | URL, init: object): void {
        this._worker = WorkerFactory.create(script, data => {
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
        }, () => this._close());
        this._startupTimer = setTimeout(() => this._close(), 30000);
        this._worker.postMessage({ init });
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
