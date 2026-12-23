"""One local process per active engine. Raw frames arrive on stdin; no camera or network access."""
import sys, os, math, json
import numpy as np
import cv2

cv2.setNumThreads(1)
W,H=640,480

class OpenSeeFace:
    def __init__(self):
        from tracker import Tracker
        self.tracker=Tracker(W,H,model_type=3, max_threads=3, silent=True, scan_every=2,try_hard=True)
        self.indices=[0,4,8,12,16,27,30,33,36,39,42,45,48,52]
        self.template=np.ascontiguousarray(self.tracker.face_3d[self.indices]*-1,dtype=np.float64)
        self.cam=np.array([[W,0,W/2],[0,W,H/2],[0,0,1]],dtype=np.float64)

    def run(self,frame):
        faces=self.tracker.predict(frame)
        if not faces or not faces[0].success:return None
        f=faces[0]
        points=np.ascontiguousarray(f.lms[:,[1,0]],dtype=np.float64)
        ok,r,_=cv2.solvePnP(self.template,points[self.indices],self.cam,None,flags=cv2.SOLVEPNP_SQPNP)
        if not ok:return None
        m=cv2.Rodrigues(r)[0]
        angles=[math.atan2(-m[0,2],m[2,2]),math.asin(np.clip(m[1,2],-1,1)),math.atan2(-m[1,0],m[1,1])]
        def eye(start,pupil):
            a=points[start:start+6]
            edge=a[3]-a[0]
            w2=max(1,float(edge@edge))
            vertical=np.array([-edge[1],edge[0]])
            mid=(a[0]+a[3])*.5
            gap=(a[4]+a[5]-a[1]-a[2])*.5
            blink=np.clip((.22-abs(gap@vertical)/w2)/.13,0,1)
            if len(points)<=pupil or f.lms[pupil,2]<.18 or blink>.8:return blink,0,0
            d=points[pupil]-mid
            return blink,d@edge/w2*4,-d@vertical/w2*4
        br,rx,ry=eye(36,66)
        bl,lx,ly=eye(42,67)
        ft=f.current_features or {}
        opening=np.linalg.norm(points[59:62].mean(0)-points[63:66].mean(0))
        jaw=max(0,(opening/max(1,np.linalg.norm(points[58]-points[62]))-.025)*1.8)
        smile=(ft.get('mouth_corner_updown_l',0)+ft.get('mouth_corner_updown_r',0))*.5
        self.points=points.flatten()
        return f.bbox,angles,[bl,br,jaw,lx,ly,rx,ry,ft.get('eyebrow_updown_l',0),ft.get('eyebrow_updown_r',0),smile]

    def close(self):pass

def serialize(engine,result):
    if result is None:return None
    rect,rot,exp=result
    x,y,w,h=map(float,rect)
    def limit(a,minimum=-1):return min(1,max(minimum,float(a)))
    if not all(math.isfinite(float(n)) for n in [*rect,*rot,*exp,*engine.points]):return None
    if min(w,h)<12:return None
    yaw,pitch,roll=rot
    if abs(yaw)>1.8 or abs(roll)>1.8:return None
    bl,br,jaw,lx,ly,rx,ry,browL,browR,smile=[limit(e) for e in exp]
    raw=dict(yaw=yaw,pitch=pitch,roll=roll,x=(x+w/2-W/2)*16/w,y=(H/2-y-h/2)*16/w,z=-W*16/w,
        blinkL=max(0,bl),blinkR=max(0,br),jaw=max(0,jaw),
        gazeLX=lx,gazeLY=ly,gazeRX=rx,gazeRY=ry,gazeX=(lx+rx)/2,gazeY=(ly+ry)/2,
        browL=browL,browR=browR,smile=smile)
    return dict(raw=raw,points=[round(float(v),2) for v in engine.points])

def main():
    pipe=sys.stdout
    sys.stdout=sys.stderr
    def send(result):
        print('FOX:'+json.dumps(result,allow_nan=False,separators=(',',':')),file=pipe,flush=True)
    try:
        if sys.argv[1]=='nvidia':
            from nvface import Nvidia
            engine=Nvidia()
        elif sys.argv[1]=='osf':engine=OpenSeeFace()
        else:raise ValueError('Unknown tracker')
    except Exception as e:
        send({'error':'NVIDIA_RUNTIME' if str(e)=='NVIDIA_RUNTIME' else 'INIT'})
        raise
    send({'ready':sys.argv[1]})
    try:
        while True:
            frame=sys.stdin.buffer.read(W*H*4)
            if len(frame)!=W*H*4:break
            bgr=cv2.cvtColor(np.frombuffer(frame,dtype=np.uint8).reshape(H,W,4),cv2.COLOR_RGBA2BGR)
            send({'face':serialize(engine,engine.run(bgr))})
    finally:engine.close()

if __name__=='__main__':main()
