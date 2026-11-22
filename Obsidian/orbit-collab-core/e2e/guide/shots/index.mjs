const AREAS = ['start', 'panes', 'mentions', 'comments', 'votes', 'tasks', 'notify', 'activity', 'changes', 'sync', 'access', 'projects', 'cards'];

export async function loadShots(stamp = '') {
  const shots = [];
  for (const area of AREAS) {
    const module = await import(`./${area}.mjs${stamp ? `?v=${stamp}` : ''}`);
    for (const shot of module.default) shots.push({ ...shot, area: shot.area || area });
  }
  const ids = new Set();
  for (const shot of shots) {
    if (ids.has(shot.id)) throw new Error(`Two shots are called ${shot.id}`);
    ids.add(shot.id);
    if (!(shot.steps?.length >= 2 && shot.steps.length <= 5)) throw new Error(`shot ${shot.id}: give two to five steps`);
  }
  return shots;
}
