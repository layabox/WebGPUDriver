import { Laya } from "../../../../Laya";
import { LayaGL } from "../../../layagl/LayaGL";
import { I2DRenderPassFactory } from "../../DriverDesign/2DRenderPass/I2DRenderPassFactory";
import { Blit2DQuadCMD, Draw2DElementCMD, SetRendertarget2DCMD } from "../../DriverDesign/2DRenderPass/IRender2DCMD";
import { IRenderContext2D } from "../../DriverDesign/2DRenderPass/IRenderContext2D";
import { IPrimitiveRenderElement2D, IRenderElement2D } from "../../DriverDesign/2DRenderPass/IRenderElement2D";
import { SetRenderDataCMD, SetShaderDefineCMD } from "../../DriverDesign/RenderDevice/IRenderCMD";
import { IGraphicsSingleQuadDataHandle, IGraphicsCommandStreamDataHandle, ISubStructRenderDataHandle, I2DBaseRenderDataHandle, IMesh2DRenderDataHandle, I2DGlobalRenderData, IRender2DDataHandle, IGraphicsOp2DFactory } from "../../RenderModuleData/Design/2D/IRender2DDataHandle";
import { IRender2DPass, IRender2DPassManager } from "../../RenderModuleData/Design/2D/IRender2DPass";
import { IRenderStruct2D } from "../../RenderModuleData/Design/2D/IRenderStruct2D";
import { WebRender2DPass, WebRender2DPassManager } from "../../RenderModuleData/WebModuleData/2D/WebRender2DPass";
import { Web2DBaseRenderDataHandle, WebEmptyRender2DDataHandle, WebGraphicsSingleQuadDataHandle, WebGraphicsCommandStreamDataHandle, WebMesh2DRenderDataHandle, WebSubStructRenderDataHandle } from "../../RenderModuleData/WebModuleData/2D/WebRenderDataHandle";
import { WebGlobalRenderData, WebRenderStruct2D } from "../../RenderModuleData/WebModuleData/2D/WebRenderStruct2D";
import { WebGPUSetRenderData } from "../RenderDevice/WebGPUSetRenderData";
import { WebGPUSetShaderDefine } from "../RenderDevice/WebGPUSetShaderDefine";
import { WebGPUBlit2DQuadCMD, WebGPUDraw2DElementCMD, WebGPUSetRendertarget2DCMD } from "./WebGPU2DRenderCMD";
import { WebGPUPrimitiveRenderElement2D } from "./WebGPUPrimitiveRenderElement2D";
import { WebGPURenderContext2D } from "./WebGPURenderContext2D";
import { WebGPURenderElement2D } from "./WebGPURenderElement2D";
import { WebGPUStencilMaskElement2D } from "./WebGPUStencilMaskElement2D";
import { ITransform2DMemoryFactory } from "../../../display/transform2d/ITransform2DMemory";
import { WebTransform2DMemoryFactory } from "../../RenderModuleData/WebModuleData/2D/WebTransform2DMemoryFactory";
import { WebGraphicsOp2DFactory } from "../../RenderModuleData/WebModuleData/2D/WebGraphicsOp2DFactory";

export class WebGPURender2DProcess implements I2DRenderPassFactory {
    createGraphicsOp2DFactory(): IGraphicsOp2DFactory {
        return new WebGraphicsOp2DFactory();
    }
    createStencilMaskElement2D(): IRenderElement2D {
        return WebGPUStencilMaskElement2D.create();
    }
    createTransform2DMemoryFactory(): ITransform2DMemoryFactory {
        return new WebTransform2DMemoryFactory();
    }
    createEmptyRenderDataHandle(): IRender2DDataHandle {
        return new WebEmptyRender2DDataHandle();
    }
    createPrimitiveRenderElement2D(): IPrimitiveRenderElement2D {
        return new WebGPUPrimitiveRenderElement2D();
    }
    createRender2DPassManager(): IRender2DPassManager {
        return new WebRender2DPassManager();
    }
    create2DGlobalRenderDataHandle(): I2DGlobalRenderData {
        return new WebGlobalRenderData();
    }
    createRender2DPass(): IRender2DPass {
        return new WebRender2DPass();
    }
    createRenderStruct2D(): IRenderStruct2D {
        return new WebRenderStruct2D();
    }
    createSubStructRenderDataHandle(): ISubStructRenderDataHandle {
        return new WebSubStructRenderDataHandle();
    }
    createGraphicsSingleQuadDataHandle(): IGraphicsSingleQuadDataHandle {
        return new WebGraphicsSingleQuadDataHandle();
    }
    createGraphicsCommandStreamDataHandle(): IGraphicsCommandStreamDataHandle {
        return new WebGraphicsCommandStreamDataHandle();
    }
    create2DBaseRenderDataHandle(): I2DBaseRenderDataHandle {
        return new Web2DBaseRenderDataHandle();
    }
    createMesh2DRenderDataHandle(): IMesh2DRenderDataHandle {
        return new WebMesh2DRenderDataHandle();
    }
    createSetRenderDataCMD(): SetRenderDataCMD {
        return new WebGPUSetRenderData();
    }
    createSetShaderDefineCMD(): SetShaderDefineCMD {
        return new WebGPUSetShaderDefine();
    }
    createBlit2DQuadCMDData(): Blit2DQuadCMD {
        return new WebGPUBlit2DQuadCMD();
    }
    createDraw2DElementCMDData(): Draw2DElementCMD {
        return new WebGPUDraw2DElementCMD();
    }
    createSetRendertarget2DCMD(): SetRendertarget2DCMD {
        return new WebGPUSetRendertarget2DCMD();
    }
    createRenderElement2D(): IRenderElement2D {
        return new WebGPURenderElement2D();
    }
    createRenderContext2D(): IRenderContext2D {
        return new WebGPURenderContext2D();
    }
}

Laya.addBeforeInitCallback(() => {
    if (!LayaGL.render2DRenderPassFactory)
        LayaGL.render2DRenderPassFactory = new WebGPURender2DProcess();
});
