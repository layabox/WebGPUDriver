// import { WebGPUStatis } from "./WebGPUStatis";

export class WebGPUGlobal {
    private static _idCounter: number = 0;
    private static _uniformInfoIdCounter: number = 0;
    private static _uniformBufferIdCounter: number = 0;

    static getUniformInfoId() {
        return this._uniformInfoIdCounter++;
    }

    static getUniformBufferId() {
        return this._uniformBufferIdCounter++;
    }

    static getId(object?: any) {
        return this._idCounter++;
    }

    static reset() {
        this._idCounter = 0;
    }

    static get idCounter() {
        return this._idCounter;
    }
}