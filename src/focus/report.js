import * as log from './log.js';

const REASONS = { phone: 'Phone', someone: 'Someone', tired: 'Tired', done: 'Done early', other: 'Other' };
const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const dur = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} m` : ''}`.trim() : `${min} m`);
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dateLabel = (day, options) => day.toLocaleDateString('en-IN', options);
const plusDays = (day, count) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + count);
function periodStart(date, period) {
  if (period === 'Week') return plusDays(date, -((date.getDay() + 6) % 7));
  return new Date(date.getFullYear(), period === 'Year' ? 0 : date.getMonth(), 1);
}
function shift(day, period, count) {
  if (period === 'Week') return plusDays(day, 7 * count);
  return new Date(day.getFullYear() + (period === 'Year' ? count : 0), day.getMonth() + (period === 'Month' ? count : 0), 1);
}
function control(label, action) {
  const button = h('button', null, label);
  button.onclick = action;
  return button;
}

function projectMap(body, projects) {
  const tiles = projects.filter(([, minutes]) => minutes > 0);
  const map = h('div', 'ft-treemap');
  map.setAttribute('aria-hidden', 'true');
  // Divide each rectangle along its longest rendered side, in proportion to the minutes.
  function split(items, left, top, width, height) {
    if (items.length === 1) {
      const [project, minutes] = items[0];
      const tile = h('div','ft-tile', width >= 19 && height >= 20 ? project || 'No project' : '');
      Object.assign(tile.style, {left:left+'%',top:top+'%',width:width+'%',height:height+'%'});
      tile.title = (project || 'No project') + ' · ' + dur(minutes);
      map.append(tile);
      return;
    }
    const sum = items.reduce((n,item) => n + item[1], 0);
    let index = 1, part = items[0][1];
    while (index < items.length - 1 && Math.abs(part + items[index][1] - sum/2) < Math.abs(part - sum/2)) part += items[index++][1];
    const fraction = part / sum;
    if (width * 2 >= height) {
      split(items.slice(0,index),left,top,width*fraction,height);
      split(items.slice(index),left+width*fraction,top,width*(1-fraction),height);
    } else {
      split(items.slice(0,index),left,top,width,height*fraction);
      split(items.slice(index),left,top+height*fraction,width,height*(1-fraction));
    }
  }
  if (tiles.length) { split(tiles,0,0,100,100); body.append(map); }
  for (const [project, minutes] of projects) {
    const row = h('div','ft-project-row');
    row.append(h('span',null,project || 'No project'),h('strong',null,dur(minutes)));
    body.append(row);
  }
}

export function renderReport(body) {
  const today = dayStart(Date.now());
  const panel = h('section','ft-report');
  body.append(panel);
  let period = 'Week', anchor = today;
  function draw() {
    panel.replaceChildren();
    const start = periodStart(anchor,period), end = shift(start,period,1);
    const entries = log.between(+start,+end).filter(e => e.kind === 'focus');
    const totals = new Map();
    for (const e of entries) {
      const key = +dayStart(e.start);
      totals.set(key,(totals.get(key) || 0) + e.minutes);
    }
    const tabs = h('div','ft-modes');
    for (const name of ['Week','Month','Year']) {
      const tab = control(name, () => { period = name; draw(); });
      tab.setAttribute('aria-pressed', String(name === period));
      tabs.append(tab);
    }
    const nav = h('div','ft-period');
    const title = period === 'Week' ? dateLabel(start,{day:'numeric',month:'short'}) + ' – ' + dateLabel(plusDays(end,-1),{day:'numeric',month:'short',year:'numeric'}) : dateLabel(start,period === 'Month' ? {month:'long',year:'numeric'} : {year:'numeric'});
    for (const delta of [-1,1]) {
      const step = control(delta < 0 ? '‹' : '›', () => { anchor = shift(start,period,delta); draw(); });
      step.setAttribute('aria-label',(delta < 0 ? 'Previous ' : 'Next ') + period.toLowerCase());
      step.disabled = delta > 0 && end > today;
      if (delta > 0) nav.append(h('strong',null,title));
      nav.append(step);
    }
    panel.append(tabs, nav, h('h2',null,dur(log.focusMinutes(entries)) + ' focused'));
    const days = [];
    for (let d = start; d < end; d = plusDays(d,1)) days.push(d);
    const bars = h('div','ft-bars');
    let buckets;
    if (period === 'Year') buckets = Array.from({length:12},(_,i) => days.filter(d => d.getMonth() === i));
    else if (period === 'Month') buckets = days.filter((_,i) => i % 7 === 0).map((_,i) => days.slice(i*7,i*7+7));
    else buckets = days.map(d => [d]);
    const sums = buckets.map(bucket => bucket.reduce((sum,d) => sum + (totals.get(+d) || 0),0));
    const peak = Math.max(1,...sums);
    for (const [i,bucket] of buckets.entries()) {
      const label = period === 'Month' ? bucket[0].getDate()+'–'+bucket.at(-1).getDate() : dateLabel(bucket[0], period === 'Year' ? {month:'short'} : {weekday:'short'});
      const bar = h('div','ft-bar');
      const fill = h('i');
      fill.style.height = (sums[i]/peak*76)+'px';
      bar.append(h('small',null,String(sums[i])),fill,h('small',null,label));
      bars.append(bar);
    }
    panel.append(h('p','ft-caption','Focus minutes'),bars,h('h2',null,'Daily activity'));
    const detail = h('p','ft-caption','Stronger shading marks more focus time. Select a day for its minutes.');
    detail.setAttribute('aria-live','polite');
    const calendar = h('div','ft-calendar');
    if (period === 'Year') calendar.classList.add('annual');
    const months = period === 'Year' ? buckets : [days];
    const max = Math.max(1,...totals.values());
    for (const month of months) {
      const block = h('div');
      if (period === 'Year') block.append(h('strong',null,dateLabel(month[0],{month:'short'})));
      const grid = h('div','ft-days');
      for (const letter of ['M','T','W','T','F','S','S']) grid.append(h('small',null,letter));
      for (const d of month) {
        const n = totals.get(+d) || 0;
        const label = dateLabel(d,{weekday:'short',day:'numeric',month:'short',year:'numeric'}) + ' · ' + dur(n);
        const cell = control(String(d.getDate()),() => { detail.textContent = label; });
        cell.style.gridColumn = ((d.getDay()+6)%7)+1;
        cell.dataset.level = n ? Math.ceil(n/max*3) : 0;
        cell.setAttribute('aria-label',label);
        grid.append(cell);
      }
      block.append(grid);
      calendar.append(block);
    }
    panel.append(detail,calendar,h('h2',null,'Time by project'));
    if (!entries.length) panel.append(h('p','ft-caption','No focus sessions recorded this '+period.toLowerCase()+'.'));
    projectMap(panel,log.byProject(entries));
    if (entries.length) {
      const details = h('details','ft-entries');
      details.append(h('summary',null,'Sessions (' + entries.length + ')'));
      for (const e of entries.slice().reverse()) {
        const row = h('div','ft-field'), label = h('span',null,e.task || 'Unknown');
        label.append(h('small','ft-session-date',[e.project,new Date(e.start).toLocaleString('en-IN'),e.finished ? '' : 'stopped early'].filter(Boolean).join(' · ')));
        row.append(label,h('span',null,dur(e.minutes)));
        details.append(row);
      }
      panel.append(details);
    }
  }
  draw();
  const active = new Set(log.all().filter(e => e.kind === 'focus' && e.minutes > 0).map(e => +dayStart(e.start)));
  let day = active.has(+today) ? today : plusDays(today,-1), streak = 0;
  while (active.has(+day)) { streak++; day = plusDays(day,-1); }
  if (streak) body.append(h('p','ft-caption',streak+'-day focus streak'));
  facts(body);
}

// The last 30 days in one line, once there are three focuses to go on.
function facts(body) {
  const from = dayStart(Date.now()).getTime() - 29 * 864e5;
  const focus = log.between(from, Date.now() + 1).filter((e) => e.kind === 'focus');
  if (focus.length < 3) return;
  const hours = new Array(24).fill(0);
  for (const e of focus) hours[new Date(e.start).getHours()] += e.minutes;
  const best = new Date(2000, 0, 1, hours.indexOf(Math.max(...hours))).toLocaleTimeString('en-IN', { hour: 'numeric' });
  const done = Math.round((focus.filter((e) => e.finished).length / focus.length) * 100);
  const parts = [`Best hour ${best}`, `${done}% finished`];
  const why = new Map();
  for (const e of focus) if (e.reason) why.set(e.reason, (why.get(e.reason) ?? 0) + 1);
  const [reason] = [...why].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (reason) parts.push(`Stopped most by: ${REASONS[reason] ?? reason}`);
  const escapes = focus.reduce((n, e) => n + (e.escapes ?? 0), 0);
  if (escapes) parts.push(`Blocked apps opened ${escapes}×`);
  body.appendChild(h('p', 'today-note focus-facts', `Last 30 days · ${parts.join(' · ')}`));
}

// The whole log as a spreadsheet file, through the phone's share menu, else downloaded.
export async function exportCsv() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const iso = (t) => new Date(t).toISOString();
  const rows = [['kind', 'task', 'project', 'start', 'end', 'minutes', 'finished', 'reason', 'blocked_apps_opened'].join(',')];
  for (const e of log.all()) rows.push([e.kind, q(e.task), q(e.project), iso(e.start), iso(e.end), e.minutes, e.finished, e.reason, e.escapes ?? 0].join(','));
  const name = `kaizen-focus-${new Date().toLocaleDateString('en-CA')}.csv`;
  const file = new File([rows.join('\n')], name, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Focus log' }); } catch {}
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
