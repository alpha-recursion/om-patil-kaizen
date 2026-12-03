export function gapsOf(ride) {
  const gaps = new Set(ride.gaps);
  for (let i = 1; i < ride.pts.length; i++) {
    const a = ride.pts[i-1], b = ride.pts[i];
    const metres = Math.hypot((b[0]-a[0])*111200*Math.cos(b[1]*Math.PI/180), (b[1]-a[1])*111200);
    if (metres > 100 && (b[2]-a[2] > 30 || metres > 60*Math.max(1,b[2]-a[2]))) gaps.add(i);
  }
  return gaps;
}

// Repairs reference indices in the original recording. -1 and length extend its ends.
export function routeParts(ride, repairs = ride.repairs ?? []) {
  const parts = [], gaps = gapsOf(ride);
  let begin = 0;
  function recorded(end) {
    let line = [];
    for (let i = begin; i <= end; i++) {
      if (gaps.has(i) && line.length) { parts.push({line}); line = []; }
      line.push(ride.pts[i]);
    }
    if (line.length) parts.push({line});
  }
  for (const fix of [...repairs].sort((a,b)=>a.from-b.from)) {
    recorded(fix.from);
    parts.push({line:fix.line, estimated:true});
    begin = fix.to;
  }
  recorded(ride.pts.length-1);
  return parts;
}
