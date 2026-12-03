// Trips the phone recorded by itself (AutoRide.java), waiting for you to mark them on Home. Each one
// runs through a Recorder of its own, the same way a ride you record does. Nothing counts until
// marked: explored ground, roads and totals come from recorder.stop() when you tap Ride.
import { Recorder } from './trips.js';

const WALK_V = 2.5; // m/s: the readings after the last faster one are the walk away from parking
const MIN_TRIP = 500; // metres: anything shorter isn't worth asking about

// Lines the phone wrote (time,lat,lon,accuracy,speed,bearing; speed -1: none) as Recorder readings;
// P,time and F,time (RideService: Pause and Finish tapped with the app closed) as { mark, at }.
export function readFixes(text, toWorld) {
  return text.trim().split('\n').filter(Boolean).map((line) => {
    const c = line.split(',');
    if (c[0] === 'P' || c[0] === 'F') return { mark: c[0], at: Number(c[1]) };
    const [at, lat, lon, accuracy, speed, bearing] = c.map(Number);
    const [x, z] = toWorld(lon, lat);
    return { x, z, accuracy, speed: speed >= 0 ? speed : null, at, heading: bearing >= 0 && speed > 2 ? (-bearing * Math.PI) / 180 : null };
  });
}

// trip: { id, fixes, live }. toWorld(lon, lat) -> [x, z]. Returns a Recorder holding the trip, or
// null when it's too short to keep. A trip still going keeps its slow end: you may be at a signal.
export function readTrip(proj, toWorld, trip) {
  const rows = readFixes(trip.fixes, toWorld).filter((f) => !f.mark);
  if (!trip.live) while (rows.length && !(rows[rows.length - 1].speed >= WALK_V)) rows.pop();
  if (rows.length < 2) return null;
  const rec = new Recorder(proj, false);
  rec.start(0, 'ride');
  Object.assign(rec.ride, { id: trip.id, start: rows[0].at, end: rows[0].at });
  for (const f of rows) rec.add(f);
  rec.live = !!trip.live;
  return rec.ride.dist >= MIN_TRIP || rec.live ? rec : null;
}
