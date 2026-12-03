import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { routeParts, gapsOf } from './ridegeometry.js';
import { clockAt } from './clock.js';

// Local street tiles share the routing graph's metre coordinates.
function streets(router, streetColor) {
  const layer = L.gridLayer({noWrap:true,minZoom:-12,maxZoom:3});
  layer.createTile = ({x, y, z}) => {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 256;
    if (!router.segs) return tile;
    const scale = 2 ** z, size = 256 / scale, left = x*size, top = y*size;
    const grid = router.segs, seen = new Set(), ctx = tile.getContext('2d');
    ctx.strokeStyle = streetColor; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let row = Math.max(0,Math.floor(top/grid.cell)-grid.gz); row <= Math.min(grid.nz-1,Math.floor((top+size)/grid.cell)-grid.gz); row++) {
      for (let col = Math.max(0,Math.floor(left/grid.cell)-grid.gx); col <= Math.min(grid.nx-1,Math.floor((left+size)/grid.cell)-grid.gx); col++) {
        const cell = row*grid.nx+col;
        for (let j = grid.start[cell]; j < grid.start[cell+1]; j++) {
          const edge = grid.items[j];
          if (seen.has(edge) || (z < -3 && (router.flags[edge]&15) > 4)) continue;
          seen.add(edge);
          const a = router.ends[2*edge], b = router.ends[2*edge+1];
          ctx.moveTo((router.x[a]-left)*scale,(router.z[a]-top)*scale);
          ctx.lineTo((router.x[b]-left)*scale,(router.z[b]-top)*scale);
        }
      }
    }
    ctx.stroke(); return tile;
  };
  return layer;
}

export function rideMap(host, ride, o) {
  const el = document.createElement('div'); el.className = 'repair-map'; host.append(el);
  const map = L.map(el,{crs:L.CRS.Simple,minZoom:-12,maxZoom:3,preferCanvas:true,scrollWheelZoom:false,attributionControl:false});
  const styles = getComputedStyle(el);
  const theme = name => styles.getPropertyValue(name).trim();
  const red = theme('--accent'), gold = theme('--map-gold');
  const ll = (p) => { const [x,z] = o.toWorld(p[0],p[1]); return [-z,x]; };
  const original = ride.pts.map(ll);
  const roads = streets(o.router,theme('--map-street')).addTo(map);
  o.router.load().then(()=>{if(el.isConnected) roads.redraw();}).catch(()=>{});
  const overlay = L.layerGroup().addTo(map);
  const panel = document.createElement('div'); panel.className = 'repair-tools'; host.append(panel);
  const credit = document.createElement('a');
  credit.className = 'repair-credit';
  credit.href = 'https://www.openstreetmap.org/copyright';
  credit.target = '_blank'; credit.rel = 'noopener noreferrer';
  credit.textContent = 'Map data © OpenStreetMap';
  host.append(credit);
  const button = (name,fn) => { const b = document.createElement('button'); b.className='pc-btn small'; b.textContent=name; b.onclick=fn; panel.append(b); return b; };
  const notice = document.createElement('span'); notice.setAttribute('role','status');
  let pending, mode, first, generation = 0;
  const repairs = () => ride.repairs ?? [];
  const visible = () => pending ? [...repairs().filter(f=> f.to<=pending.from || f.from>=pending.to),pending] : repairs();
  function draw(fit=false) {
    overlay.clearLayers();
    const parts = routeParts(ride,visible());
    for (const {line,estimated} of parts) L.polyline(line.map(ll),{color:red,weight:4,dashArray:estimated?'7 5':null}).addTo(overlay);
    const points = parts.flatMap(p=>p.line.map(ll));
    for (const [point,label,color] of [[points[0],'Start',gold],[points.at(-1),'Finish',red]]) {
      L.circleMarker(point,{radius:5,color:theme('--ink'),fillColor:color,fillOpacity:1,weight:2}).bindTooltip(label).addTo(overlay);
    }
    if (fit) map.fitBounds(L.latLngBounds(points),{padding:[18,18],maxZoom:1});
  }
  function controls(message='') {
    panel.replaceChildren();
    if (ride.kind==='walk') return;
    if (!mode) {
      button('Repair ride',()=>{mode='choose';controls();});
      if (repairs().length) panel.append(' Dashed roads are estimated.');
      return;
    }
    if (mode==='choose') {
      const select = document.createElement('select'); select.setAttribute('aria-label','Select a GPS gap');
      const gaps = [...gapsOf(ride)].filter(i=>i>0 && i<original.length && !repairs().some(f=>f.from<i && f.to>=i) && !(ride.pauses??[]).some(([a,b])=>a<=ride.start+ride.pts[i][2]*1000 && b>=ride.start+ride.pts[i-1][2]*1000));
      for (const i of gaps) select.add(new Option('Gap · '+clockAt(ride.start+ride.pts[i-1][2]*1000)+' – '+clockAt(ride.start+ride.pts[i][2]*1000),i));
      if (gaps.length) { panel.append(select);button('Preview gap',()=>{const i=Number(select.value); propose(i-1,i,original[i-1],original[i]);}); }
      for (const [name,next,hint] of [['Add start','start','Tap where your ride began.'],['Add finish','end','Tap where your ride ended.'],['Choose section','section','Tap the first point on the recorded track.']]) button(name,()=>{mode=next;first=null;controls(hint);});
      if (repairs().length) button('Undo last repair',()=>{o.save(repairs().slice(0,-1));draw(true);controls();});
    }
    if (pending) button('Save road repair',()=>{o.save(visible());pending=null;mode=null;draw();controls();});
    button('Cancel',()=>{generation++;pending=null;mode=null;first=null;draw();controls();});
    notice.textContent=message;panel.append(notice);
  }
  async function propose(from,to,a,b) {
    const token=++generation;
    mode='loading'; controls('Finding a connected road…');
    try {
      await o.router.load();
      const line=await o.router.ask('repairPath',[a[1],-a[0]],[b[1],-b[0]]);
      if(token!==generation || !el.isConnected) return;
      if(!line) throw Error();
      pending={from,to,line:line.map(p=>o.toLonLat(...p))};
      draw();map.fitBounds(L.latLngBounds(pending.line.map(ll)),{padding:[22,22],maxZoom:1});
      controls('Dashed line shows the estimated road.');
    } catch {if(token===generation){mode='choose';controls('No connected road found here. Try closer points.');}}
  }
  map.on('click',({latlng:p})=>{
    const pos=[p.lat,p.lng];
    if(mode==='start') return propose(-1,0,pos,original[0]);
    if(mode==='end') return propose(original.length-1,original.length,original.at(-1),pos);
    if(mode!=='section') return;
    let index=-1, best=30;
    original.forEach((q,i)=>{const d=map.latLngToContainerPoint(q).distanceTo(map.latLngToContainerPoint(p));if(d<best){best=d;index=i;}});
    if(index<0){controls('Tap closer to the recorded track.');return;}
    if(first==null){first=index;L.circleMarker(original[index],{radius:6,color:gold}).addTo(overlay);controls('Tap a later point on the track.');return;}
    if(index<=first){controls('Choose a point after the first one.');return;}
    propose(first,index,original[first],original[index]);
  });
  controls();draw(true);
  return ()=>{generation++;map.remove();};
}
