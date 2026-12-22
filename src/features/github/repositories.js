export const repositoryRoute='settings/github/repositories';
export function githubUrl(fullName){
  return /^[\w-]+\/[\w.-]+$/.test(fullName??'')?'https://github.com/'+fullName:null;
}
