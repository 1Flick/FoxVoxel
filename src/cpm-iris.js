import * as T from 'three';

// Mark only the pupil triangles, not the rest of their shared skin atlas.
function prepare(mesh){
  const geo=mesh.geometry,mask=new T.BufferAttribute(new Float32Array(geo.attributes.position.count),1);
  geo.setAttribute('irisSide',mask);
  const u={irisHue:{value:0},irisA:{value:new T.Vector3()},irisB:{value:new T.Vector3()}};
  mesh.material.customProgramCacheKey=()=> 'cpm-pupil-v1';
  mesh.material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,u);
    shader.vertexShader='attribute float irisSide; varying float vIris;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvIris=irisSide;');
    shader.fragmentShader='varying float vIris;uniform float irisHue;uniform vec3 irisA,irisB;\n'+shader.fragmentShader.replace('#include <color_fragment>',[
      '#include <color_fragment>',
      'if(abs(vIris)>.5){',
      ' vec3 dest=vIris<0.?irisA:irisB;',
      ' if(dest.x>=0. || irisHue!=0.){',
      ' vec3 rgb=sqrt(max(diffuseColor.rgb,vec3(0.)));',
      ' float hi=max(max(rgb.r,rgb.g),rgb.b),lo=min(min(rgb.r,rgb.g),rgb.b);',
      ' if(dest.x>=0.){float white=smoothstep(.72,1.,lo);rgb=mix(dest*(.35+.65*hi),rgb,white);}',
      ' hi=max(max(rgb.r,rgb.g),rgb.b);lo=min(min(rgb.r,rgb.g),rgb.b);',
      ' float d=max(.00001,hi-lo);',
      ' float h=hi==rgb.r?(rgb.g-rgb.b)/d:hi==rgb.g?2.+(rgb.b-rgb.r)/d:4.+(rgb.r-rgb.g)/d;',
      ' vec3 k=mod(h+irisHue+vec3(0.,4.,2.),6.);',
      ' rgb=lo+(hi-lo)*clamp(abs(k-3.)-1.,0.,1.);',
      ' diffuseColor.rgb=rgb*rgb;',
      ' }}'
    ].join('\n'));
  };
  mesh.material.needsUpdate=true;
  return mesh.userData.iris={mask,u};
}
export function markEyes(c,eyes){
  const marks=new Map([...eyes].map(n=>[n.rec,Math.sign((n.pos?.[0]||0)+n.offset[0]+n.size[0]/2)||1]));
  const list=c.motion.iris=[];
  for(const mesh of c.meshes){
    const spans=mesh.userData.motion?.spans;
    if(!spans||(!mesh.userData.iris&&!spans.some(x=>marks.has(x.r))))continue;
    const {mask,u}=mesh.userData.iris||prepare(mesh);
    mask.array.fill(0);
    for(const s of spans)if(marks.has(s.r))mask.array.fill(marks.get(s.r),s.from,s.to);
    mask.needsUpdate=true;list.push(u);
  }
  c.motion.colorKey=null;
}
function set(v,hex){
  if(!hex){v.setScalar(-1);return;}
  const n=parseInt(hex.slice(1),16);
  v.set((n>>16&255)/255,(n>>8&255)/255,(n&255)/255);
}
export function colorEyes(m,e,on){
  const key=on?[e.color,e.split,e.second,e.hue].join():'off';
  if(m.colorKey===key)return;
  m.colorKey=key;
  for(const u of m.iris){
    u.irisHue.value=on?e.hue/60:0;
    set(u.irisA.value,on&&e.color);set(u.irisB.value,on&&(e.split?e.second:e.color));
  }
}
