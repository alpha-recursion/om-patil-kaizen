const KEY = 'cityexplorar:focustasks';

export function readTasks() {
  try {
    const tasks = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(tasks) ? tasks : [];
  } catch { return []; }
}

export function writeTasks(tasks) {
  try { localStorage.setItem(KEY, JSON.stringify(tasks)); } catch {}
}
