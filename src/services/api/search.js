import { withLocalSession } from '../auth/localSession.js';

const paths={Project:'projects',File:'files',Agent:'agents',Model:'models',Repository:'repositories'};

export function searchWorkspace(query,category,signal){
  const suffix=Object.hasOwn(paths,category)?'/'+paths[category]:'';
  return withLocalSession('search'+suffix+'?'+new URLSearchParams({q:query}),{signal});
}
