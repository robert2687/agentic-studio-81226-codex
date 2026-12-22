import { repositoryRoute } from '../../features/github/repositories.js';
import { settingsDestinations } from '../settings/destinations.js';

export const commands=[
  ['Home','home','Command'],['Create New App','studio','Command'],['Clone GitHub Repository','clone','Command'],
  ['Open Project','history','Command'],['GitHub Repositories',repositoryRoute,'Command'],
  ['Source Control','source','Command'],['Agent Orchestration','orchestration','Command'],['Workflows & Deployment','workflows','Command'],
  ['Run Tests','quality','Command'],['Technical Studio','technical','Command'],['Project Command Center','command','Command'],
  ['Extensions','workflows/extensions','Command'],['Project Templates','workflows/templates','Command'],
  ['Project Memory','library/knowledge','Command'],['Prompt Library','library','Command'],
  ...settingsDestinations.map(([title,id])=>[title,'settings/'+id,'Settings'])
];

export function matchCommands(query){
  const words=query.toLowerCase().trim().split(/\s+/);
  return commands.filter(([name,,scope])=>words.every(word=>(name+' '+scope).toLowerCase().includes(word)));
}
