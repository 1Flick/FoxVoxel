// FoxVoxel's face sprites are separate from the 64x64 UV so the pupils can
// follow the webcam at subpixel precision. R is on the viewer's left.
const ink='#10142c', fur='#ff641e', cream='#fff6df';
const palette={'#':ink, b:'#104995', t:'#068dcc', c:'#00f2ff', h:'#ffffff',
  a:'#ffac39', r:'#b53224', p:'#ff5971', s:'#ff9e8c', m:'#59203a'};
function pixels(rows) {
  return {w:rows[0].length,h:rows.length,px:[...rows.join('')].map(c=>palette[c]??null)};
}
const lens=[
  '...######...','..########..','.##cccccc##.','##ccttttcc##',
  '##cttbbttc##','##ctbbbbtc##','##ctbbbbtc##','##cttbbttc##',
  '##ccttttcc##','.##cccccc##.','..########..','...######...'
];
const eye=['..######..','.########.','##aaaaaa##','#raaaaaaa#',
  '#raaaaaaa#','#raaaaaaa#','#raaaaaaa#','#raaaaaaa#','.########.','..######..'];
const wink=['...####...','..######..','.###..###.','###....###','##......##'];
const pupil=['..####..','.####hh.','#####hhh','#####hhh','########','########','.######.','..####..'];
export function foxRig(rig) {
  const {R,L}=rig.sides;
  for(const s of [R,L]){
    const blue=s===L;
    Object.assign(s.eye,{x:blue?5.93:2.07,y:3.9,w:blue?2.66:2.06,h:blue?2.66:2.06,sprite:pixels(blue?lens:eye)});
    Object.assign(s.closed,{w:2.18,h:1.05,sprite:pixels(wink)});
    Object.assign(s.pupil,{dx:blue?-.04:.06,dy:-.03,w:blue?1.25:1.20,h:blue?1.25:1.24,rangeX:.29,rangeY:.25,sprite:pixels(pupil)});
    Object.assign(s.brow,{show:false,dy:-1.62,w:1.25,h:.32,sprite:pixels(['####'])});
  }
  Object.assign(rig.separate,{eye:true,pupil:true});
  Object.assign(rig.mouth,{x:4,y:6.77,w:2.4,h:.82,openMin:.68,openMax:1.72,widen:.18,widenTalk:.14,exprAt:.17,
    line:ink,shapes:{
      closed:pixels(['.....##.....','##..####..##','.####..####.','..##....##..']),
      smile:pixels(['#....##....#','##..####..##','.####..####.','..###..###..']),
      frown:pixels(['...######...','..###..###..','.##......##.','##........##']),
      open:pixels(['#.........#','###########','.##mmmmm##.','.##mmmmm##.','.##ppppp##.','..#psssp#..','..##ppp##..','...#####...']),
      openSmile:pixels(['#.........#','##.......##','.#########.','.##mmmmm##.','.##ppppp##.','..#psssp#..','..##ppp##..','...#####...']),
      openFrown:pixels(['..#######..','.#########.','.##mmmmm##.','.##mpppm##.','##ppssspp##','###########'])
    }});
  return rig;
}
export function foxPatches() {
  const patch=()=>Array(64).fill(null);
  const neutral=patch(),blink=patch(),mouthQuiet=patch(),mouthLoud=patch(),designed=patch();
  for(const i of [29,30,31,33,34,37,38,39])designed[i]=blink[i]=fur;
  for(const i of [33,34,37,38])blink[i]=ink;
  for(const i of [51,52,59,60]){
    designed[i]=i<56?cream:'#ffdfb3';
    mouthQuiet[i]=i<56?ink:'#ffdfb3';
    mouthLoud[i]=i<56?ink:'#ff5971';
  }
  return {neutral,blink,mouthQuiet,mouthLoud,designed};
}

// Two stepped ears in one instanced draw. Owned by the PNG head mesh,
// so CPM's standard visibility handling also hides these accessories.
export function makeEars(T){
  const rows=['KK.....','KOK....','KOOK...','KOWOK..','KoWWOK.','KoWWWOK','roawwao'];
  const blocks=[];
  for(const side of [-1,1]){
    rows.forEach((row,y)=>[...row].forEach((k,x)=>{
      if(k==='.')return;
      const center=[side*(3.88-x*.4),10.48-y*.4,3.67];
      const front={K:ink,O:fur,a:'#ff9039',o:'#eb432a',W:cream,w:'#ffd099',r:'#cc392b'}[k];
      blocks.push([center,front,.4]);
      blocks.push([[center[0],center[1],3.10],k==='K'?ink:y>3?'#e14427':fur,.74]);
    }));
  }
  const ears=new T.InstancedMesh(new T.BoxGeometry(.4,.4,1),new T.MeshStandardMaterial({roughness:.9}),blocks.length);
  ears.name='FoxVoxel ears';
  const tmp=new T.Matrix4(),color=new T.Color();
  blocks.forEach(([p,c,d],i)=>{
    ears.setMatrixAt(i,tmp.makeScale(1,1,d).setPosition(...p));ears.setColorAt(i,color.set(c));
  });
  ears.castShadow=true;
  return ears;
}
