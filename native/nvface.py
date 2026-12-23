"""NVIDIA AR FaceExpressions via the public x64 NvAR/NvCVImage API.
Use an installed runtime in place. No NVIDIA binaries included.
"""
import ctypes as c
from pathlib import Path
import os
import math

W,H=640,480
class Boxes(c.Structure):
    _fields_=[('rect',c.POINTER(c.c_float)),('count',c.c_ubyte),('capacity',c.c_ubyte)]

def check(status,op):
    if status: raise RuntimeError('%s: NvCV %d'%(op,status))

def roots():
    for var in ['ProgramW6432','ProgramFiles','ProgramFiles(x86)']:
        base=os.environ.get(var)
        if not base: continue
        yield Path(base)/'NVIDIA Corporation'/'NVIDIA AR SDK'
        tracker=Path(base)/'Steam'/'steamapps'/'common'/'VTube Studio'/'VTube Studio_Data'/'StreamingAssets'/'MXTracker'
        yield tracker/'v2'
        yield tracker/'v1'

class Nvidia:
    def __init__(self):
        root=next((p for p in roots() if (p/'nvARPose.dll').is_file() and (p/'NVCVImage.dll').is_file() and (p/'models').is_dir()),None)
        if root is None: raise RuntimeError('NVIDIA_RUNTIME')
        self.path=os.add_dll_directory(str(root))
        self.cv=cv=c.WinDLL(str(root/'NVCVImage.dll'))
        self.ar=ar=c.WinDLL(str(root/'nvARPose.dll'))
        self.ctx=ctx=c.c_void_p()
        self.stream=stream=c.c_void_p()
        check(ar.NvAR_CudaStreamCreate(c.byref(stream)),'stream')
        check(ar.NvAR_Create(b'FaceExpressions',c.byref(ctx)),'create')
        config=b'NvAR_Parameter_Config_'
        output=b'NvAR_Parameter_Output_'
        self.models=os.fsencode(root/'models')
        check(ar.NvAR_SetString(ctx,config+b'ModelDir',self.models),'models')
        check(ar.NvAR_SetCudaStream(ctx,config+b'CUDAStream',stream),'set stream')
        def size(field):
            n=c.c_uint()
            check(ar.NvAR_GetU32(ctx,config+field,c.byref(n)),'query')
            if not 1<=n.value<=4096: raise RuntimeError('Invalid feature length')
            return n.value
        self.cpu=c.create_string_buffer(64)
        self.gpu=c.create_string_buffer(64)
        check(cv.NvCVImage_Alloc(self.gpu,W,H,5,1,0,1,1),'allocate')
        check(ar.NvAR_SetObject(ctx,b'NvAR_Parameter_Input_Image',self.gpu,64),'input')
        self.rect=(c.c_float*4)()
        self.box=Boxes(self.rect,0,1)
        self.quat=(c.c_float*4)()
        self.points=(c.c_float*(size(b'Landmarks_Size')*2))()
        self.conf=(c.c_float*(len(self.points)//2))()
        self.coef=(c.c_float*size(b'ExpressionCount'))()
        if len(self.coef)!=53: raise RuntimeError('Unsupported expression order: %d'%len(self.coef))
        for key,obj,n in [(b'BoundingBoxes',self.box,16),(b'Pose',self.quat,16),(b'Landmarks',self.points,8)]:
            check(ar.NvAR_SetObject(ctx,output+key,c.byref(obj),n),str(key))
        for key,obj in [(b'LandmarksConfidence',self.conf),(b'ExpressionCoefficients',self.coef)]:
            check(ar.NvAR_SetF32Array(ctx,output+key,obj,len(obj)),str(key))
        check(ar.NvAR_Load(ctx),'load')

    def run(self,bgr):
        cv=self.cv
        self.box.count=0
        check(cv.NvCVImage_Init(self.cpu,W,H,W*3,c.c_void_p(bgr.ctypes.data),5,1,0,0),'image')
        check(cv.NvCVImage_Transfer(self.cpu,self.gpu,c.c_float(1),self.stream,None),'transfer')
        check(self.ar.NvAR_Run(self.ctx),'inference')
        if not self.box.count or self.rect[2]<=0:return None
        x,y,z,w=self.quat
        yaw=math.atan2(2*(x*z+w*y),1-2*(x*x+y*y))
        pitch=math.asin(max(-1,min(1,2*(w*x-y*z))))
        roll=math.atan2(2*(x*y+w*z),1-2*(x*x+z*z))
        a=self.coef
        return (list(self.rect),[yaw,pitch,roll], [a[11],a[12],a[27],a[17]-a[15],a[19]-a[13],a[16]-a[18],a[20]-a[14],
            (a[3]+a[5])/2-a[1],(a[4]+a[6])/2-a[2],(a[46]+a[47]-a[32]-a[33])/2])

    def close(self):
        self.ar.NvAR_Destroy(self.ctx)
        self.cv.NvCVImage_Dealloc(self.gpu)
        self.ar.NvAR_CudaStreamDestroy(self.stream)
