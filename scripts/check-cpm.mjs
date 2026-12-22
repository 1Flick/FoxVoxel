import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import { parseCPM } from '../src/cpm-format.mjs';

const parse = data=>parseCPM(data,unzipSync);
const block = b=>[b.length,...b];
function container(b) {
  const sum=b.reduce((a,v)=>a+v,0);
  return [83,...b,(sum>>8)&255,sum&255];
}
function file(data,overflow=[]) {
  return Uint8Array.from(container([0,0,...block(container(data)),...block(overflow),...(overflow.length?[3,112,58,97]:[]),0]));
}
const config={elements:[{id:'head',show:false,children:[
  {name:'red',texture:false,color:'ff0000',pos:{x:1},rotation:{z:90},size:{x:2,y:2,z:2}}
]}]};
const project=parse(zipSync({'config.json':strToU8(JSON.stringify(config))}));
assert.equal(project.roots[0].show,false);
assert.equal(project.roots[0].children[0].color,0xff0000);
assert.equal(project.roots[0].children[0].rot[2],Math.PI/2);
const z=n=>Array(n).fill(0);
const legacy=[1,20,20,20,...z(18),0,0,255,0,0,1,1,62,0,0];
const old=parse(file([3,...block(legacy),0,0]));
assert.equal(old.roots[0].show,false);
assert.deepEqual(old.roots[0].children[0].size,[2,2,2]);
const one=[170,10]; // 682 = 1 unit
const v2=[1,3,2,234,10,0,0,...z(6),...one,...one,...one,0,0,0,4,6];
const parts=[21,...block(v2),22,2,1,2,8,9,5,10,4,1,2,3,4,1,0,0,0];
const modern=file([20,4,3,112,58,97,0,0],container(parts));
for(const bytes of [file(parts),modern]) {
  const root=parse(bytes).roots[2],c=root.children[0];
  assert.equal(root.show,false);
  assert.deepEqual(c.pos,[-1,0,0]);assert.deepEqual(c.size,[1,1,1]);
  assert.equal(c.u,4);assert.equal(c.v,6);assert.equal(c.faces.north.rot,90);
}
modern[5]^=1;
assert.throws(()=>parse(modern),/Checksum/);
assert.throws(()=>parse(file([20,0,0,0])),/externo/);
assert.throws(()=>parse(file([9,16,...z(16),0,0])),/UUID/);
assert.throws(()=>parse(zipSync({})),/config/);
console.log('ok: CPM project, legacy, v2, local overflow, UV, malformed files, external and UUID restrictions');

// Java-long IDs must not collapse into the same double.
const idA='9123456789123456781',idB='9123456789123456782';
const projectAnim=parse(zipSync({
  'config.json':strToU8('{"elements":[{"id":"head","children":[{"storeID":'+idA+'},{"storeID":'+idB+'}]}]}'),
  'animations/v_speaking_abc.json':strToU8('{"name":"Mouth","frames":[{"components":[{"storeID":'+idB+',"show":true,"pos":{"x":1}}]}]}')
}));
assert.equal(projectAnim.clips[0].pose,'speaking');
assert.equal(projectAnim.clips[0].tracks[0].node,projectAnim.roots[0].children[1]);
assert.equal(projectAnim.clips[0].tracks[0].channels[0][0],1);
const tag=(i,...values)=>[i,...block(values)];
const anim10=[...tag(1,65,0,1),...tag(7,0,1,2,3,232,10),...tag(5,0,0,2),0];
const anim23=[...tag(2),...tag(3,49,0),...tag(1,0,0,100),...tag(9,1,12,1,10),
  ...tag(7,3,2,1,1,0,...one),...tag(8,2,1,12,2),0,0];
const parseAnim=(id,stream)=>parse(file([...tag(21,...v2),...tag(id,...stream),0,0])).clips[0];
assert.equal(parseAnim(10,anim10).pose,'head_rotation_yaw');
assert.deepEqual(parseAnim(10,anim10).tracks[0].channels[12],[false,true]);
assert.equal(parseAnim(23,anim23).pose,'speaking');
assert.equal(parseAnim(23,anim23).tracks[0].channels[1][1],1);
assert.equal(parseAnim(23,anim23).tracks[0].channels[12][1],true);
console.log('ok: native CPM animation channels v1/v2, speaking, gaze, visibility, exact project storeID');
